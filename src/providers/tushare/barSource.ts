/** Tushare prices for features that work across sources, one stock at a time or the whole market day by day. */
import { addDays, addMonths, isIntraday, marketToday, periodOf } from '../../quotes/sessions.js';
import { accessScope, currentStore } from '../../quotes/store.js';
import { adjustmentNotes, factorChain, withVwap } from '../../quotes/transform.js';
import type { BarRequest, Bars, Groups, PanelResult, Universe } from '../../quotes/types.js';
import { convertUnit, parseNumber, type Unit } from '../../utils/units.js';
import { describeFailure } from '../../utils/failure.js';
import { inParallel } from '../../utils/parallel.js';
import type { BarSource } from '../extension.js';
import { ProviderError, type ProviderContext } from '../types.js';
import { callTushare, type TushareRow } from './client.js';
import { TUSHARE_CONFIG, withTushareToken } from './config.js';
import { extraColumns, extrasFor, MARKETS, readMinuteQuotes, readQuotes } from './quotes.js';

/** From here on one call per day for the whole market is cheaper than two calls per stock. */
const WHOLE_MARKET_FROM = 100;
const PARALLEL = 5;

/** Runs with the caller's token. The upstream wording stays out of the error, because it may quote the request. */
async function ask<T>(ctx: ProviderContext, work: () => Promise<T>): Promise<T> {
  try {
    return await withTushareToken(ctx, work);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const { kind, reason = 'Tushare 调用失败' } = describeFailure(error) ?? { kind: 'unavailable' as const };
    throw new ProviderError(kind, reason, undefined, reason);
  }
}

const isRateLimit = (error: unknown) => describeFailure(error)?.kind === 'rate_limit';

/** One interface and day, by column. A row object per stock would take ten times the space. */
interface DayTable {
  readonly codes: readonly string[];
  readonly columns: Readonly<Record<string, readonly (number | null)[]>>;
}

/** Undefined while the day is not over or was not published yet, so that an empty answer is never kept. */
async function readDay(api: string, names: readonly string[], day: string): Promise<DayTable> {
  const store = currentStore();
  const key = ['tushare', accessScope(TUSHARE_CONFIG.API_TOKEN), 'day', api, names.join(','), day].join('|');
  const known = await store?.read<DayTable>(key);
  if (known) return known.value;
  const { data, truncated } = await callTushare(api, { trade_date: day }, ['ts_code', ...names].join(','));
  const table: DayTable = {
    codes: data.map(row => String(row.ts_code)),
    columns: Object.fromEntries(names.map(name => [name, data.map(row => parseNumber(row[name]) ?? null)])),
  };
  const settled = day < marketToday('cn') && (data.length > 0 || day < addDays(marketToday('cn'), -10));
  if (settled && !truncated) await store?.write(key, table);
  return table;
}

function weekdays(start: string, end: string): string[] {
  const days: string[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) if (addDays(periodOf(day, 'weekly'), 5) > day) days.push(day);
  return days;
}

const RAW = ['open', 'high', 'low', 'close', 'pre_close', 'vol', 'amount'];

async function wholeMarket(requests: readonly BarRequest[], deadline: number): Promise<PanelResult> {
  const [{ start, end, fields }] = requests;
  const market = MARKETS.cn;
  const extras = extrasFor('cn', fields);
  const sources = [
    { api: market.api, names: RAW }, { api: market.factor!.api, names: [market.factor!.column] },
    ...extras.map(extra => ({ api: extra.api, names: extraColumns(extra).split(',').slice(2) })),
  ];
  const days = weekdays(start, end);
  const jobs = days.flatMap((day, index) => sources.map(source => ({ day, index, ...source })));
  const tables: Record<string, DayTable>[] = days.map(() => ({}));
  let limited = 0;
  const { done } = await inParallel(jobs, PARALLEL, deadline, async ({ api, names, day, index }) => {
    if (limited > 0) return void (limited += 1);
    try {
      tables[index][api] = await readDay(api, names, day);
    } catch (error) {
      if (isRateLimit(error)) limited += 1;
      // Without permission for an extra interface the prices still stand; the formula says what it misses.
      else if (api === market.api) throw error;
    }
  });
  const left = jobs.length - done + limited;
  if (left > 0) return { bars: [], unfinished: `${limited > 0 ? '达到每分钟调用次数，过一分钟再试，' : ''}还差约 ${Math.ceil(left / sources.length)} 个交易日` };

  const position = new Map(requests.map((request, index) => [request.code, index]));
  const series = requests.map(() => ({ times: [] as string[], values: {} as Record<string, number[]> }));
  days.forEach((day, index) => {
    const base = tables[index][market.api];
    if (!base) return;
    const rows = new Map(Object.entries(tables[index]).map(([api, table]) => [api, new Map(table.codes.map((code, row) => [code, row]))]));
    base.codes.forEach(code => {
      const slot = position.get(code);
      if (slot === undefined) return;
      const { times, values } = series[slot];
      times.push(day);
      for (const { api, names } of sources) {
        const row = rows.get(api)?.get(code);
        for (const name of names) (values[name] ??= []).push(row === undefined ? NaN : tables[index][api].columns[name][row] ?? NaN);
      }
    });
  });
  return { bars: requests.map(({ code }, index) => (series[index].times.length > 0 ? toBars(code, series[index], extras) : undefined)) };
}

