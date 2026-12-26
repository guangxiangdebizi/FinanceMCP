import { FACTORS, searchFactors } from '../../factors/registry.js';
import { FAMILIES, type FactorDefinition, type Family, type Unit } from '../../factors/definition.js';
import { planFactors, type FactorPlan } from '../../factors/request.js';
import { FormulaError } from '../../factors/syntax.js';
import { buildFactorTable } from '../../factors/table.js';
import type { Node } from '../../factors/compile.js';
import { fieldsOf } from '../../factors/compile.js';
import { addMonths, barsPerYear, sessionOf, startWithHistory } from '../../quotes/sessions.js';
import { ADJUST_LABELS, shownTime } from '../../quotes/table.js';
import { firstBarFrom } from '../../quotes/transform.js';
import type { Timeframe } from '../../quotes/types.js';
import { columns, isoDate, limitProperty, type OpenEndpoint } from '../openCatalog.js';
import { type ColumnMeta, ProviderError, type ProviderContext } from '../types.js';
import { loadPanel, marketOf, requireQuotes, selectUniverse, today, valuesOf, type LoadedPanel } from './universe.js';

export const CATEGORY = '技术指标与量化因子';

/** A wrong formula is the caller's to correct. */
export function asInput<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof FormulaError) throw new ProviderError('invalid_input', error.message);
    throw error;
  }
}

export const compactDate = (value: unknown) => isoDate(value).replaceAll('-', '');

const FACTORS_PROPERTY = {
  type: 'string', maxLength: 10_000,
  description: "指标或因子，空格分隔，参数可省，如 'macd rsi(6,12) wq12 gtja5 beta'；也可写公式，用分号隔开，如 '动量: close/delay(close,20)-1'",
};
const CODES_PROPERTY = { type: 'array', items: { type: 'string', maxLength: 40 }, description: "代码列表，如 ['600519.SH','000001.SZ'] 或 ['BTCUSDT']" };
const MARKET_PROPERTY = { type: 'string', enum: ['cn', 'hk', 'us', 'fund', 'index', 'futures', 'convertible_bond', 'crypto'], description: '市场，多数代码可以自动识别' };
export const UNIVERSE_PROPERTY = { type: 'string', maxLength: 40, description: "股票池：指数代码如 '000300.SH'（成分股，需 Tushare）、'cn'（全部 A 股，需 Tushare）、'crypto:50'（成交额前 50 的加密货币，免费）" };
export const SELECTION = { codes: CODES_PROPERTY, universe: UNIVERSE_PROPERTY, market: MARKET_PROPERTY };

/** Ranks inside a handful of names would look like a factor value and mean nothing. */
const MIN_CROSS_SECTION = 10;

export function assertUniverse(plan: FactorPlan, size: number): void {
  const names = plan.items.filter(item => item.needsUniverse).map(item => item.name);
  if (names.length > 0 && size < MIN_CROSS_SECTION) {
    throw new ProviderError('invalid_input', `${names.join('、')} 要在一个股票池里排名，只有 ${size} 只没有意义。请给出 universe（如 000300.SH、crypto:50）或至少 ${MIN_CROSS_SECTION} 个 codes`);
  }
}

/** One table column per factor output, with names that stay unique as row keys. */
export function factorColumns(plan: FactorPlan): { meta: ColumnMeta; unit: Unit; node: Node }[] {
  return plan.items.flatMap((item, order) => item.columns.map(({ label, unit, node }, slot) => ({
    meta: { key: `f${order}_${slot}`, label, type: 'number' as const, priority: 10 + order * 10 + slot, ...(unit === 'percent' && { unit: '%' }) }, unit, node,
  })));
}

export function rounded(value: number, decimals: number): number | undefined {
  return Number.isFinite(value) ? Number(value.toFixed(decimals)) : undefined;
}

/** Decimals that suit one column across securities whose prices differ by orders of magnitude: six significant digits. */
export function significantValue(value: number): number | undefined {
  return Number.isFinite(value) ? Number(value.toPrecision(6)) : undefined;
}

