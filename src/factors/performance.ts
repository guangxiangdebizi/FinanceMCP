/**
 * Does a factor sort securities by what they earn next? A factor known at the close of day t is traded at
 * the open of t+1, because the close it is computed from can no longer be bought.
 */
import { percentileRanks } from './operators.js';
import type { Series } from './kernels.js';
import { canTrade, eligibleAt, type Membership } from './evaluate.js';

export const EXECUTIONS = ['next_open', 'next_close', 'same_close'] as const;
export type Execution = typeof EXECUTIONS[number];

/** One row of dates per security, on the market's calendar. NaN where it did not trade. */
export interface Market {
  /** Adjusted, so that a return across an ex-dividend day is the investor's return. */
  readonly open: readonly Series[];
  readonly close: readonly Series[];
  /** 1 where the opening price was the upper limit, so nobody could buy. */
  readonly shut?: readonly Series[];
  /** Removal affects new signals only. Trading status is independent and applies to fills. */
  readonly membership?: Membership;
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
export const COHORT_METHOD = 'signal-equal-weight-v2';

export interface Outcomes {
  /** Counts are security-date pairs. Pending means that the planned exit falls after the sample. */
  signals: number;
  pending: number;
  blocked: number;
  /** Only populated in status-aware mode. Missing evidence is not a confirmed halt. */
  unknownEntry?: number;
  missingEntry: number;
  entered: number;
  unresolved: number;
  exited: number;
  delayed: number;
  /** Delayed observations by actual number of sessions from entry to exit. */
  delayedByHolding: Record<number, number>;
}

export interface HorizonResult {
  readonly horizon: number;
  readonly dates: number;
  readonly ic: number;
  /** Mean over standard deviation of dates that do not overlap. */
  readonly icir: number;
  /** Newey-West, because returns over several days overlap. */
  readonly t: number;
  readonly positive: number;
  /** Mean over fully observed dates of each frozen quantile, lowest factor values first. */
  readonly quantiles: readonly number[];
  readonly quantileDates: readonly number[];
  /** Differences computed on the same complete dates, never by subtracting unrelated means. */
  readonly spread: number;
  readonly excess: number;
  readonly comparisonDates: number;
  readonly universe: number;
  readonly outcomes: Readonly<Outcomes>;
}

export interface Performance {
  readonly names: number;
  readonly coverage: number;
  readonly horizons: readonly HorizonResult[];
  readonly groupedDates: number;
  readonly turnoverDates: number;
  /** Mean half L1 distance of consecutive top-quantile target weights. */
  readonly turnover: number;
  /** Entries blocked by a known non-trading session or the opening price limit. */
  readonly blocked: number;
  /** Return per distinct value, when the factor has too few of them for quantiles. */
  readonly levels?: readonly { readonly value: number; readonly count: number; readonly mean: number }[];
}

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function spearman(x: readonly number[], y: readonly number[]): number {
  const [a, b] = [percentileRanks(Float64Array.from(x)), percentileRanks(Float64Array.from(y))];
  // Average ranks preserve the exact rank sum. Rounded accumulation can give constant ranks spurious variance.
  const [ma, mb] = [(a.length + 1) / 2 / a.length, (b.length + 1) / 2 / b.length];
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

interface Target {
  /** Security indices, not offsets into the paired-return sample. */
  readonly members: readonly number[];
  readonly weight: number;
}

interface SignalDay {
  readonly date: number;
  readonly possible: number;
  readonly members: readonly number[];
  readonly groups: readonly Target[];
  readonly turnover?: number;
}

function targets(members: readonly number[], values: number[], fixedCount: number): Target[] {
  const count = fixedCount || Math.min(MAX_QUANTILES, Math.floor(members.length / MIN_PER_QUANTILE));
  if (count < 2 || members.length < count * MIN_PER_QUANTILE || new Set(values).size < 2 * count) return [];
  const groups = Array.from({ length: count }, () => [] as number[]);
  const ranks = percentileRanks(Float64Array.from(values));
  ranks.forEach((rank, slot) => groups[Math.min(count, Math.ceil(rank * count)) - 1].push(members[slot]));
  // Average ranks keep ties together. Do not manufacture a group by breaking ties on instrument order.
  if (groups.some(group => !group.length)) return [];
  return groups.map(group => ({ members: group, weight: 1 / group.length }));
}

/** No entry flag, exit label or whole-sample statistic is available to this stage. */
export function* signalCohorts(factor: readonly Series[], close: readonly Series[], from: number, membership?: Membership): Generator<SignalDay> {
  let fixedCount = 0;
  let previous: Target | undefined;
  for (let date = from; date < (factor[0]?.length ?? 0); date += 1) {
    let possible = 0;
    const members: number[] = [];
    factor.forEach((series, which) => {
      const price = close[which][date];
      if (!Number.isFinite(price) || (membership?.trading && price === 0) || (membership && !eligibleAt(membership, which, date))) return;
      possible += 1;
      if (Number.isFinite(series[date])) members.push(which);
    });
    const groups = targets(members, members.map(which => factor[which][date]), fixedCount);
    if (groups.length) fixedCount = groups.length;
    const top = groups.at(-1);
    let turnover: number | undefined;
    if (previous && top) {
      const old = new Set(previous.members);
      const overlap = top.members.filter(which => old.has(which)).length;
      // Equal-weight half L1 distance: one minus the common mass.
      turnover = 1 - overlap / Math.max(top.members.length, previous.members.length);
    }
    previous = top;
    yield { date, possible, members, groups, turnover };
  }
}

function accumulator(horizon: number, securities: number) {
  const outcomes: Outcomes = {
    signals: 0, pending: 0, blocked: 0, missingEntry: 0, entered: 0, unresolved: 0, exited: 0, delayed: 0, delayedByHolding: {},
  };
  return {
    horizon, outcomes, nextExit: new Int32Array(securities),
    ics: [] as number[], universe: [] as number[], quantiles: [] as number[][],
    spreads: [] as number[], excess: [] as number[],
  };
}

type Accumulator = ReturnType<typeof accumulator>;
type Levels = Map<number, { sum: number; count: number }>;

function observe(
  stats: Accumulator, day: SignalDay, factor: readonly Series[], prices: readonly Series[],
  { membership, shut }: Market, execution: Execution, levels: Levels | undefined,
): void {
  const { horizon, outcomes, nextExit } = stats;
  const entry = day.date + (execution === 'same_close' ? 0 : 1);
  const due = entry + horizon;
  outcomes.signals += day.members.length;
  if (due >= prices[0].length) {
    outcomes.pending += day.members.length;
    return;
  }

  const x: number[] = [];
  const y: number[] = [];
  const returns = new Map<number, number>();
  for (const which of day.members) {
    const series = prices[which];
    if (!canTrade(membership, which, entry)) {
      if (membership?.trading?.[which]?.[entry] === 'unknown') outcomes.unknownEntry = (outcomes.unknownEntry ?? 0) + 1;
      else outcomes.blocked += 1;
      continue;
    }
    if (!Number.isFinite(series[entry]) || series[entry] === 0) {
      outcomes.missingEntry += 1;
      continue;
    }
    if (execution === 'next_open' && shut?.[which][entry] === 1) {
      outcomes.blocked += 1;
      continue;
    }
    outcomes.entered += 1;
    // Planned exits advance monotonically; scan each stretch of missing prices just once.
    let exit = Math.max(due, nextExit[which]);
    while (exit < series.length && (!canTrade(membership, which, exit) || !Number.isFinite(series[exit]) ||
      (membership?.trading && series[exit] === 0))) exit += 1;
    nextExit[which] = exit;
    const change = exit < series.length ? series[exit] / series[entry] - 1 : NaN;
    if (!Number.isFinite(change)) {
      outcomes.unresolved += 1;
      continue;
    }
    outcomes.exited += 1;
    if (exit > due) {
      outcomes.delayed += 1;
      const days = exit - entry;
      outcomes.delayedByHolding[days] = (outcomes.delayedByHolding[days] ?? 0) + 1;
    }
    const value = factor[which][day.date];
    x.push(value);
    y.push(change);
    returns.set(which, change);
    const level = levels?.get(value);
    if (level) {
      level.count += 1;
      level.sum += change;
    }
  }

  if (x.length >= MIN_NAMES) {
    const ic = spearman(x, y);
    if (Number.isFinite(ic)) stats.ics.push(ic);
    stats.universe.push(mean(y));
  }
  if (!day.groups.length) return;
  if (!stats.quantiles.length) stats.quantiles = day.groups.map(() => []);
  const groupReturns = day.groups.map(({ members, weight }, bucket) => {
    let total = 0;
    for (const which of members) {
      const change = returns.get(which);
      if (change === undefined) return NaN;
      total += change * weight;
    }
    stats.quantiles[bucket].push(total);
    return total;
  });
  if (returns.size === day.members.length) {
    const high = groupReturns.at(-1)!;
    stats.spreads.push(high - groupReturns[0]);
    stats.excess.push(high - mean(y));
  }
}

function summarize(stats: Accumulator, count: number): HorizonResult {
  const { horizon, outcomes, ics, quantiles } = stats;
  const spaced = ics.filter((_, index) => index % horizon === 0);
  const center = mean(spaced);
  const spread = Math.sqrt(spaced.reduce((sum, value) => sum + (value - center) ** 2, 0) / (spaced.length - 1));
  const groups = Array.from({ length: count }, (_, index) => quantiles[index] ?? []);
  return {
    horizon, outcomes,
    dates: ics.length,
    ic: mean(ics),
    icir: spread > 0 ? center / spread : NaN,
    t: ics.length > 2 ? neweyWest(ics, 2 * horizon) : NaN,
    positive: ics.filter(value => value > 0).length / ics.length,
    quantiles: groups.map(mean),
    quantileDates: groups.map(list => list.length),
    comparisonDates: stats.spreads.length,
    excess: mean(stats.excess),
    spread: mean(stats.spreads),
    universe: mean(stats.universe),
  };
}

export function measure(factor: readonly Series[], market: Market, { horizons, execution, from }: PerformanceOptions): Performance {
  const prices = execution === 'next_open' ? market.open : market.close;
  const stats = horizons.map(horizon => accumulator(horizon, factor.length));
  const sizes: number[] = [];
  const turnover: number[] = [];
  let levels: Levels | undefined = new Map();
  let [covered, possible, groupedDates, count] = [0, 0, 0, 0];
  for (const day of signalCohorts(factor, market.close, from, market.membership)) {
    possible += day.possible;
    covered += day.members.length;
    if (day.members.length) sizes.push(day.members.length);
    if (day.groups.length) {
      count = day.groups.length;
      groupedDates += 1;
      levels = undefined;
    }
    if (day.turnover !== undefined) turnover.push(day.turnover);
    if (levels) {
      for (const which of day.members) {
        const value = factor[which][day.date];
        if (!levels.has(value)) levels.set(value, { sum: 0, count: 0 });
        if (levels.size > 20) {
          levels = undefined;
          break;
        }
      }
    }
    stats.forEach((item, index) => observe(item, day, factor, prices, market, execution, index === 0 ? levels : undefined));
  }

  return {
    names: sizes.toSorted((a, b) => a - b)[Math.floor(sizes.length / 2)] ?? 0,
    coverage: possible > 0 ? covered / possible : 0,
    horizons: stats.map(item => summarize(item, count)),
    groupedDates, turnoverDates: turnover.length, turnover: mean(turnover),
    blocked: stats[0]?.outcomes.blocked ?? 0,
    levels: levels?.size ? [...levels].sort(([a], [b]) => a - b)
      .map(([value, item]) => ({ value, count: item.count, mean: item.sum / item.count })) : undefined,
  };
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
