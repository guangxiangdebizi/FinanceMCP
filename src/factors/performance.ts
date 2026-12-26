/**
 * Does a factor sort securities by what they earn next? A factor known at the close of day t is traded at
 * the open of t+1, because the close it is computed from can no longer be bought.
 */
import { percentileRanks } from './operators.js';
import { empty, type Series } from './kernels.js';

export const EXECUTIONS = ['next_open', 'next_close', 'same_close'] as const;
export type Execution = typeof EXECUTIONS[number];

/** One row of dates per security, on the market's calendar. NaN where it did not trade. */
export interface Market {
  /** Adjusted, so that a return across an ex-dividend day is the investor's return. */
  readonly open: readonly Series[];
  readonly close: readonly Series[];
  /** 1 where the opening price was the upper limit, so nobody could buy. */
  readonly shut?: readonly Series[];
}

export interface PerformanceOptions {
  readonly horizons: readonly number[];
  readonly execution: Execution;
  /** First date that is evaluated. */
  readonly from: number;
}

/** Below this a daily rank correlation is mostly noise: its standard error is 1 / sqrt(n - 1). */
export const MIN_NAMES = 10;
const MIN_PER_QUANTILE = 20;
const MAX_QUANTILES = 5;

export interface HorizonResult {
  readonly horizon: number;
  readonly dates: number;
  readonly ic: number;
  /** Mean over standard deviation of dates that do not overlap. */
  readonly icir: number;
  /** Newey-West, because returns over several days overlap. */
  readonly t: number;
  readonly positive: number;
  /** Mean return per quantile, lowest factor values first. */
  readonly quantiles: readonly number[];
  readonly universe: number;
}

export interface Performance {
  readonly names: number;
  readonly coverage: number;
  readonly horizons: readonly HorizonResult[];
  /** Share of the top quantile that is new after one day. */
  readonly turnover: number;
  /** Buying orders dropped because the price opened at its limit. */
  readonly blocked: number;
  /** Return per distinct value, when the factor has too few of them for quantiles. */
  readonly levels?: readonly { readonly value: number; readonly count: number; readonly mean: number }[];
}

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function spearman(x: readonly number[], y: readonly number[]): number {
  const [a, b] = [percentileRanks(Float64Array.from(x)), percentileRanks(Float64Array.from(y))];
  const [ma, mb] = [mean([...a]), mean([...b])];
  let [xy, xx, yy] = [0, 0, 0];
  for (let i = 0; i < a.length; i += 1) {
    xy += (a[i] - ma) * (b[i] - mb);
    xx += (a[i] - ma) ** 2;
    yy += (b[i] - mb) ** 2;
  }
  return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : NaN;
}

/** t statistic of a mean with Bartlett weights over `lag` lags (Newey and West 1987). */
export function neweyWest(values: readonly number[], lag: number): number {
  const n = values.length;
  const average = mean(values);
  const deviations = values.map(value => value - average);
  const covariance = (shift: number) => deviations.slice(shift).reduce((sum, value, index) => sum + value * deviations[index], 0) / n;
  let variance = covariance(0);
  for (let shift = 1; shift <= Math.min(lag, n - 1); shift += 1) variance += 2 * (1 - shift / (lag + 1)) * covariance(shift);
  return variance > 0 ? average / Math.sqrt(variance / n) : NaN;
}

/** Return from entry to exit. A security that is halted on the exit day is sold on the next day it trades. */
function forwardReturns(prices: readonly Series[], shut: Market['shut'], execution: Execution, horizon: number): { returns: Series[]; blocked: number } {
  const delay = execution === 'same_close' ? 0 : 1;
  let blocked = 0;
  const returns = prices.map((price, which) => {
    const result = empty(price.length);
    for (let date = 0; date + delay + horizon < price.length; date += 1) {
      const entry = price[date + delay];
      if (!Number.isFinite(entry)) continue;
      if (execution === 'next_open' && shut?.[which][date + delay] === 1) {
        if (Number.isFinite(price[date])) blocked += 1;
        continue;
      }
      let exit = date + delay + horizon;
      while (exit < price.length && !Number.isFinite(price[exit])) exit += 1;
      if (exit < price.length) result[date] = price[exit] / entry - 1;
    }
    return result;
  });
  return { returns, blocked };
}

function quantileOf(ranks: Float64Array, count: number): number[] {
  return Array.from(ranks, rank => Math.min(count - 1, Math.ceil(rank * count) - 1));
}

