/**
 * Numeric building blocks for factors. Series are oldest first. NaN means "no value":
 * a window that contains one gives NaN, and a recursive average skips it and keeps its state.
 */

export type Series = Float64Array;

/** Share of the starting value that may remain in a recursive average once the warm-up is over, so that no printed digit depends on it. */
const RESIDUAL = 1e-6;

export const emaAlpha = (period: number) => 2 / (period + 1);

/** Bars until the choice of the starting value no longer matters. */
export function barsToConverge(alpha: number): number {
  return alpha >= 1 ? 1 : Math.ceil(Math.log(RESIDUAL) / Math.log(1 - alpha));
}

export function empty(length: number): Series {
  return new Float64Array(length).fill(NaN);
}

/** Calls `fn(from, to)` for every full window whose inputs are all finite. */
export function rolling(inputs: readonly Series[], period: number, fn: (from: number, to: number) => number): Series {
  const length = inputs[0].length;
  const result = empty(length);
  let run = 0;
  for (let index = 0; index < length; index += 1) {
    run = inputs.every(input => Number.isFinite(input[index])) ? run + 1 : 0;
    if (run >= period) result[index] = fn(index - period + 1, index + 1);
  }
  return result;
}

export function sum(x: Series, n: number): Series {
  return rolling([x], n, (from, to) => {
    let total = 0;
    for (let i = from; i < to; i += 1) total += x[i];
    return total;
  });
}

export function mean(x: Series, n: number): Series {
  return sum(x, n).map(total => total / n);
}

/** Second to fourth central moments, computed from the window mean to stay exact on large price levels. */
function moments(x: Series, from: number, to: number): { m2: number; m3: number; m4: number } {
  const n = to - from;
  let average = 0;
  for (let i = from; i < to; i += 1) average += x[i];
  average /= n;
  let [m2, m3, m4] = [0, 0, 0];
  for (let i = from; i < to; i += 1) {
    const d = x[i] - average;
    m2 += d * d;
    m3 += d * d * d;
    m4 += d * d * d * d;
  }
  return { m2: m2 / n, m3: m3 / n, m4: m4 / n };
}

/** Equal prices can leave a spread of 1e-17 behind; relative to the level that is zero. */
function isFlat(variance: number, x: Series, from: number): boolean {
  return variance <= (Math.abs(x[from]) * 1e-13) ** 2;
}

/** `ddof` 0 divides by n (population), 1 by n - 1 (sample). */
export function variance(x: Series, n: number, ddof: 0 | 1): Series {
  if (n <= ddof) return empty(x.length);
  return rolling([x], n, (from, to) => {
    const { m2 } = moments(x, from, to);
    return isFlat(m2, x, from) ? 0 : (m2 * n) / (n - ddof);
  });
}

export function deviation(x: Series, n: number, ddof: 0 | 1): Series {
  return variance(x, n, ddof).map(Math.sqrt);
}

/** Sample skewness (adjusted Fisher-Pearson), as in pandas and Excel. */
export function skewness(x: Series, n: number): Series {
  if (n < 3) return empty(x.length);
  return rolling([x], n, (from, to) => {
    const { m2, m3 } = moments(x, from, to);
    return isFlat(m2, x, from) ? NaN : (Math.sqrt(n * (n - 1)) / (n - 2)) * (m3 / m2 ** 1.5);
  });
}

/** Sample excess kurtosis, as in pandas and Excel. */
export function kurtosis(x: Series, n: number): Series {
  if (n < 4) return empty(x.length);
  return rolling([x], n, (from, to) => {
    const { m2, m4 } = moments(x, from, to);
    if (isFlat(m2, x, from)) return NaN;
    return ((n - 1) / ((n - 2) * (n - 3))) * ((n + 1) * (m4 / m2 ** 2) - 3 * (n - 1));
  });
}

/** Mean absolute deviation from the window mean. */
export function meanDeviation(x: Series, n: number): Series {
  return rolling([x], n, (from, to) => {
    let average = 0;
    for (let i = from; i < to; i += 1) average += x[i];
    average /= n;
    let total = 0;
    for (let i = from; i < to; i += 1) total += Math.abs(x[i] - average);
    return total / n;
  });
}

/** Linear interpolation between order statistics, as in pandas and Excel. */
export function quantile(x: Series, n: number, q: number): Series {
  return rolling([x], n, (from, to) => {
    const sorted = x.slice(from, to).sort();
    const position = (n - 1) * q;
    const lower = Math.floor(position);
    const upper = Math.min(lower + 1, n - 1);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  });
}