export function explain(plan: FactorPlan): string[] {
  const seen = new Set<FactorDefinition>();
  return plan.items.flatMap(({ name, factor }) => {
    if (!factor || seen.has(factor)) return factor ? [] : [`${name}（自写公式）`];
    seen.add(factor);
    return [`${factor.title}（${name}）：${factor.note}`];
  });
}

export function panelNotes({ source, missing, notes }: LoadedPanel): string[] {
  return [
    `行情来源：${source}`,
    ...notes,
    ...(missing.length > 0 ? [`${missing.length} 只没有行情，未计入：${missing.slice(0, 10).join('、')}${missing.length > 10 ? ' 等' : ''}`] : []),
  ];
}

const listEndpoint: OpenEndpoint = {
  name: 'list',
  title: '指标与因子目录',
  summary: `按名称、用途或类别查找内置的 ${FACTORS.length} 个技术指标和量化因子，看参数、口径和公式`,
  category: CATEGORY,
  aliases: '技术指标 指标公式 有哪些指标 因子库 因子池 alpha 公式 定义 参数 MACD KDJ RSI 布林带 均线 WorldQuant 国泰君安191 Alpha158 Alpha101 indicator factor list',
  properties: {
    keyword: { type: 'string', maxLength: 100, description: '名称或用途，如 macd、量价、波动率、反转' },
    family: { type: 'string', enum: Object.keys(FAMILIES), description: Object.entries(FAMILIES).map(([key, label]) => `${key}=${label}`).join(' ') },
    limit: limitProperty(20, FACTORS.length),
    offset: { type: 'integer', minimum: 0, description: '跳过前几个，用来翻页' },
  },
  async run(args) {
    const found = searchFactors({ keyword: args.keyword, family: args.family as Family | undefined });
    const offset = args.offset ?? 0;
    const shown = found.slice(offset, offset + (args.limit ?? 20));
    return {
      table: {
        title: '内置指标与因子',
        columns: columns(['name', '名称'], ['title', '中文名'], ['params', '参数（默认值）'], ['note', '说明'], ['formula', '公式'], ['outputs', '输出'], ['family', '类别'], ['aliases', '别名']),
        rows: shown.map(({ id, title, params, note, formula, outputs, family, aliases }) => ({
          name: id, title, params: params.map(({ name, value }) => `${name}=${value}`).join(' ') || '无', note, formula: formula ?? '递推计算，见说明',
          outputs: outputs.map(({ key, label }) => (outputs.length > 1 ? `${key}（${label}）` : label)).join('、'), family: FAMILIES[family], aliases: aliases.join('、'),
        })),
        total: found.length,
      },
      notes: ['在 stock_data、stock_data_minutes、index_data 的 indicators 里直接写名称即可；多输出的指标在公式里写成 macd(12,26,9).dif'],
    };
  },
};

const DEFAULT_DAYS = 1;

async function history(code: string, args: Readonly<Record<string, any>>, plan: FactorPlan, ctx: ProviderContext) {
  const market = marketOf(code, args.market);
  const timeframe: Timeframe = args.timeframe ?? 'daily';
  const end = args.end_date ? compactDate(args.end_date) : today(market);
  const start = args.start_date ? compactDate(args.start_date) : addMonths(end, -DEFAULT_DAYS);
  if (start > end) throw new ProviderError('invalid_input', 'start_date 不能晚于 end_date');
  const nodes = plan.items.flatMap(item => item.columns.map(column => column.node));
  const { bars, source } = await requireQuotes(ctx.quotes).bars({
    code: code.toUpperCase(), market, timeframe, start: startWithHistory(start, Math.max(0, plan.bars - 1), market, timeframe), end, adjust: args.adjust, fields: fieldsOf(nodes),
  });
  const first = firstBarFrom(bars.times, start);
  if (first >= bars.times.length) throw new ProviderError('empty', '这段时间没有K线');
  const table = buildFactorTable(plan, {
    fields: bars.fields, year: barsPerYear(market, timeframe), lot: sessionOf(market).lot, units: bars.units, first: { index: first, date: shownTime(bars.times[first]) },
  });
  const newest = bars.times.length - 1;
  const rows = Array.from({ length: newest - first + 1 }, (_, row) => ({
    date: shownTime(bars.times[newest - row]), close: significantValue(bars.fields.close[newest - row]),
    ...Object.fromEntries(table.cells(row).map((cell, slot) => [`f${slot}`, cell === 'N/A' ? undefined : Number(cell)])),
  }));
  return {
    table: {
      title: `${bars.code} 指标与因子（${ADJUST_LABELS[bars.adjust]}）`,
      columns: [...columns(['date', '日期'], ['close', '收盘', 'number']), ...table.headers.map((label, slot) => ({ key: `f${slot}`, label, type: 'number' as const, priority: 10 + slot }))],
      rows,
    },
    notes: [`行情来源：${source}`, ...bars.notes, ...(bars.live ? [`${shownTime(bars.times[newest])} 的K线还没走完`] : []), ...table.legend.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2).replaceAll('**', ''))],
  };
}

