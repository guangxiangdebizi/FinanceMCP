/** Price history of every market this source covers, one definition per market. */
import { adjustFields, adjustmentNotes, alignTo, factorChain, likelySplit, resample, withVwap, type Fields } from '../../quotes/transform.js';
import { ProviderError } from '../types.js';
import { readHistory } from '../../quotes/history.js';
import { referenceFields } from '../../quotes/references.js';
import { addDays, isOpenDay, localTime, marketToday, sessionOf } from '../../quotes/sessions.js';
import { accessScope, currentStore } from '../../quotes/store.js';
import type { Adjustment, BarRequest, Bars } from '../../quotes/types.js';
import { convertUnit, parseNumber, type Unit } from '../../utils/units.js';
import { callTushare, type TushareRow } from './client.js';
import { TUSHARE_CONFIG } from './config.js';

export interface Market {
  readonly title: string;
  readonly api: string;
  readonly fields: string;
  readonly currency: string;
  /** Name of one unit of volume and how many the interface counts as one; absent when it has no volume. */
  readonly volume?: { readonly name: string; readonly per: number };
  readonly amount?: Unit;
  /** The contract size is not in the quotes, so turnover ÷ volume is not a price. */
  readonly multiplied?: true;
  /** Interface with the cumulative adjustment factor. `rolling`: every new dividend changes the old rows, so they cannot be kept. */
  readonly factor?: { readonly api: string; readonly column: string; readonly rolling?: true };
  /** `pre_close` is the ex-rights price, which gives the adjustment step when the factor is missing. */
  readonly exRights?: true;
  /** What a caller gets without asking. */
  readonly adjust?: Adjustment;
  /** Reads a price that the interface does not deliver under its own name. */
  readonly price?: (row: TushareRow, name: string) => number;
}

const EQUITY = 'ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount';
const middle = (...sides: unknown[]) => {
  const known = sides.map(parseNumber).filter(side => side !== undefined);
  return known.length ? known.reduce((sum, side) => sum + side, 0) / known.length : NaN;
};

export const MARKETS: Readonly<Record<string, Market>> = {
  cn: { title: 'A股', api: 'daily', fields: EQUITY, currency: '元', volume: { name: '股', per: 100 }, amount: '千元', factor: { api: 'adj_factor', column: 'adj_factor' }, exRights: true, adjust: 'qfq' },
  fund: { title: '基金', api: 'fund_daily', fields: EQUITY, currency: '元', volume: { name: '份', per: 100 }, amount: '千元', factor: { api: 'fund_adj', column: 'adj_factor' } },
  hk: {
    title: '港股', api: 'hk_daily', fields: EQUITY, currency: '港元', volume: { name: '股', per: 1 }, amount: '元',
    factor: { api: 'hk_adjfactor', column: 'cum_adjfactor', rolling: true },
    // The interface leaves the auctions out of high and low but not out of open and close.
    price: (row, name) => {
      const sides = [row[name], ...(name === 'high' || name === 'low' ? [row.open, row.close] : [])].map(parseNumber).filter(side => side !== undefined);
      return sides.length === 0 ? NaN : name === 'low' ? Math.min(...sides) : Math.max(...sides);
    },
  },
  us: {
    title: '美股', api: 'us_daily', fields: EQUITY.replace('pct_chg', 'pct_change'), currency: '美元', volume: { name: '股', per: 1 }, amount: '元',
    factor: { api: 'us_adjfactor', column: 'cum_adjfactor', rolling: true },
  },
  index: { title: '指数', api: 'index_daily', fields: EQUITY, currency: '元', volume: { name: '股', per: 100 }, amount: '千元', multiplied: true },
  // Most of these indices come without volume and turnover, and the interface does not state their unit.
  index_global: { title: '国际主要指数', api: 'index_global', fields: `${EQUITY},swing`, currency: '' },
  convertible_bond: {
    title: '可转债', api: 'cb_daily', fields: `${EQUITY},bond_value,bond_over_rate,cb_value,cb_over_rate`,
    currency: '元', volume: { name: '张', per: 10 }, amount: '万元',
  },
  futures: {
    title: '期货', api: 'fut_daily', fields: 'ts_code,trade_date,open,high,low,close,settle,change1,change2,vol,amount,oi',
    currency: '元', volume: { name: '手', per: 1 }, amount: '万元', multiplied: true,
  },
  options: {
    title: '期权', api: 'opt_daily', fields: 'ts_code,trade_date,exchange,pre_settle,pre_close,open,high,low,close,settle,vol,amount,oi',
    currency: '元', volume: { name: '手', per: 1 }, amount: '万元', multiplied: true,
  },
  fx: {
    title: '外汇', api: 'fx_daily', fields: 'ts_code,trade_date,bid_open,bid_high,bid_low,bid_close,ask_open,ask_high,ask_low,ask_close,tick_qty',
    currency: '元', price: (row, name) => middle(row[`bid_${name}`], row[`ask_${name}`]),
  },
  repo: {
    title: '债券逆回购', api: 'repo_daily', fields: 'ts_code,trade_date,repo_maturity,weight,amount,num',
    currency: '元', amount: '万元', price: (row, name) => (name === 'close' ? parseNumber(row.weight) ?? NaN : NaN),
  },
};

