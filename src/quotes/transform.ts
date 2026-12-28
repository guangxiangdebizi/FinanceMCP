/** Turns stored daily bars into what was asked for: adjusted prices, weeks, months, a shorter range. */
import type { Series } from '../factors/kernels.js';
import { periodEnd, periodOf } from './sessions.js';
import type { Adjustment, Bars, Timeframe } from './types.js';

const PRICES = ['open', 'high', 'low', 'close', 'vwap'] as const;
const FLOWS = new Set(['volume', 'raw_volume', 'amount', 'turnover']);

export type Fields = Readonly<Record<string, Series>>;

/** Prices are rounded, so an average may miss the range by a little. */
const RANGE_TOLERANCE = 0.01;

/**
 * Turnover divided by volume. Without turnover there is no average price, and none is made up. An
 * average outside the day's range means that the two do not measure the same thing.
 */
export function withVwap(fields: Fields): Fields {
  const { volume, amount, high, low } = fields;
  if (!volume || !amount || fields.vwap) return fields;
  const vwap = amount.map((value, index) => {
    const average = volume[index] > 0 ? value / volume[index] : NaN;
    return average >= low[index] * (1 - RANGE_TOLERANCE) && average <= high[index] * (1 + RANGE_TOLERANCE) ? average : NaN;
  });
  return { ...fields, vwap };
}

/**
 * Cumulative adjustment factor. Where the source has none for a day, the previous close divided by the
 * ex-rights previous close that the exchange publishes gives the same step. Undefined when neither
 * exists: mixing adjusted and unadjusted prices would create a jump that never happened.
 */
export function factorChain(
  close: Series, factor: Series | undefined, exRights?: Series, mode: 'complete' | 'panel' = 'complete',
): { factor: Series; derived: boolean; gap?: number } | undefined {
  const chain = new Float64Array(close.length);
  let derived = false;
  for (let index = 0; index < chain.length; index += 1) {
    if (index === 0) {
      chain[0] = 1;
      continue;
    }
    const known = factor && factor[index] > 0 && factor[index - 1] > 0;
    const step = known ? factor[index] / factor[index - 1] : close[index - 1] / (exRights?.[index] ?? NaN);
    const next = chain[index - 1] * step;
    if (!(next > 0 && Number.isFinite(next))) {
      if (mode === 'complete') return undefined;
      // A gap tomorrow must not un-adjust yesterday's panel. Never join two unanchored stretches.
      chain.fill(NaN, index);
      return { factor: chain, derived, gap: index };
    }
    derived ||= !known;
    chain[index] = next;
  }
  return { factor: chain, derived };
}

export const CHAIN_GAP_NOTE = '复权链中断：保留此前已核实的区间，自缺口起该标的的复权价格和跨期收益不可用。';

export function adjustmentNotes(chain: ReturnType<typeof factorChain>): string[] {
  return chain?.gap === undefined ? [] : [CHAIN_GAP_NOTE];
}

/**
 * Scales prices by the cumulative factor and share volume the other way, so that a bonus issue shows up
 * neither as a crash nor as a surge in volume. Turnover needs no adjustment. `raw_volume` keeps what was
 * traded, for display.
 */
export function adjustFields(fields: Fields, factor: Series, adjust: Adjustment, first = 0): Fields {
  if (adjust === 'none' || factor.length === 0) return fields;
  const base = adjust === 'qfq' ? factor[factor.length - 1] : factor[first];
  const scaled = PRICES.filter(name => fields[name]).map(name => [name, fields[name].map((price, index) => (price * factor[index]) / base)]);
  return {
    ...fields,
    ...Object.fromEntries(scaled),
    ...(fields.volume && { volume: fields.volume.map((shares, index) => (shares * base) / factor[index]), raw_volume: fields.volume }),
  };
}

/** Share of the price that a single day can lose or gain in ordinary trading, even without a limit. */
const SPLIT_SIZE = 1 / 3;