/** Position of the extreme inside the window, 0 for the oldest bar. `latest` decides ties. */
function extremeAt(x: Series, from: number, to: number, sign: 1 | -1, latest: boolean): number {
  let best = from;
  for (let i = from + 1; i < to; i += 1) {
    const difference = sign * (x[i] - x[best]);
    if (difference > 0 || (latest && difference === 0)) best = i;
  }
  return best - from;
}

export function extreme(x: Series, n: number, sign: 1 | -1): Series {
  return rolling([x], n, (from, to) => x[from + extremeAt(x, from, to, sign, false)]);
}

/** Bars since the extreme; the most recent one wins a tie, as in charting software. */
export function barsSinceExtreme(x: Series, n: number, sign: 1 | -1): Series {
  return rolling([x], n, (from, to) => n - 1 - extremeAt(x, from, to, sign, true));
}

/** 1 for the oldest day of the window, n for today; the earliest day wins a tie, as in numpy. */
export function extremePosition(x: Series, n: number, sign: 1 | -1): Series {
  return rolling([x], n, (from, to) => extremeAt(x, from, to, sign, false) + 1);
}

/** Equal up to rounding. Averages of ranks tie often, and binary noise must not decide who comes first. */
export function ties(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
}

/** Percentile rank of the newest value inside its window, in (0, 1]; ties share the average rank. */
export function windowRank(x: Series, n: number): Series {
  return rolling([x], n, (from, to) => {
    const value = x[to - 1];
    let [below, equal] = [0, 0];
    for (let i = from; i < to; i += 1) {
      if (ties(x[i], value)) equal += 1;
      else if (x[i] < value) below += 1;
    }
    return (below + (equal + 1) / 2) / n;
  });
}

export function product(x: Series, n: number): Series {
  return rolling([x], n, (from, to) => {
    let total = 1;
    for (let i = from; i < to; i += 1) total *= x[i];
    return total;
  });
}

interface JointMoments { readonly xx: number; readonly yy: number; readonly xy: number; readonly meanX: number; readonly meanY: number }

/** Sums of squared deviations. Flat inputs come back as exactly zero. */
function joint(x: Series, y: Series, from: number, to: number): JointMoments {
  const n = to - from;
  let [meanX, meanY] = [0, 0];
  for (let i = from; i < to; i += 1) {
    meanX += x[i];
    meanY += y[i];
  }
  meanX /= n;
  meanY /= n;
  let [xx, yy, xy] = [0, 0, 0];
  for (let i = from; i < to; i += 1) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  return { xx: isFlat(xx / n, x, from) ? 0 : xx, yy: isFlat(yy / n, y, from) ? 0 : yy, xy, meanX, meanY };
}

/**
 * Pearson correlation. When one side does not move there is nothing to go along with, which counts as
 * 0: ranks often stay equal for the few days that formulaic alphas look at, and NaN would leave some of
 * them without a single value.
 */
export function correlation(x: Series, y: Series, n: number): Series {
  return rolling([x, y], n, (from, to) => {
    const { xx, yy, xy } = joint(x, y, from, to);
    return xx === 0 || yy === 0 ? 0 : Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)));
  });
}

/** Rescaled range (R/S) of Hurst: how far the running sum of deviations from the window mean spreads, in standard deviations. */
export function rescaledRange(x: Series, n: number): Series {
  const spread = deviation(x, n, 1);
  const average = mean(x, n);
  return rolling([x], n, (from, to) => {
    let [running, high, low] = [0, -Infinity, Infinity];
    for (let i = from; i < to; i += 1) {
      running += x[i] - average[to - 1];
      high = Math.max(high, running);
      low = Math.min(low, running);
    }
    return spread[to - 1] > 0 ? (high - low) / spread[to - 1] : NaN;
  });
}

/** Sample covariance. */
export function covariance(x: Series, y: Series, n: number): Series {
  if (n < 2) return empty(x.length);
  return rolling([x, y], n, (from, to) => joint(x, y, from, to).xy / (n - 1));
}

/** Least squares of y on x inside the window. */
export function regression(y: Series, x: Series, n: number, pick: 'beta' | 'residual'): Series {
  return rolling([x, y], n, (from, to) => {
    const { xx, xy, meanX, meanY } = joint(x, y, from, to);
    if (xx === 0) return NaN;
    const beta = xy / xx;
    return pick === 'beta' ? beta : y[to - 1] - (meanY + beta * (x[to - 1] - meanX));
  });
}

