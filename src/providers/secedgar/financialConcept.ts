import { isIsoDay } from '../../financial/time.js';
import { columns, limitProperty, matching, num, type OpenClient, type OpenEndpoint, shiftDays } from '../openCatalog.js';
import { type ColumnMeta, ProviderError } from '../types.js';
import { CATEGORY, COMPANY, get, resolveCik } from './company.js';
import {
  byPreference, dependsOnShares, type Fact, findSplits, missedSplits, missingSpans, type Period, type PeriodKind, type Series, seriesOf, type Split, splitLabel, type Version,
} from './facts.js';

/**
 * Companies tag the same line differently, change the tag, or move to IFRS. All
 * tags of a row are read and the series with the newest period wins; among equals
 * the first one listed. Any other tag can be asked for by its exact name.
 */
const CONCEPTS = [
  { name: 'revenue', label: '营收', tags: ['us-gaap/Revenues', 'us-gaap/RevenueFromContractWithCustomerExcludingAssessedTax', 'ifrs-full/Revenue'] },
  { name: 'NetIncomeLoss', label: '净利润', tags: ['us-gaap/NetIncomeLoss', 'ifrs-full/ProfitLossAttributableToOwnersOfParent', 'ifrs-full/ProfitLoss'] },
  { name: 'Assets', label: '总资产', tags: ['us-gaap/Assets', 'ifrs-full/Assets'] },
  { name: 'StockholdersEquity', label: '股东权益', tags: ['us-gaap/StockholdersEquity', 'ifrs-full/EquityAttributableToOwnersOfParent', 'ifrs-full/Equity'] },
  { name: 'NetCashProvidedByUsedInOperatingActivities', label: '经营现金流', tags: ['us-gaap/NetCashProvidedByUsedInOperatingActivities', 'ifrs-full/CashFlowsFromUsedInOperatingActivities'] },
  { name: 'EarningsPerShareDiluted', label: '稀释每股收益', tags: ['us-gaap/EarningsPerShareDiluted', 'ifrs-full/DilutedEarningsLossPerShare'] },
] as const;

interface Answer { readonly path: string; readonly entityName: string; readonly label?: string; readonly units: Readonly<Record<string, readonly Fact[]>> }

type Concept = { readonly name: string; readonly label?: string; readonly tags: readonly string[] };

function conceptOf(value: unknown): Concept {
  const asked = String(value).trim().toLowerCase();
  const common = CONCEPTS.find(({ name, label }) => name.toLowerCase() === asked || label === asked);
  if (common) return common;
  const name = matching(value, /^[A-Za-z][A-Za-z0-9]{1,119}$/, `没有常用科目 ${asked.slice(0, 40)}，可用：${CONCEPTS.map(item => item.name).join('、')}，或填写 us-gaap、ifrs-full 的科目英文名`);
  return { name, tags: [`us-gaap/${name}`, `ifrs-full/${name}`] };
}

/** SEC answers 404 for a tag the company never used. Any other failure must not pass for a missing tag. */
async function readTag(cik: string, path: string, client: OpenClient): Promise<Answer[]> {
  try {
    const { entityName, label, units } = await get(client, `https://data.sec.gov/api/xbrl/companyconcept/CIK${cik}/${path}.json`);
    return [{ path, entityName, label, units: units ?? {} }];
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'invalid_input') return [];
    throw error;
  }
}

const newest = ({ periods }: Series) => periods[0].end;

/** Older than the slowest filer's next report: 4 months after a year, 3 months after the fourth quarter. */
const STALE_AFTER_DAYS: Readonly<Record<PeriodKind, number>> = { annual: 500, quarterly: 230 };

interface Selection {
  readonly asOf?: string;
  readonly version: Version;
  readonly detailed: boolean;
  readonly ticker: boolean;
}