/** Fields of daily_basic by the names formulas use. */
const VALUATION: Readonly<Record<string, readonly [column: string, unit?: Unit]>> = {
  cap: ['total_mv', '万元'], float_cap: ['circ_mv', '万元'], turnover: ['turnover_rate'],
  pe_ttm: ['pe_ttm'], pb: ['pb'], ps_ttm: ['ps_ttm'], dv_ttm: ['dv_ttm'],
};
const LIMITS: Readonly<Record<string, readonly [column: string, unit?: Unit]>> = { up_limit: ['up_limit'], down_limit: ['down_limit'] };

/** Further interfaces with one row per stock and day, and the fields they add. */
export const EXTRAS = [{ api: 'daily_basic', fields: VALUATION }, { api: 'stk_limit', fields: LIMITS }] as const;
export const extrasFor = (market: string, fields: ReadonlySet<string> | undefined) => (
  market === 'cn' ? EXTRAS.filter(extra => Object.keys(extra.fields).some(name => fields?.has(name))) : []
);
export const extraColumns = (extra: typeof EXTRAS[number]) => `ts_code,trade_date,${Object.values(extra.fields).map(([name]) => name).join(',')}`;

type DatedRow = TushareRow & { readonly time: string };
type Rows = { readonly rows: readonly DatedRow[]; readonly truncated?: boolean };

interface RowQuery {
  readonly api: string;
  readonly fields: string;
  readonly code: string;
  readonly start: string;
  readonly end: string;
  readonly market: string;
  readonly params?: Readonly<Record<string, string>>;
  /** Column with the time of a row, and how the interface writes the first and the last moment of a day. */
  readonly timeColumn?: string;
  readonly moments?: (day: string) => readonly [first: string, last: string];
  /** Old rows change, so they are always fetched again. */
  readonly rolling?: boolean;
}

/** Rows of one interface for one code, oldest first, from the local store where possible. */
async function readRows({ api, fields, code, start, end, market, params, timeColumn = 'trade_date', moments = day => [day, day], rolling }: RowQuery): Promise<Rows> {
  const checkIdentity = (rows: readonly TushareRow[]) => {
    if (market !== 'cn' || (api !== MARKETS.cn.api && api !== MARKETS.cn.factor?.api)) return;
    if (rows.some(row => String(row.ts_code).toUpperCase() !== code.toUpperCase())) {
      throw new ProviderError('invalid_response', 'Tushare 返回的证券代码缺失或不匹配', undefined, '返回的证券代码缺失或不匹配');
    }
  };
  const answer = await readHistory<DatedRow>(rolling ? undefined : currentStore(), {
    key: ['tushare', accessScope(TUSHARE_CONFIG.API_TOKEN), api, code, fields, JSON.stringify(params ?? {})].join('|'),
    start,
    end,
    finalUntil: addDays(marketToday(market), -1),
    async fetch(from, to) {
      const { data, truncated } = await callTushare(api, { ts_code: code, start_date: moments(from)[0], end_date: moments(to)[1], ...params }, fields);
      checkIdentity(data);
      return { rows: data.map(row => ({ ...row, time: String(row[timeColumn]).replace(/\D/g, '') })), truncated };
    },
  });
  checkIdentity(answer.rows);
  return answer;
}

