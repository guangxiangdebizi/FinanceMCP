import { columns, createOpenProvider, DATE_PROPERTY, isoRange, limitProperty, num, type OpenEndpoint, query } from '../openCatalog.js';
import { ProviderError } from '../types.js';
import { CATEGORY, COMPANY, get, resolveCik } from './company.js';
import { financialConcept } from './financialConcept.js';

const DEFAULT_DAYS = 90;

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
    market: '美股',
    properties: {
      company: COMPANY,
      form: { type: 'string', maxLength: 20, description: '文件类型，如 10-K（年报）、10-Q（季报）、8-K（重大事项）、4（内部人交易）；不填返回全部' },
      limit: limitProperty(20, 100),
    },
    required: ['company'],
    async run(args, client) {
      const cik = await resolveCik(args.company, client);
      const body = await get(client, `https://data.sec.gov/submissions/CIK${cik}.json`);
      const { recent } = body.filings;
      const form = args.form?.trim().toUpperCase();
      const rows = (recent.accessionNumber as string[]).map((accession, index) => ({
        filed: recent.filingDate[index],
        form: recent.form[index],
        period: recent.reportDate[index],
        description: recent.primaryDocDescription[index],
        items: recent.items[index],
        url: filingUrl(cik, accession, recent.primaryDocument[index]),
      })).filter(row => !form || row.form.toUpperCase() === form);
      // The index covers a year or 1000 filings, whichever is more; for a large bank a year is over 20000.
      const covered = `${recent.filingDate.at(-1)} 以来提交的 ${recent.accessionNumber.length} 份文件`;
      if (rows.length === 0) throw new ProviderError('empty', `${body.name} 在 ${covered}中没有 ${form ?? '可列出的文件'}`);
      return {
        table: {
          title: `${body.name} 的 SEC 文件`,
          columns: columns(['filed', '提交日', 'date'], ['form', '类型'], ['period', '报告期', 'date'], ['url', '原文'], ['description', '说明'], ['items', '8-K 事项编号']),
          rows: rows.slice(0, args.limit ?? 20),
          total: rows.length,
        },
        notes: [`只检索 ${covered}，更早的不在内`],
      };
    },
  },
  financialConcept,
  {
    name: 'full_text_search',
    title: '美股公告全文检索',
    summary: '在 2001 年以来的 SEC 文件正文中搜索英文词语，返回公司、文件类型和链接',
    category: CATEGORY,
    aliases: '美股 公告 全文 搜索 关键词 提到 关税 风险 sec edgar full text',
    market: '美股',
    properties: {
      phrase: { type: 'string', maxLength: 200, description: '英文词语，按整句匹配' },
      form: { type: 'string', maxLength: 20, description: '文件类型，如 10-K、8-K' },
      start_date: DATE_PROPERTY('起始日，默认最近 90 天'),
      end_date: DATE_PROPERTY('结束日，默认今天'),
      limit: limitProperty(20, 100),
    },
    required: ['phrase'],
    async run(args, client) {
      const { start, end } = isoRange(args.start_date, args.end_date, DEFAULT_DAYS);
      const body = await get(client, `https://efts.sec.gov/LATEST/search-index?${query({
        q: `"${String(args.phrase).replace(/"/g, ' ').trim()}"`, forms: args.form?.trim().toUpperCase(), dateRange: 'custom', startdt: start, enddt: end,
      })}`);
      // A failed search comes back as HTTP 200 with an error object and no hits.
      if (!Array.isArray(body.hits?.hits)) throw new ProviderError('unavailable', 'SEC 全文检索这次没有完成，请稍后再试或缩小日期范围');
      const hits: any[] = body.hits.hits;
      const { value: total, relation } = body.hits.total ?? {};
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
          total: num(total),
        },
        notes: ['按相关度排序，不是按时间', ...(relation === 'gte' ? [`命中数超过 ${total}，SEC 只给出这个下限`] : [])],
      };
    },
  },
];

export const secedgarProvider = createOpenProvider('secedgar', 'SEC EDGAR', ENDPOINTS);