function toBars(code: string, { times, values }: { times: string[]; values: Record<string, number[]> }, extras: ReturnType<typeof extrasFor>): Bars {
  const market = MARKETS.cn;
  const read = (name: string, unit?: Unit) => Float64Array.from(values[name], value => (unit && Number.isFinite(value) ? convertUnit(value, unit, '元') : value));
  const raw = withVwap({
    open: read('open'), high: read('high'), low: read('low'), close: read('close'),
    volume: read('vol').map(value => value * market.volume!.per), amount: read('amount', market.amount),
  });
  const adjustmentInputs = { factor: values[market.factor!.column] && read(market.factor!.column), exRights: read('pre_close') };
  const chain = factorChain(raw.close, adjustmentInputs.factor, adjustmentInputs.exRights, 'panel');
  const added = extras.flatMap(extra => Object.entries(extra.fields).filter(([, [column]]) => values[column]).map(([name, [column, unit]]) => [name, read(column, unit)]));
  return {
    code, times, adjustmentInputs, fields: { ...raw, ...Object.fromEntries(added), ...(chain && { factor: chain.factor }) },
    units: { volume: '股', amount: '元' }, adjust: 'none', live: false, notes: adjustmentNotes(chain),
  };
}

const INDEX = /^\w{4,}\.(?:SH|SZ|CSI|SI)$/;

/** Members at the last month end before the date, as the index company published them. */
async function indexMembers(code: string, date: string): Promise<Universe | undefined> {
  const { data } = await callTushare('index_weight', { index_code: code, start_date: addMonths(date, -2), end_date: date }, 'index_code,con_code,trade_date,weight');
  const asOf = data.reduce((latest, row) => (String(row.trade_date) > latest ? String(row.trade_date) : latest), '');
  if (!asOf) return undefined;
  const codes = data.filter(row => String(row.trade_date) === asOf).map(row => String(row.con_code));
  return { label: `${code} 成分股（${codes.length} 只）`, market: 'cn', codes: [...new Set(codes)], asOf };
}

/** Everything that traded on the last trading day up to the date, including what was delisted later. */
async function allShares(date: string): Promise<Universe> {
  for (let day = date, tries = 0; tries < 15; day = addDays(day, -1), tries += 1) {
    const { codes } = await readDay(MARKETS.cn.api, RAW, day);
    if (codes.length > 0) return { label: `全部 A 股（${codes.length} 只）`, market: 'cn', codes, asOf: day };
  }
  throw new ProviderError('empty', 'Tushare 最近两周没有返回 A 股日线');
}

/** Shenwan levels stand in for the paper's sector, industry and subindustry. */
async function shenwan(codes: readonly string[], date: string): Promise<Groups> {
  const columns = 'l1_name,l2_name,l3_name,ts_code,in_date,out_date';
  const lists = await Promise.all(['Y', 'N'].map(isNew => callTushare('index_member_all', { is_new: isNew }, columns)));
  const current = new Map<string, TushareRow>();
  for (const row of lists.flatMap(({ data }) => data)) {
    if (String(row.in_date) <= date && (!row.out_date || String(row.out_date) > date)) current.set(String(row.ts_code), row);
  }
  const level = (name: string) => codes.map(code => String(current.get(code)?.[name] ?? ''));
  return { sector: level('l1_name'), industry: level('l2_name'), subindustry: level('l3_name') };
}

const served = Object.keys(MARKETS).filter(market => market !== 'index_global');

export const tushareBars: BarSource = {
  markets: served,
  supports: ({ market, timeframe, adjust }) => served.includes(market)
    && (!isIntraday(timeframe) || market === 'cn')
    && ((adjust ?? 'none') === 'none' || MARKETS[market].factor !== undefined),
  bars: (request, ctx) => ask(ctx, async () => {
    const quotes = isIntraday(request.timeframe) ? await readMinuteQuotes(request) : await readQuotes(request);
    if (!quotes) throw new ProviderError('empty', `Tushare 没有 ${request.code} 在这段时间的行情`);
    return quotes.bars;
  }),
  panel: async (requests, deadline, ctx) => {
    const [{ market, timeframe }] = requests;
    const needsIndex = [...requests[0].fields ?? []].some(name => name.startsWith('index'));
    if (market !== 'cn' || timeframe !== 'daily' || needsIndex || requests.length < WHOLE_MARKET_FROM) return undefined;
    return ask(ctx, () => wholeMarket(requests, deadline));
  },
  universes: "指数代码如 000300.SH（当时的成分股）；cn（当时在市的全部 A 股）",
  universe: async (name, date, ctx) => {
    const text = name.trim();
    if (/^(?:cn|a|a股|全部a股|all)$/i.test(text)) return ask(ctx, () => allShares(date));
    return INDEX.test(text.toUpperCase()) ? ask(ctx, () => indexMembers(text.toUpperCase(), date)) : undefined;
  },
  groups: async (codes, market, date, ctx) => (market === 'cn' ? ask(ctx, () => shenwan(codes, date)) : undefined),
};