const column = (rows: readonly TushareRow[], read: (row: TushareRow) => number | undefined) => Float64Array.from(rows, row => read(row) ?? NaN);

export const inBaseUnit = (value: unknown, unit: Unit) => {
  const number = parseNumber(value);
  return number === undefined ? undefined : convertUnit(number, unit, '元');
};

function baseFields(rows: readonly TushareRow[], market: Market): Fields {
  const price = market.price ?? ((row: TushareRow, name: string) => parseNumber(row[name]) ?? NaN);
  const { volume, amount } = market;
  const fields: Fields = {
    ...Object.fromEntries(['open', 'high', 'low', 'close'].map(name => [name, column(rows, row => price(row, name))])),
    ...(volume && { volume: column(rows, row => (parseNumber(row.vol) ?? NaN) * volume.per) }),
    ...(amount && { amount: column(rows, row => inBaseUnit(row.amount, amount)) }),
  };
  return market.multiplied ? fields : withVwap(fields);
}

/** Fields that only some formulas need. Without the permission for them the formula says what it misses; the prices still stand. */
async function extraFields(request: BarRequest, times: readonly string[]): Promise<Fields> {
  const parts = await Promise.all(extrasFor(request.market, request.fields).map(async extra => {
    const { rows } = await readRows({ ...request, api: extra.api, fields: extraColumns(extra) }).catch(() => ({ rows: [] as readonly DatedRow[] }));
    const dates = rows.map(row => row.time);
    return Object.fromEntries(Object.entries(extra.fields).map(([name, [source, unit]]) => [name, alignTo(times, {
      times: dates, values: column(rows, row => (unit ? inBaseUnit(row[source], unit) : parseNumber(row[source]))),
    })]));
  }));
  return Object.assign({}, ...parts);
}

async function indexLevels(request: BarRequest, code: string) {
  const { rows } = await readRows({ ...request, api: MARKETS.index.api, fields: MARKETS.index.fields, code });
  return { times: rows.map(row => row.time), open: column(rows, row => parseNumber(row.open)), close: column(rows, row => parseNumber(row.close)) };
}

export interface Quotes {
  readonly market: Market;
  readonly bars: Bars;
  /** The rows behind daily bars, for columns that only this market has. */
  readonly rows: readonly TushareRow[];
  readonly truncated: boolean;
}

const day = (time: string) => `${time.slice(0, 4)}-${time.slice(4, 6)}-${time.slice(6, 8)}`;

/** Adjusted fields, or the unadjusted ones with the reason. */
function adjusted(raw: Fields, times: readonly string[], adjust: Adjustment, market: Market, chain: ReturnType<typeof factorChain>, answered: boolean, first: number) {
  if (adjust === 'none') {
    const split = market.multiplied || chain ? -1 : likelySplit(raw);
    const note = `${day(times[split] ?? '')} 价格突变而成交额没有，多半是拆股或送股；不复权时跨过这一天的指标会失真${market.factor ? '，可以加 adjust=qfq' : ''}`;
    return { fields: raw, adjust, notes: split > 0 ? [note] : [] };
  }
  const cause = answered ? '复权因子不全' : '复权因子请求失败';
  if (!chain) return { fields: raw, adjust: 'none' as const, notes: [cause + '，价格未复权'] };
  return { fields: adjustFields(raw, chain.factor, adjust, first), adjust, notes: chain.derived ? [cause + '，缺的日子用交易所公布的除权昨收价推算'] : [] };
}

