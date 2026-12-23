/** Building blocks of the technical indicators. Input is oldest first; NaN marks "no value yet". */

/** Share of the starting value that may remain in a recursive average once the warm-up is over. */
const RESIDUAL = 0.001;

/**
 * y[i] = alpha * x[i] + (1 - alpha) * y[i-1]. Gaps in the input produce NaN and
 * leave the state untouched, so one missing price cannot spoil every later value.
 */
export function recursiveAverage(values: readonly number[], alpha: number, seed?: number): number[] {
  let state = seed;
  return values.map(value => {
    if (!Number.isFinite(value)) return NaN;
    state = state === undefined ? value : alpha * value + (1 - alpha) * state;
    return state;
  });
}

/** Bars until the choice of the starting value no longer matters. */
export function barsToConverge(alpha: number): number {
  return alpha >= 1 ? 1 : Math.ceil(Math.log(RESIDUAL) / Math.log(1 - alpha));
}

export const emaAlpha = (period: number) => 2 / (period + 1);

/** Applies `fn` to each full window; incomplete windows and windows with a gap give NaN. */
export function rolling(length: number, period: number, fn: (from: number, to: number) => number): number[] {
  return Array.from({ length }, (_, index) => (index < period - 1 ? NaN : fn(index - period + 1, index + 1)));
}