function notesFor(series: Series, others: readonly Series[], shown: readonly Period[], kind: PeriodKind, splits: readonly Split[], selection: Selection): string[] {
  const { unit } = series;
  const spans = kind === 'quarterly' ? missingSpans(shown) : [];
  const missed = splits.filter(split => shown.some(period => missedSplits(period, [split]).length > 0));
  const today = selection.asOf ?? new Date().toISOString().slice(0, 10);
  return [
    selection.version === 'first'
      ? '按同一科目、单位和期间取可见记录中首次申报的值，不保证覆盖全部历史版本'
      : '同一期间被多次申报时取最后一次',
    ...(selection.detailed ? [
      `按 SEC 提交日（filed）${selection.asOf ? `截至 ${selection.asOf} 日终（含当日）` : '筛选'}，只使用提交日可确认的记录；不能推断盘中何时可知。`,
      ...(selection.ticker ? ['代码按当前 SEC 映射解析为 CIK，不代表当时代码归属；按历史主体查询请直接指定 CIK。'] : []),
    ] : []),
    ...(shown.some(period => period.val === null) ? ['同一期间同日申报数值冲突，数值留空；请核对申报明细，不能据此计算。'] : []),
    ...(newest(series) < shiftDays(today, -STALE_AFTER_DAYS[kind]) ? [`最新一期只到 ${newest(series)}：可能是公司改用了别的科目，也可能是 SEC 的结构化数据还没有收录之后的报告，可以用 secedgar.filings 查原文`] : []),
    ...(shown.some(period => period.derived) ? ['“累计相减”的季度没有单独申报，由年初至今的累计值相减得出；最早可用日取两项输入提交日的较晚者。'] : []),
    ...(spans.length ? [`以下区间没有单季数据：${spans.join('；')}${dependsOnShares(unit) ? '。每股和股数类数据不能用全年减前三季度推算' : ''}`] : []),
    ...missed.map(split => `“未计入 ${splitLabel(split)}”的期间仍是当时的股本口径，数值没有换算，不能与其他行直接比较。依据：${split.since} 起的文件按 ${splitLabel(split)}重报了部分较早期间`),
    ...(dependsOnShares(unit) && missed.length === 0 ? ['每股和股数类数据按申报时的股本计算；期间若有拆股，较早的期间可能没有调整'] : []),
    ...(dependsOnShares(unit) && selection.detailed ? ['未核对拆并股及股本口径前，不可直接计算同比或与股价拼接。'] : []),
    ...(others.length ? [`公司还申报过：${others.map(item => `${item.tag}（${item.unit}，至 ${newest(item)}）`).join('、')}`] : []),
  ];
}

function inputsOf(period: Period) {
  return period.inputs.map(({ start, end, val, form, filed, accn }) => ({
    role: !period.derived ? 'reported' : end === period.end ? 'minuend' : 'subtrahend',
    start: start ?? null, end, value: val, form, filed, accession: accn ?? null,
  }));
}

function evidenceColumns({ detailed, asOf }: Selection): ColumnMeta[] {
  return [
    ...columns(['cik', 'CIK'], ['tag', 'XBRL 科目']),
    ...(detailed ? columns(['version', '版本选择']) : []),
    ...(asOf ? columns(['as_of', '截至日']) : []),
    { key: 'inputs', label: '申报明细' },
  ].map(column => ({ ...column, requested: true }));
}