/** Undefined when the source has nothing for this code and range. */
export async function readQuotes(request: BarRequest): Promise<Quotes | undefined> {
  const { code } = request;
  const market = MARKETS[request.market];
  const adjust = request.adjust ?? market.adjust ?? 'none';
  const withFactor = Boolean(request.fields?.has('factor') && market.factor);
  const factorOf = adjust === 'none' && !withFactor ? undefined : market.factor;
  const [quotes, factors] = await Promise.all([
    readRows({ ...request, api: market.api, fields: market.fields }),
    // Prices are still useful when the factors cannot be read; the answer says what they are.
    factorOf ? readRows({ ...request, api: factorOf.api, fields: `ts_code,trade_date,${factorOf.column}`, rolling: factorOf.rolling }).catch(() => undefined) : undefined,
  ]);
  const { rows } = quotes;
  if (rows.length === 0) return undefined;

  const times = rows.map(row => row.time);
  const raw = baseFields(rows, market);
  const aligned = factorOf && factors && alignTo(times, {
    times: factors.rows.map(row => row.time), values: column(factors.rows, row => parseNumber(row[factorOf.column])),
  });
  // v5.0.1 stock_data used raw prices if even one daily factor was absent.
  // Explicit adjustments may still reconstruct missing links from ex-rights closes.
  const implicitDaily = request.displayStart !== undefined && request.adjust === undefined;
  const missing = implicitDaily && !aligned?.every(x => x > 0 && Number.isFinite(x));
  const exRights = market.exRights ? column(rows, row => parseNumber(row.pre_close)) : undefined;
  const chain = !missing && factorOf ? factorChain(
    raw.close, aligned,
    exRights,
    withFactor && adjust === 'none' ? 'panel' : 'complete',
  ) : undefined;
  const first = Math.max(0, times.findIndex(time => time >= (request.displayStart ?? request.start)));
  const prices = adjusted(raw, times, adjust, market, chain, Boolean(factors), first);
  if (request.adjust && request.adjust !== prices.adjust) {
    const reason = factors ? '复权因子不全' : '复权因子请求失败';
    throw new ProviderError(factors ? 'unsupported' : 'unavailable', reason, undefined, reason + '，无法按指定口径复权');
  }
  const [extra, reference] = await Promise.all([extraFields(request, times), referenceFields(request.fields, times, async index => (['cn', 'fund'].includes(request.market) ? indexLevels(request, index) : undefined))]);
  const daily: Bars = {
    code,
    times,
    fields: { ...prices.fields, ...extra, ...reference.fields, ...(withFactor && chain && { factor: chain.factor }) },
    units: { volume: market.volume?.name ?? '', amount: market.currency },
    adjust: prices.adjust,
    ...(prices.adjust === 'hfq' && { adjustmentBase: times[first] }),
    ...(withFactor && adjust === 'none' && { adjustmentInputs: { factor: aligned, exRights } }),
    live: isOpenDay(request.market, times[times.length - 1]),
    notes: [...prices.notes, ...adjustmentNotes(chain), ...reference.notes],
  };
  return { market, bars: resample(daily, request.timeframe), rows, truncated: Boolean(quotes.truncated) };
}

const MINUTE_FIELDS = 'ts_code,trade_time,open,high,low,close,vol,amount';
const dashed = (day: string) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;

/** A-share minute bars, unadjusted, labelled with their closing time. */
export async function readMinuteQuotes(request: BarRequest): Promise<Pick<Quotes, 'bars' | 'truncated'> & { readonly rows: readonly TushareRow[] } | undefined> {
  const { rows, truncated } = await readRows({
    ...request, api: 'stk_mins', fields: MINUTE_FIELDS, params: { freq: request.timeframe }, timeColumn: 'trade_time',
    moments: day => [`${dashed(day)} 00:00:00`, `${dashed(day)} 23:59:59`],
  });
  if (rows.length === 0) return undefined;
  const market: Market = { ...MARKETS.cn, volume: { name: '股', per: 1 }, amount: '元' };
  const times = rows.map(row => row.time);
  const bars: Bars = {
    code: request.code, times, fields: baseFields(rows, market), units: { volume: '股', amount: '元' }, adjust: 'none',
    live: times[times.length - 1] > localTime(sessionOf('cn').zone, Date.now()), notes: [],
  };
  return { bars, rows, truncated: Boolean(truncated) };
}
