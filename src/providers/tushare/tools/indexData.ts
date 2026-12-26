import { ProviderError } from '../../types.js';
import type { FactorTable } from '../../../factors/table.js';
import { barNotices, factorsOf, quoteTable, type QuoteColumn } from '../../../quotes/table.js';
import type { Bars, Timeframe } from '../../../quotes/types.js';
import { dateRange, planIndicators, withHistory } from '../../../tools/stockDataDetail/request.js';
import { failed, invalidInput } from '../../../utils/failure.js';
import { INDEX_DATA_TYPES, normalizeFinancialCode, normalizeOptionalEnumInput } from '../../../utils/inputValidation.js';
import { convertUnit, parseNumber } from '../../../utils/units.js';
import { callTushare, incompleteNotice, type TushareResult } from '../client.js';
import { MISSING, shown } from '../figures.js';
import { readQuotes } from '../quotes.js';

export interface IndexDataArgs {
  readonly code: string;
  readonly start_date?: string;
  readonly end_date?: string;
  readonly data_type?: string;
  readonly indicators?: string;
}

const text = (value: string) => ({ content: [{ type: 'text', text: value }] });

const PROFILE: readonly (readonly [field: string, label: string])[] = [
  ['ts_code', '代码'], ['name', '名称'], ['fullname', '全称'], ['market', '市场'], ['publisher', '发布方'], ['index_type', '指数类型'],
  ['category', '类别'], ['base_date', '基期'], ['base_point', '基点'], ['list_date', '上市日期'], ['weight_rule', '权重规则'], ['exp_date', '终止日期'],
];

async function profile(code: string) {
  const { data: [row] } = await callTushare('index_basic', { ts_code: code }, `${PROFILE.map(([field]) => field).join(',')},desc`);
  if (!row) throw new ProviderError('empty', `未找到指数${code}的基本信息`);
  const lines = PROFILE.map(([field, label]) => `| ${label} | ${shown(row[field])} |`);
  return text(`# ${row.name || code} 指数基本信息\n\n| 字段 | 值 |\n|------|-----|\n${lines.join('\n')}\n${row.desc ? `\n**描述**: ${row.desc}` : ''}`);
}

const YI = (value: unknown) => {
  const yuan = parseNumber(value);
  return yuan === undefined ? MISSING : convertUnit(yuan, '元', '亿元').toFixed(2);
};
const two = (value: unknown) => parseNumber(value)?.toFixed(2) ?? MISSING;
const VALUATION: readonly (readonly [field: string, label: string, show: (value: unknown) => string])[] = [
  ['total_mv', '总市值(亿)', YI], ['float_mv', '流通市值(亿)', YI], ['turnover_rate', '换手率%', two], ['turnover_rate_f', '换手率(自由)%', two],
  ['pe', 'PE', two], ['pe_ttm', 'PE(TTM)', two], ['pb', 'PB', two],
];

async function valuation(code: string, start: string, end: string) {
  const result: TushareResult = await callTushare(
    'index_dailybasic', { ts_code: code, start_date: start, end_date: end }, `ts_code,trade_date,${VALUATION.map(([field]) => field).join(',')}`,
  );
  const rows = result.data.toSorted((a, b) => String(b.trade_date).localeCompare(String(a.trade_date)));
  if (rows.length === 0) throw new ProviderError('empty', `未找到指数${code}的估值数据`);
  const lines = rows.map(row => `| ${[row.trade_date, ...VALUATION.map(([field, , show]) => show(row[field]))].join(' | ')} |`);
  return text([
    `# ${code} 指数估值指标 (${rows.at(-1)!.trade_date} 至 ${rows[0].trade_date})\n`,
    incompleteNotice(result) + `| 日期 | ${VALUATION.map(([, label]) => label).join(' | ')} |`,
    `|------|${VALUATION.map(() => '------').join('|')}|`,
    ...lines,
    '\n---\n*数据来源: Tushare index_dailybasic*',
  ].join('\n'));
}

/** Change over the period, measured from the close before its first bar, so that the first day counts too. */
function trend(bars: Bars, first: number, before: number | undefined): string {
  const { close } = bars.fields;
  const base = first > 0 ? close[first - 1] : before;
  const change = base ? (close[close.length - 1] / base - 1) * 100 : NaN;
  if (!Number.isFinite(change)) return '缺少昨收，无法计算';
  return change === 0 ? '持平' : `${change > 0 ? '上涨' : '下跌'} ${Math.abs(change).toFixed(2)}%（以首日昨收为基准）`;
}

