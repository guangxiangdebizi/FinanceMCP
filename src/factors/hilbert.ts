/** Ehlers' dominant-cycle family (Rocket Science for Traders, 2001), in the arrangement TA-Lib uses. */
import type { NativeFactor } from './definition.js';
import { empty, type Series } from './kernels.js';

const DEGREES = 180 / Math.PI;
/** Bars after which the starting state no longer shows in the outputs. */
const HISTORY = 250;

interface Cycle {
  readonly index: number;
  readonly price: number;
  readonly smooth: number;
  readonly inPhase: number;
  readonly quadrature: number;
  /** Smoothed cycle length in bars. */
  readonly period: number;
}

/** Runs the homodyne discriminator and reports its state on every bar. */
function cycles(price: Series, visit: (cycle: Cycle, smooth: readonly number[], prices: readonly number[]) => void): void {
  const prices: number[] = [];
  const [smooth, detrender, q1, i1]: number[][] = [[], [], [], []];
  let [i2, q2, re, im, period, smoothPeriod] = [0, 0, 0, 0, 0, 0];
  const at = (x: readonly number[], back: number) => x[x.length - 1 - back] ?? 0;
  const transform = (x: readonly number[], gain: number) => (
    (0.0962 * at(x, 0) + 0.5769 * at(x, 2) - 0.5769 * at(x, 4) - 0.0962 * at(x, 6)) * gain
  );
  for (let index = 0; index < price.length; index += 1) {
    if (!Number.isFinite(price[index])) continue;
    prices.push(price[index]);
    if (prices.length < 4) continue;
    const gain = 0.075 * period + 0.54;
    smooth.push((4 * at(prices, 0) + 3 * at(prices, 1) + 2 * at(prices, 2) + at(prices, 3)) / 10);
    detrender.push(transform(smooth, gain));
    q1.push(transform(detrender, gain));
    i1.push(at(detrender, 3));
    const nextI2 = 0.2 * (at(i1, 0) - transform(q1, gain)) + 0.8 * i2;
    const nextQ2 = 0.2 * (at(q1, 0) + transform(i1, gain)) + 0.8 * q2;
    re = 0.2 * (nextI2 * i2 + nextQ2 * q2) + 0.8 * re;
    im = 0.2 * (nextI2 * q2 - nextQ2 * i2) + 0.8 * im;
    [i2, q2] = [nextI2, nextQ2];
    const before = period;
    if (im !== 0 && re !== 0) period = 360 / (Math.atan(im / re) * DEGREES);
    period = Math.max(0.67 * before, Math.min(1.5 * before, period));
    period = Math.max(6, Math.min(50, period));
    period = 0.2 * period + 0.8 * before;
    smoothPeriod = 0.33 * period + 0.67 * smoothPeriod;
    visit({ index, price: price[index], smooth: at(smooth, 0), inPhase: at(i1, 0), quadrature: at(q1, 0), period: smoothPeriod }, smooth, prices);
  }
}

/** Phase of the dominant cycle in degrees, from a one-cycle Fourier sum over the smoothed price. */
function phaseOf(smooth: readonly number[], period: number, previous: number): number {
  const bars = Math.floor(period + 0.5);
  let [real, imaginary] = [0, 0];
  for (let i = 0; i < bars; i += 1) {
    const value = smooth[smooth.length - 1 - i] ?? 0;
    real += Math.sin((2 * Math.PI * i) / bars) * value;
    imaginary += Math.cos((2 * Math.PI * i) / bars) * value;
  }
  let phase = Math.abs(imaginary) > 0 ? Math.atan(real / imaginary) * DEGREES : previous + 90 * Math.sign(real);
  phase += 90 + 360 / period;
  if (imaginary < 0) phase += 180;
  return phase > 315 ? phase - 360 : phase;
}

function native(names: readonly string[], build: (price: Series, output: Record<string, Series>) => void): NativeFactor {
  return {
    fields: ['close'],
    history: () => HISTORY,
    run: ({ close }) => {
      const output = Object.fromEntries(names.map(name => [name, empty(close.length)]));
      build(close, output);
      return output;
    },
  };
}