const computeEndpoint: OpenEndpoint = {
  name: 'compute',
  title: '计算指标与因子',
  summary: '一只标的给出每日序列，多只标的给出同一天的横向对比；支持全部内置指标、Alpha101/191/158 和自写公式',
  category: CATEGORY,
  aliases: '计算 技术指标 因子值 因子暴露 横向对比 多只股票 比较 alpha 量化 自定义公式 指标计算 compute factor',
  properties: {
    ...SELECTION,
    factors: FACTORS_PROPERTY,
    timeframe: { type: 'string', enum: ['daily', 'weekly', 'monthly'], description: '默认 daily' },
    start_date: { type: 'string', description: '序列的起始日，格式 YYYY-MM-DD，默认最近一个月；只对单只标的有效' },
    end_date: { type: 'string', description: '序列的截止日，或横向对比的日期，格式 YYYY-MM-DD，默认最近' },
    adjust: { type: 'string', enum: ['none', 'qfq', 'hfq'], description: '单只标的的复权方式，默认 A 股前复权' },
  },
  required: ['factors'],
  async run(args, _client, ctx) {
    const plan = asInput(() => planFactors(args.factors));
    const single = !args.universe && args.codes?.length === 1;
    if (single && plan.items.every(item => !item.needsUniverse)) return asInputAsync(() => history(args.codes[0], args, plan, ctx));

    const quotes = requireQuotes(ctx.quotes);
    const end = args.end_date ? compactDate(args.end_date) : undefined;
    const universe = await selectUniverse(quotes, args, end ?? today('cn'));
    assertUniverse(plan, universe.codes.length);
    const date = end ?? today(universe.market);
    const shown = factorColumns(plan);
    const loaded = await loadPanel(quotes, universe, shown.map(({ node }) => node), { start: date, end: date, timeframe: args.timeframe });
    const values = await valuesOf(shown.map(({ node }) => node), loaded);
    const last = loaded.dates.length - 1;
    return {
      table: {
        title: `${universe.label} ${shownTime(loaded.dates[last])}`,
        columns: [...columns(['code', '代码'], ['close', '收盘', 'number']), ...shown.map(({ meta }) => meta)],
        rows: loaded.members.flatMap(({ code, times, fields }, which) => (times.at(-1) === loaded.dates[last] ? [{
          code, close: fields.close.at(-1), ...Object.fromEntries(shown.map(({ meta }, slot) => [meta.key, significantValue(values[slot][which][last])])),
        }] : [])),
      },
      notes: [...panelNotes(loaded), ...explain(plan), ...(plan.items.some(item => item.needsUniverse) ? [`排名只在这 ${loaded.members.length} 只里进行`] : [])],
    };
  },
};

/** The evaluator reports a missing data field as a formula error too. */
export async function asInputAsync<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof FormulaError) throw new ProviderError('invalid_input', error.message);
    throw error;
  }
}

export const COMPUTE_ENDPOINTS: readonly OpenEndpoint[] = [listEndpoint, computeEndpoint];