const TITLES: Readonly<Record<string, { market: string; timeframe: Timeframe; title: string }>> = {
  daily: { market: 'index', timeframe: 'daily', title: '日线行情' },
  weekly: { market: 'index', timeframe: 'weekly', title: '周线行情' },
  monthly: { market: 'index', timeframe: 'monthly', title: '月线行情' },
  global: { market: 'index_global', timeframe: 'daily', title: '国际主要指数日线行情' },
};
export const INDEX_HISTORY_TYPES = Object.keys(TITLES);
/** One bar more than shown, so that the first week or month has a previous close. */
const PREVIOUS_BAR = 2;

async function history(code: string, dataType: string, args: IndexDataArgs) {
  const { market, timeframe, title } = TITLES[dataType];
  const { start, end } = dateRange(args, market, timeframe);
  const plan = planIndicators(args.indicators);
  const request = withHistory({ code, market, timeframe, start, end }, { ...plan, bars: Math.max(PREVIOUS_BAR, plan.bars) });
  const quotes = await readQuotes(request);
  const first = quotes ? quotes.bars.times.findIndex(time => time >= start) : -1;
  if (!quotes || first < 0) throw new ProviderError('empty', `未找到指数${code}的${title}数据`);

  const { bars, rows } = quotes;
  const { times, fields } = bars;
  const daily = timeframe === 'daily';
  const previous = (index: number) => (daily ? parseNumber(rows[index].pre_close) : index > 0 ? fields.close[index - 1] : undefined);
  const change = (index: number) => fields.close[index] - (previous(index) ?? NaN);
  const point = (value: number, digits = 4) => (Number.isFinite(value) ? String(Number(value.toFixed(digits))) : MISSING);
  const amount = (index: number) => (Number.isFinite(fields.amount?.[index]) ? String(convertUnit(fields.amount[index], '元', '千元')) : MISSING);
  const columns: QuoteColumn[] = [
    { label: '日期', cell: index => times[index] },
    ...(['open', 'high', 'low', 'close'] as const).map((name, slot) => ({ label: ['开盘', '最高', '最低', '收盘'][slot], cell: (index: number) => point(fields[name][index]) })),
    { label: '涨跌', cell: index => point(change(index)) },
    { label: '涨跌幅%', cell: index => (daily ? shown(rows[index].pct_chg) : point((change(index) / (previous(index) ?? NaN)) * 100)) },
    ...(market === 'index'
      ? [
        { label: '成交量(手)', cell: (index: number) => point(fields.volume[index] / quotes.market.volume!.per, 0) },
        { label: '成交额(千元)', cell: amount },
      ]
      : [
        { label: '振幅%', cell: (index: number) => shown(rows[index].swing) },
        { label: '成交量', cell: (index: number) => shown(rows[index].vol) },
        { label: '成交额', cell: (index: number) => shown(rows[index].amount) },
      ]),
  ];
  const factors: FactorTable = await factorsOf(plan, bars, request, start, rows.map(row => row.close));
  const notices = incompleteNotice({ data: [...rows], truncated: quotes.truncated }) + barNotices(bars, timeframe);
  const table = quoteTable(bars, columns, start, factors).text;
  return text(`# ${code} 指数${title} (${times[first]} 至 ${times[times.length - 1]})\n\n## 期间走势: ${trend(bars, first, previous(first))}\n\n${notices}${table}${factors.legend}`);
}

export const indexData = {
  async run(args: IndexDataArgs) {
    try {
      const code = normalizeFinancialCode(args.code, { maxLength: 32 });
      const dataType = normalizeOptionalEnumInput(args.data_type, INDEX_DATA_TYPES, 'data_type') ?? 'daily';
      if (dataType in TITLES) return await history(code, dataType, args);
      if (args.indicators) throw invalidInput(`data_type=${dataType} 没有K线，不能算技术指标，请去掉 indicators`);
      if (dataType === 'basic') return await profile(code);
      const { start, end } = dateRange(args, 'index');
      return await valuation(code, start, end);
    } catch (error) {
      console.error('获取指数数据失败:', error);
      return failed(error, text('# 获取指数数据失败\n\n请检查指数代码和日期。'));
    }
  },
};
