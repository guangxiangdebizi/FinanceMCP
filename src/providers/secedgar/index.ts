import { readEnv } from '../../env.js';
import { columns, createOpenProvider, DATE_PROPERTY, isoDate, limitProperty, matching, num, type OpenClient, type OpenEndpoint, query } from '../openCatalog.js';
import { ProviderError } from '../types.js';

const CATEGORY = '美股公告与财报';
const DAY = 86_400_000;
const COMPANY = { type: 'string', maxLength: 20, description: '美股代码（如 AAPL）或 SEC 的 CIK 编号' };

/** SEC asks automated clients to name a contact. Only the person running the server can supply one. */
function headers(): Record<string, string> {
  const agent = readEnv('SEC_USER_AGENT');
  return agent && /^[\x20-\x7e]{3,200}$/.test(agent) ? { 'User-Agent': agent } : {};
}

const get = (client: OpenClient, url: string, ttlMs = 10 * 60 * 1000) => client.json(url, { headers: headers(), ttlMs });

async function resolveCik(value: unknown, client: OpenClient): Promise<string> {
  const company = matching(value, /^[A-Za-z0-9.-]{1,20}$/, '请填写美股代码或 CIK 编号').toUpperCase();
  if (/^\d{1,10}$/.test(company)) return company.padStart(10, '0');
  const ticker = company.replace('.', '-');
  const body = await get(client, `https://efts.sec.gov/LATEST/search-index?${query({ keysTyped: ticker })}`, DAY);
  const hit = (body.hits?.hits ?? []).find((item: any) => String(item._source?.tickers ?? '').toUpperCase().split(/[\s,]+/).includes(ticker));
  if (!hit) throw new ProviderError('invalid_input', `SEC 没有代码为 ${ticker} 的公司，请核对代码或改用 CIK 编号`);
  return String(hit._id).padStart(10, '0');
}