/** A day on which the price jumps while turnover does not: most likely a split or a bonus issue. */
export function likelySplit({ close, amount }: Fields): number {
  return close.findIndex((price, index) => {
    if (index === 0) return false;
    const change = Math.abs(price / close[index - 1] - 1);
    const turnover = amount ? amount[index] / amount[index - 1] : 1;
    return change > SPLIT_SIZE && turnover > SPLIT_SIZE && turnover < 1 / SPLIT_SIZE;
  });
}

type Merge = (values: Series, from: number, to: number) => number;

const last: Merge = (values, _from, to) => values[to - 1];
const total: Merge = (values, from, to) => values.subarray(from, to).reduce((sum, value) => sum + value, 0);
const MERGE: Readonly<Record<string, Merge>> = {
  open: (values, from) => values[from],
  index_open: (values, from) => values[from],
  high: (values, from, to) => values.subarray(from, to).reduce((a, b) => Math.max(a, b)),
  low: (values, from, to) => values.subarray(from, to).reduce((a, b) => Math.min(a, b)),
};

/** Weekly and monthly bars from adjusted daily ones, dated by their last trading day. */
export function resample(bars: Bars, timeframe: Timeframe): Bars {
  if (timeframe !== 'weekly' && timeframe !== 'monthly') return bars;
  const { times, fields } = bars;
  const starts = times.flatMap((time, index) => (
    index === 0 || periodOf(time, timeframe) !== periodOf(times[index - 1], timeframe) ? [index] : []
  ));
  const merged = Object.entries(fields).filter(([name]) => name !== 'vwap').map(([name, values]) => {
    const merge = MERGE[name] ?? (FLOWS.has(name) ? total : last);
    return [name, Float64Array.from(starts, (from, index) => merge(values, from, starts[index + 1] ?? times.length))];
  });
  const newest = times[times.length - 1];
  return {
    ...bars,
    adjustmentInputs: undefined,
    times: starts.map((_, index) => times[(starts[index + 1] ?? times.length) - 1]),
    fields: periodVwap(Object.fromEntries(merged), fields, starts),
    live: bars.live || newest < lastWeekday(periodEnd(periodOf(newest, timeframe), timeframe)),
  };
}

/** The average price of a period weighs each adjusted daily average by its volume. */
function periodVwap(merged: Fields, daily: Fields, starts: readonly number[]): Fields {
  const { vwap, volume } = daily;
  if (!vwap || !volume) return merged;
  return {
    ...merged,
    vwap: Float64Array.from(starts, (from, index) => {
      let [value, weight] = [0, 0];
      for (let day = from; day < (starts[index + 1] ?? volume.length); day += 1) {
        if (!(volume[day] > 0)) continue;
        value += vwap[day] * volume[day];
        weight += volume[day];
      }
      return weight > 0 ? value / weight : NaN;
    }),
  };
}

function lastWeekday(date: string): string {
  const day = new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T00:00:00Z`);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10).replaceAll('-', '');
}

/** Position of the first bar from `start` on. */
export function firstBarFrom(times: readonly string[], start: string): number {
  const index = times.findIndex(time => time >= start);
  return index < 0 ? times.length : index;
}

/** Puts another series on these dates; a date it does not have stays empty. */
export function alignTo(times: readonly string[], other: { readonly times: readonly string[]; readonly values: Series }): Series {
  const known = new Map(other.times.map((time, index) => [time, other.values[index]]));
  return Float64Array.from(times, time => known.get(time) ?? NaN);
}

/** Drops the bars after `end`. */
export function until(bars: Bars, end: string): Bars {
  const count = bars.times.findLastIndex(time => time <= end) + 1;
  if (count === bars.times.length) return bars;
  return {
    ...bars,
    live: false,
    ...(bars.adjustmentInputs && { adjustmentInputs: {
      factor: bars.adjustmentInputs.factor?.subarray(0, count),
      exRights: bars.adjustmentInputs.exRights?.subarray(0, count),
    } }),
    times: bars.times.slice(0, count),
    fields: Object.fromEntries(Object.entries(bars.fields).map(([name, values]) => [name, values.subarray(0, count)])),
  };
}