export type TrendPart = 'slope' | 'intercept' | 'end' | 'next' | 'rsquare' | 'residual';

/** Least-squares line through the window, with time counted 0..n-1. */
export function trend(x: Series, n: number, part: TrendPart): Series {
  if (n < 2) return empty(x.length);
  const middle = (n - 1) / 2;
  const spread = (n * (n * n - 1)) / 12;
  return rolling([x], n, (from, to) => {
    let average = 0;
    for (let i = from; i < to; i += 1) average += x[i];
    average /= n;
    let [cross, total] = [0, 0];
    for (let i = from; i < to; i += 1) {
      cross += (i - from - middle) * (x[i] - average);
      total += (x[i] - average) ** 2;
    }
    const slope = cross / spread;
    const intercept = average - slope * middle;
    switch (part) {
      case 'slope': return slope;
      case 'intercept': return intercept;
      case 'end': return intercept + slope * (n - 1);
      case 'next': return intercept + slope * n;
      case 'residual': return x[to - 1] - (intercept + slope * (n - 1));
      case 'rsquare': return isFlat(total / n, x, from) ? NaN : (cross * cross) / (spread * total);
    }
  });
}

/** Weighted mean; `weight(0)` belongs to the newest bar. */
export function weighted(x: Series, n: number, weight: (age: number) => number): Series {
  const weights = Float64Array.from({ length: n }, (_, age) => weight(age));
  const total = weights.reduce((acc, item) => acc + item, 0);
  return rolling([x], n, (from, to) => {
    let result = 0;
    for (let i = from; i < to; i += 1) result += x[i] * weights[to - 1 - i];
    return result / total;
  });
}

/** y = alpha * x + (1 - alpha) * y', starting from `seed` or from the first value. */
export function recursive(x: Series, alpha: number | Series, seed?: number): Series {
  let state = seed;
  return x.map((value, index) => {
    const share = typeof alpha === 'number' ? alpha : alpha[index];
    if (!Number.isFinite(value) || !Number.isFinite(share)) return NaN;
    state = state === undefined ? value : share * value + (1 - share) * state;
    return state;
  });
}

/** Wilder's average: starts from the simple mean of the first `n` values, then alpha = 1/n. */
export function wilder(x: Series, n: number): Series {
  let [seen, total, state] = [0, 0, NaN];
  return x.map(value => {
    if (!Number.isFinite(value)) return NaN;
    seen += 1;
    if (seen <= n) {
      total += value;
      state = seen === n ? total / n : NaN;
    } else state += (value - state) / n;
    return state;
  });
}

/** Moves the series `n` bars later. */
export function delay(x: Series, n: number): Series {
  const result = empty(x.length);
  if (n < x.length) result.set(x.subarray(0, x.length - n), n);
  return result;
}

/** Running total from the first bar; gaps show NaN and add nothing. */
export function accumulate(x: Series, start: number, step: (state: number, value: number) => number): Series {
  let state = start;
  return x.map(value => {
    if (!Number.isFinite(value)) return NaN;
    state = step(state, value);
    return state;
  });
}

/** Bars since the condition last held; NaN until it has held once. */
export function barsSince(condition: Series): Series {
  let last = -1;
  return condition.map((value, index) => {
    if (value !== 0 && !Number.isNaN(value)) last = index;
    return last < 0 ? NaN : index - last;
  });
}

/** Length of the current unbroken run of the condition. */
export function streak(condition: Series): Series {
  let run = 0;
  return condition.map(value => {
    if (Number.isNaN(value)) return NaN;
    run = value !== 0 ? run + 1 : 0;
    return run;
  });
}

/** Keeps a signal and silences the following `n` bars. */
export function filter(condition: Series, n: number): Series {
  let silentUntil = -1;
  return condition.map((value, index) => {
    if (Number.isNaN(value)) return NaN;
    if (value === 0 || index <= silentUntil) return 0;
    silentUntil = index + n;
    return 1;
  });
}

/** The value of `x` on the last bar where the condition held. */
export function valueWhen(condition: Series, x: Series): Series {
  let state = NaN;
  return condition.map((value, index) => {
    if (value !== 0 && !Number.isNaN(value)) state = x[index];
    return state;
  });
}
