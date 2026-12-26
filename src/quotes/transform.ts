/** Turns stored daily bars into what was asked for: adjusted prices, weeks, months, a shorter range. */
import type { Series } from '../factors/kernels.js';
import { periodEnd, periodOf } from './sessions.js';
import type { Adjustment, Bars, Timeframe } from './types.js';

const PRICES = ['open', 'high', 'low', 'close', 'vwap'] as const;
const FLOWS = new Set(['volume', 'amount', 'turnover']);

export type Fields = Readonly<Record<string, Series>>;

/** Turnover divided by volume. Without turnover there is no average price, and none is made up. */
export function withVwap(fields: Fields): Fields {
  const { volume, amount } = fields;
  if (!volume || !amount || fields.vwap) return fields;
  return { ...fields, vwap: amount.map((value, index) => (volume[index] > 0 ? value / volume[index] : NaN)) };
}

/**
 * Scales prices by the cumulative adjustment factor. Volume and turnover stay as traded, as charting
 * software does. Returns undefined when a day has no factor: mixing both kinds of prices would
 * create a price jump that never happened.
 */
export function adjustPrices(fields: Fields, factor: Series | undefined, adjust: Adjustment): Fields | undefined {
  if (adjust === 'none') return fields;
  if (!factor || factor.length === 0 || !factor.every(value => value > 0)) return undefined;
  const base = adjust === 'qfq' ? factor[factor.length - 1] : 1;
  const scaled = PRICES.filter(name => fields[name]).map(name => [name, fields[name].map((price, index) => (price * factor[index]) / base)]);
  return { ...fields, ...Object.fromEntries(scaled) };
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

/** Positions of the bars from `start` on. The end needs no cut: a source never returns later bars. */
export function firstBarFrom(times: readonly string[], start: string): number {
  const index = times.findIndex(time => time >= start);
  return index < 0 ? times.length : index;
}

/** Puts another series on these dates; a date it does not have stays empty. */
export function alignTo(times: readonly string[], other: { readonly times: readonly string[]; readonly values: Series }): Series {
  const known = new Map(other.times.map((time, index) => [time, other.values[index]]));
  return Float64Array.from(times, time => known.get(time) ?? NaN);
}