export const financialConcept: OpenEndpoint = {
  name: 'financial_concept',
  title: '美股财务科目历史数据',
  summary: '一家美国上市公司某个财务科目的历年或历季数值，直接取自 SEC 的 XBRL 申报数据',
  category: CATEGORY,
  aliases: '美股 财报 营收 收入 净利润 总资产 现金流 每股收益 历史 sec xbrl revenue net income',
  market: '美股',
  properties: {
    company: COMPANY,
    concept: {
      type: 'string',
      maxLength: 120,
      description: `常用：${CONCEPTS.map(rule => `${rule.name} ${rule.label}`).join('、')}，会自动选用该公司在用的科目（含 IFRS）；也可填 us-gaap 或 ifrs-full 的科目原名。查营收请用 revenue：有的公司用 Revenues（总营收），有的只用 RevenueFromContractWithCustomerExcludingAssessedTax（客户合同收入）`,
    },
    period: { type: 'string', enum: ['annual', 'quarterly'], description: '年度或单季度，默认 annual；资产类科目是时点数，分别取年报和季报中的期末值' },
    as_of: { type: 'string', format: 'date', description: '只用此日（含）之前提交的 SEC 记录，格式 YYYY-MM-DD，日终口径，不代表盘中可知' },
    version: { type: 'string', enum: ['first', 'latest'], description: '同一科目、单位和期间按可见提交日取最早值（first）或最新值（latest，默认）' },
    unit: { type: 'string', maxLength: 20, description: '计量单位，如 USD、CNY、USD/shares；不填取数据最新的一种' },
    limit: limitProperty(10, 60),
  },
  required: ['company', 'concept'],
  async run(args, client) {
    const concept = conceptOf(args.concept);
    const kind: PeriodKind = args.period ?? 'annual';
    if (args.as_of !== undefined && !isIsoDay(args.as_of)) throw new ProviderError('invalid_input', 'as_of 应为有效日期 YYYY-MM-DD');
    const selection: Selection = {
      asOf: args.as_of, version: args.version ?? 'latest',
      detailed: args.as_of !== undefined || args.version !== undefined,
      ticker: !/^\d+$/.test(args.company.trim()),
    };
    const { asOf, version, detailed } = selection;
    const cik = await resolveCik(args.company, client);
    const answers = (await Promise.all(concept.tags.map(path => readTag(cik, path, client)))).flat();
    if (answers.length === 0 && !asOf) {
      throw new ProviderError('invalid_input', `该公司没有申报科目 ${concept.name}（us-gaap 和 ifrs-full 都查过），请换一个科目，常用的有 ${CONCEPTS.map(rule => rule.name).join('、')}`);
    }
    const candidates = byPreference(answers.flatMap(({ path, units }) => seriesOf(path.replace('/', ':'), units, kind, version, asOf)));
    if (candidates.length === 0) {
      if (asOf) throw new ProviderError('empty', `截至 ${asOf} 日终，SEC 未提供可确认当时可见的${kind === 'annual' ? '年度' : '单季度'}数据（${concept.name}）`);
      throw new ProviderError('empty', `该公司申报过 ${answers.map(answer => answer.path.split('/')[1]).join('、')}，但没有${kind === 'annual' ? '年度' : '单季度'}数据，可以把 period 改为 ${kind === 'annual' ? 'quarterly' : 'annual'}`);
    }
    const unit = args.unit?.trim().toLowerCase();
    const series = unit ? candidates.find(item => item.unit.toLowerCase() === unit) : candidates[0];
    if (!series) throw new ProviderError('invalid_input', `没有以 ${String(args.unit).slice(0, 20)} 计的数据，可用：${[...new Set(candidates.map(item => item.unit))].join('、')}`);

    const answer = answers.find(item => item.path.replace('/', ':') === series.tag)!;
    const shown = series.periods.slice(0, args.limit ?? 10);
    const splits = findSplits(series.facts, series.unit);
    const conflicts = shown.some(period => period.val === null);
    const derived = shown.some(period => period.derived);
    const evidence = detailed || conflicts || derived;
    const basis = (period: Period) => {
      if (period.val === null) return '无法判断';
      const missed = missedSplits(period, splits);
      return missed.length ? `未计入 ${missed.map(splitLabel).join('、')}` : detailed ? '未发现股本口径差异' : '与最新申报一致';
    };
    return {
      table: {
        title: asOf ? `CIK ${cik}：${concept.label ?? concept.name}（${series.tag}）`
          : `${answer.entityName}：${concept.label ?? answer.label ?? concept.name}（${series.tag}）`,
        columns: [
          ...columns(
            ['end', '期末', 'date'], ['value', '数值', 'number', series.unit],
            ...(splits.length ? [['basis', '股本口径'] as const] : []),
            ...(kind === 'quarterly' || conflicts ? [['method', '取值方式'] as const] : []),
            ...(shown.some(period => period.start) ? [['start', '期初', 'date'] as const] : []),
            ['form', '来源文件'], ['filed', derived ? '输入最晚提交日' : '提交日', 'date'],
          ),
          ...(evidence ? evidenceColumns(selection) : []),
        ],
        rows: shown.map(period => ({
          end: period.end, value: num(period.val), basis: basis(period),
          method: period.val === null ? '同日申报冲突' : period.derived ? '累计相减' : '单独申报',
          start: period.start, form: period.form, filed: period.filed,
          ...(evidence && { cik, tag: series.tag, inputs: inputsOf(period) }),
          ...(detailed && { version, as_of: asOf }),
        })),
        total: series.periods.length,
      },
      notes: notesFor(series, candidates.filter(item => item !== series), shown, kind, splits, selection),
    };
  },
};