export const dominantPeriod = native(['value'], (price, { value }) => {
  cycles(price, cycle => { value[cycle.index] = cycle.period; });
});

export const phasor = native(['inphase', 'quadrature'], (price, { inphase, quadrature }) => {
  cycles(price, cycle => {
    inphase[cycle.index] = cycle.inPhase;
    quadrature[cycle.index] = cycle.quadrature;
  });
});

export const dominantPhase = native(['value'], (price, { value }) => {
  let phase = 0;
  cycles(price, (cycle, smooth) => { value[cycle.index] = phase = phaseOf(smooth, cycle.period, phase); });
});

export const sineWave = native(['sine', 'lead'], (price, { sine, lead }) => {
  let phase = 0;
  cycles(price, (cycle, smooth) => {
    phase = phaseOf(smooth, cycle.period, phase);
    sine[cycle.index] = Math.sin(phase / DEGREES);
    lead[cycle.index] = Math.sin((phase + 45) / DEGREES);
  });
});

/** Averages the price over one full cycle, which removes the cycle and leaves the trend. */
function trendTracker(): (prices: readonly number[], period: number) => number {
  const recent = [0, 0, 0];
  return (prices, period) => {
    const bars = Math.floor(period + 0.5);
    let total = 0;
    for (let i = 0; i < bars; i += 1) total += prices[prices.length - 1 - i] ?? 0;
    const average = bars > 0 ? total / bars : total;
    const line = (4 * average + 3 * recent[0] + 2 * recent[1] + recent[2]) / 10;
    recent.unshift(average);
    recent.pop();
    return line;
  };
}

export const trendline = native(['value'], (price, { value }) => {
  const track = trendTracker();
  cycles(price, (cycle, _smooth, prices) => { value[cycle.index] = track(prices, cycle.period); });
});

/** 1 while the price trends, 0 while it cycles. */
export const trendMode = native(['value'], (price, { value }) => {
  const track = trendTracker();
  let [phase, sine, lead, days] = [0, 0, 0, 0];
  cycles(price, (cycle, smooth, prices) => {
    const [beforePhase, beforeSine, beforeLead] = [phase, sine, lead];
    phase = phaseOf(smooth, cycle.period, phase);
    sine = Math.sin(phase / DEGREES);
    lead = Math.sin((phase + 45) / DEGREES);
    const line = track(prices, cycle.period);
    let trending = 1;
    if ((sine > lead && beforeSine <= beforeLead) || (sine < lead && beforeSine >= beforeLead)) {
      days = 0;
      trending = 0;
    }
    days += 1;
    if (days < 0.5 * cycle.period) trending = 0;
    const turn = phase - beforePhase;
    if (turn > (0.67 * 360) / cycle.period && turn < (1.5 * 360) / cycle.period) trending = 0;
    if (line !== 0 && Math.abs((cycle.smooth - line) / line) >= 0.015) trending = 1;
    value[cycle.index] = trending;
  });
});

/** MESA adaptive average: the faster the phase turns, the faster the average follows. */
export const mama: NativeFactor = {
  fields: ['close'],
  history: () => HISTORY,
  run: ({ close }, [fastLimit, slowLimit]) => {
    const [line, follow] = [empty(close.length), empty(close.length)];
    let [phase, state, slow] = [0, 0, 0];
    cycles(close, cycle => {
      const next = cycle.inPhase === 0 ? 0 : Math.atan(cycle.quadrature / cycle.inPhase) * DEGREES;
      const turn = Math.max(1, phase - next);
      phase = next;
      const alpha = turn > 1 ? Math.max(slowLimit, fastLimit / turn) : fastLimit;
      state = alpha * cycle.price + (1 - alpha) * state;
      slow = 0.5 * alpha * state + (1 - 0.5 * alpha) * slow;
      line[cycle.index] = state;
      follow[cycle.index] = slow;
    });
    return { mama: line, fama: follow };
  },
};