const filingUrl = (cik: string, accession: string, document: string) => (
  `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, '')}/${document}`
);

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'filings',
    title: '美股公司公告列表',
    summary: '一家美国上市公司最近提交给 SEC 的文件，含年报、季报、重大事项、内部人交易和原文链接',
    category: CATEGORY,
    aliases: '美股 公告 年报 季报 10-K 10-Q 8-K 内部人 高管 减持 增持 披露 文件 sec edgar filings',
    properties: {
      company: COMPANY,
      form: { type: 'string', maxLength: 20, description: '文件类型，如 10-K（年报）、10-Q（季报）、8-K（重大事项）、4（内部人交易）；不填返回全部' },
      limit: limitProperty(20, 100),
    },
    required: ['company'],
    async run(args, client) {
      const cik = await resolveCik(args.company, client);
      const body = await get(client, `https://data.sec.gov/submissions/CIK${cik}.json`);
      const recent = body.filings.recent;
      const form = args.form?.trim().toUpperCase();
      const rows = (recent.accessionNumber as string[]).map((accession, index) => ({
        filed: recent.filingDate[index],
        form: recent.form[index],
        period: recent.reportDate[index],
        description: recent.primaryDocDescription[index],
        items: recent.items[index],
        url: filingUrl(cik, accession, recent.primaryDocument[index]),
      })).filter(row => !form || row.form.toUpperCase() === form);
      return {
        table: {
          title: `${body.name} 的 SEC 文件`,
          columns: columns(['filed', '提交日', 'date'], ['form', '类型'], ['period', '报告期', 'date'], ['url', '原文'], ['description', '说明'], ['items', '8-K 事项编号']),
          rows: rows.slice(0, args.limit ?? 20),
          total: rows.length,
        },
        notes: ['只检索最近约 1000 份文件'],
      };
    },
  },
  {
    name: 'financial_concept',
    title: '美股财务科目历史数据',
    summary: '一家美国上市公司某个财务科目的历年或历季数值，直接取自 SEC 的 XBRL 申报数据',
    category: CATEGORY,
    aliases: '美股 财报 营收 收入 净利润 总资产 现金流 每股收益 历史 sec xbrl revenue net income',
    properties: {
      company: COMPANY,
      concept: {
        type: 'string',
        maxLength: 120,
        description: 'us-gaap 科目名：NetIncomeLoss 净利润、RevenueFromContractWithCustomerExcludingAssessedTax 营收（旧科目 Revenues）、Assets 总资产、StockholdersEquity 股东权益、NetCashProvidedByUsedInOperatingActivities 经营现金流、EarningsPerShareDiluted 稀释每股收益',
      },
      period: { type: 'string', enum: ['annual', 'quarterly'], description: '年度或单季度，默认 annual；资产类科目是时点数，分别取年报和季报中的期末值' },
      limit: limitProperty(10, 60),
    },
    required: ['company', 'concept'],
    async run(args, client) {
      const concept = matching(args.concept, /^[A-Za-z][A-Za-z0-9]{1,119}$/, 'concept 应为 us-gaap 科目英文名，如 NetIncomeLoss');
      const cik = await resolveCik(args.company, client);
      const body = await get(client, `https://data.sec.gov/api/xbrl/companyconcept/CIK${cik}/us-gaap/${concept}.json`).catch((error: unknown) => {
        if (error instanceof ProviderError && error.kind === 'invalid_input') {
          throw new ProviderError('invalid_input', `该公司没有申报科目 ${concept}，公司之间用的科目名可能不同，请换一个`);
        }
        throw error;
      });
      const [unit, facts] = (Object.entries(body.units ?? {})[0] ?? ['', []]) as [string, any[]];
      const annual = (args.period ?? 'annual') === 'annual';
      const inPeriod = (fact: any) => {
        if (!fact.start) return annual ? /^(10-K|20-F|40-F)/.test(fact.form) && fact.fp === 'FY' : true;
        const days = (Date.parse(fact.end) - Date.parse(fact.start)) / DAY;
        return annual ? days > 340 && days < 390 : days > 75 && days < 105;
      };
      // One period is reported again in later filings; the last one filed includes any restatement.
      const latest = new Map<string, any>();
      for (const fact of facts.filter(inPeriod)) {
        const key = `${fact.start ?? ''}/${fact.end}`;
        const known = latest.get(key);
        if (!known || fact.filed >= known.filed) latest.set(key, fact);
      }
      const rows = [...latest.values()].sort((left, right) => right.end.localeCompare(left.end));
      return {
        table: {
          title: `${body.entityName}：${body.label ?? concept}`,
          columns: columns(['end', '期末', 'date'], ['value', '数值', 'number', unit], ['start', '期初', 'date'], ['form', '来源文件'], ['filed', '提交日', 'date']),
          rows: rows.slice(0, args.limit ?? 10).map(fact => ({ end: fact.end, value: num(fact.val), start: fact.start, form: fact.form, filed: fact.filed })),
          total: rows.length,
        },
        notes: [
          '同一期间被多次申报时取最后一次，已含重述',
          ...(annual ? [] : ['第四季度通常不单独申报，需要用全年减去前三季度']),
          '公司更换科目名后旧科目会停止更新，请留意最新期末日期',
        ],
      };
    },
  },
  {
    name: 'full_text_search',
    title: '美股公告全文检索',
    summary: '在 2001 年以来的 SEC 文件正文中搜索英文词语，返回公司、文件类型和链接',
    category: CATEGORY,
    aliases: '美股 公告 全文 搜索 关键词 提到 关税 风险 sec edgar full text',
    properties: {
      phrase: { type: 'string', maxLength: 200, description: '英文词语，按整句匹配' },
      form: { type: 'string', maxLength: 20, description: '文件类型，如 10-K、8-K' },
      start_date: DATE_PROPERTY('起始日，默认最近 90 天'),
      end_date: DATE_PROPERTY('结束日，默认今天'),
      limit: limitProperty(20, 100),
    },
    required: ['phrase'],
    async run(args, client) {
      const end = args.end_date ? isoDate(args.end_date) : new Date().toISOString().slice(0, 10);
      const start = args.start_date ? isoDate(args.start_date) : new Date(Date.parse(end) - 90 * DAY).toISOString().slice(0, 10);
      const body = await get(client, `https://efts.sec.gov/LATEST/search-index?${query({
        q: `"${String(args.phrase).replace(/"/g, ' ').trim()}"`, forms: args.form?.trim().toUpperCase(), dateRange: 'custom', startdt: start, enddt: end,
      })}`);
      const hits: any[] = body.hits?.hits ?? [];
      return {
        table: {
          title: `SEC 文件中的“${args.phrase}”（${start} 至 ${end}）`,
          columns: columns(['filed', '提交日', 'date'], ['company', '公司'], ['form', '类型'], ['url', '原文'], ['document', '附件类型']),
          rows: hits.slice(0, args.limit ?? 20).map(({ _id, _source: item }) => ({
            filed: item.file_date,
            company: item.display_names?.[0]?.replace(/\s+/g, ' '),
            form: item.form,
            document: item.file_type,
            url: filingUrl(item.ciks[0], item.adsh, String(_id).split(':')[1]),
          })),
          total: num(body.hits?.total?.value),
        },
        notes: ['按相关度排序，不是按时间'],
      };
    },
  },
];

export const secedgarProvider = createOpenProvider('secedgar', 'SEC EDGAR', ENDPOINTS);