export function measure(factor: readonly Series[], market: Market, { horizons, execution, from }: PerformanceOptions): Performance {
  const prices = execution === 'next_open' ? market.open : market.close;
  const dates = factor[0]?.length ?? 0;
  const traded = (date: number) => factor.map((_, which) => which).filter(which => Number.isFinite(market.close[which][date]));
  const sizes: number[] = [];
  let [covered, possible, blocked] = [0, 0, 0];
  for (let date = from; date < dates; date += 1) {
    const names = traded(date);
    const known = names.filter(which => Number.isFinite(factor[which][date])).length;
    possible += names.length;
    covered += known;
    if (known > 0) sizes.push(known);
  }
  const names = sizes.toSorted((a, b) => a - b)[Math.floor(sizes.length / 2)] ?? 0;
  const values = new Set(factor.flatMap(series => Array.from(series.subarray(from)).filter(Number.isFinite)));
  const count = Math.min(MAX_QUANTILES, Math.floor(names / MIN_PER_QUANTILE));
  const usesQuantiles = count >= 2 && values.size >= 2 * count;

  const results = horizons.map((horizon, order): HorizonResult => {
    const forward = forwardReturns(prices, market.shut, execution, horizon);
    if (order === 0) blocked = forward.blocked;
    const ics: number[] = [];
    const sums = Array.from({ length: usesQuantiles ? count : 0 }, () => [] as number[]);
    const universe: number[] = [];
    for (let date = from; date < dates; date += 1) {
      const members = factor.map((_, which) => which)
        .filter(which => Number.isFinite(factor[which][date]) && Number.isFinite(forward.returns[which][date]));
      if (members.length < MIN_NAMES) continue;
      const x = members.map(which => factor[which][date]);
      const y = members.map(which => forward.returns[which][date]);
      const ic = spearman(x, y);
      if (Number.isFinite(ic)) ics.push(ic);
      universe.push(mean(y));
      if (!usesQuantiles) continue;
      const buckets = quantileOf(percentileRanks(Float64Array.from(x)), count);
      sums.forEach((list, bucket) => {
        const inside = y.filter((_, index) => buckets[index] === bucket);
        if (inside.length > 0) list.push(mean(inside));
      });
    }
    const spaced = ics.filter((_, index) => index % horizon === 0);
    const center = mean(spaced);
    const spread = Math.sqrt(spaced.reduce((sum, value) => sum + (value - center) ** 2, 0) / (spaced.length - 1));
    return {
      horizon,
      dates: ics.length,
      ic: ics.length > 0 ? mean(ics) : NaN,
      icir: spread > 0 ? center / spread : NaN,
      t: ics.length > 2 ? neweyWest(ics, 2 * horizon) : NaN,
      positive: ics.filter(value => value > 0).length / ics.length,
      quantiles: sums.map(list => (list.length > 0 ? mean(list) : NaN)),
      universe: universe.length > 0 ? mean(universe) : NaN,
    };
  });

  return {
    names,
    coverage: possible > 0 ? covered / possible : 0,
    horizons: results,
    turnover: usesQuantiles ? turnoverOf(factor, from, count) : NaN,
    blocked,
    levels: usesQuantiles || values.size > 20 ? undefined : levelsOf(factor, forwardReturns(prices, market.shut, execution, horizons[0]).returns, from, [...values].sort((a, b) => a - b)),
  };
}

function turnoverOf(factor: readonly Series[], from: number, count: number): number {
  const shares: number[] = [];
  let previous: ReadonlySet<number> | undefined;
  for (let date = from; date < factor[0].length; date += 1) {
    const members = factor.map((_, which) => which).filter(which => Number.isFinite(factor[which][date]));
    if (members.length < count * 2) continue;
    const buckets = quantileOf(percentileRanks(Float64Array.from(members, which => factor[which][date])), count);
    const top = new Set(members.filter((_, index) => buckets[index] === count - 1));
    if (top.size === 0) continue;
    if (previous) shares.push([...top].filter(which => !previous!.has(which)).length / top.size);
    previous = top;
  }
  return shares.length > 0 ? mean(shares) : NaN;
}

function levelsOf(factor: readonly Series[], returns: readonly Series[], from: number, values: readonly number[]) {
  return values.map(value => {
    const found = factor.flatMap((series, which) => Array.from(series, (item, date) => (date >= from && item === value ? returns[which][date] : NaN)).filter(Number.isFinite));
    return { value, count: found.length, mean: found.length > 0 ? mean(found) : NaN };
  });
}

/** Average rank correlation of two factors across securities: what a "new" factor may really be. */
export function similarity(a: readonly Series[], b: readonly Series[], from: number): number {
  const daily: number[] = [];
  for (let date = from; date < a[0].length; date += 1) {
    const members = a.map((_, which) => which).filter(which => Number.isFinite(a[which][date]) && Number.isFinite(b[which][date]));
    if (members.length < MIN_NAMES) continue;
    const value = spearman(members.map(which => a[which][date]), members.map(which => b[which][date]));
    if (Number.isFinite(value)) daily.push(value);
  }
  return daily.length > 0 ? mean(daily) : NaN;
}
