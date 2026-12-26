/** Indicators whose next value depends on the path so far, which no formula over windows can express. */
import type { NativeFactor } from './definition.js';
import { barsToConverge, empty, rolling, type Series } from './kernels.js';

type Fields = Readonly<Record<string, Series>>;

/** Steps through the bars that have every input; other bars keep NaN and leave the state alone. */
function walk(inputs: readonly Series[], step: (index: number, previous: number) => void): void {
  let previous = -1;
  for (let index = 0; index < inputs[0].length; index += 1) {
    if (!inputs.every(input => Number.isFinite(input[index]))) continue;
    step(index, previous);
    previous = index;
  }
}

function blanks<K extends string>(length: number, ...names: K[]): Record<K, Series> {
  return Object.fromEntries(names.map(name => [name, empty(length)])) as Record<K, Series>;
}

const midpoints = (high: Series, low: Series) => high.map((value, index) => (value + low[index]) / 2);

/** Highest or lowest of the `n` bars ending at `index`; NaN while the window is incomplete. */
function reach(x: Series, index: number, n: number, sign: 1 | -1): number {
  if (index < n - 1) return NaN;
  let best = x[index];
  for (let i = index - n + 1; i < index; i += 1) if (sign * (x[i] - best) > 0) best = x[i];
  return best;
}

interface SarStep { readonly start: number; readonly step: number; readonly limit: number }

/** Wilder's parabolic stop. A long and a short leg may accelerate differently (SAREXT). */
function parabolic({ high, low }: Fields, long: SarStep, short: SarStep, gap = 0): { sar: Series; trend: Series } {
  const { sar, trend } = blanks(high.length, 'sar', 'trend');
  let [isLong, stop, extreme, factor] = [true, NaN, NaN, long.start];
  let before = -1;
  walk([high, low], (index, previous) => {
    if (previous < 0) return;
    if (Number.isNaN(stop)) {
      const [up, down] = [high[index] - high[previous], low[previous] - low[index]];
      isLong = !(down > 0 && down > up);
      [stop, extreme] = isLong ? [low[previous], high[index]] : [high[previous], low[index]];
      factor = (isLong ? long : short).start;
      before = index;
    }
    const inside = (value: number, limits: (a: number, b: number) => number, x: Series) => limits(limits(value, x[before]), x[index]);
    if (isLong ? low[index] <= stop : high[index] >= stop) {
      isLong = !isLong;
      const leg = isLong ? long : short;
      stop = isLong ? inside(extreme, Math.min, low) * (1 - gap) : inside(extreme, Math.max, high) * (1 + gap);
      sar[index] = stop;
      extreme = isLong ? high[index] : low[index];
      factor = leg.start;
    } else {
      const leg = isLong ? long : short;
      sar[index] = stop;
      if (isLong ? high[index] > extreme : low[index] < extreme) {
        extreme = isLong ? high[index] : low[index];
        factor = Math.min(leg.limit, factor + leg.step);
      }
    }
    trend[index] = isLong ? 1 : -1;
    stop += factor * (extreme - stop);
    stop = isLong ? inside(stop, Math.min, low) : inside(stop, Math.max, high);
    before = index;
  });
  return { sar, trend };
}

export const sar: NativeFactor = {
  fields: ['high', 'low'],
  history: () => 120,
  run: (fields, [acceleration, maximum]) => {
    const leg = { start: acceleration, step: acceleration, limit: maximum };
    return parabolic(fields, leg, leg);
  },
};

export const sarext: NativeFactor = {
  fields: ['high', 'low'],
  history: () => 120,
  run: (fields, [gap, startLong, stepLong, limitLong, startShort, stepShort, limitShort]) => parabolic(
    fields, { start: startLong, step: stepLong, limit: limitLong }, { start: startShort, step: stepShort, limit: limitShort }, gap,
  ),
};

/** Kaufman 1998: the smoothing follows how directly the price moved over `n` bars. */
export const kama: NativeFactor = {
  fields: ['close'],
  history: ([n, , slow]) => n + 4 * slow,
  run: ({ close }, [n, fast, slow]) => {
    const { value } = blanks(close.length, 'value');
    const [quickest, slowest] = [2 / (fast + 1), 2 / (slow + 1)];
    const seen: number[] = [];
    let state = NaN;
    walk([close], index => {
      seen.push(close[index]);
      if (seen.length <= n) {
        state = close[index];
        return;
      }
      const window = seen.slice(-n - 1);
      const path = window.slice(1).reduce((total, price, i) => total + Math.abs(price - window[i]), 0);
      const efficiency = path === 0 ? 1 : Math.abs(window[n] - window[0]) / path;
      state += (efficiency * (quickest - slowest) + slowest) ** 2 * (close[index] - state);
      value[index] = state;
    });
    return { value };
  },
};

/** Chande 1994: an EMA whose alpha shrinks when momentum (CMO) is weak. */
export const vidya: NativeFactor = {
  fields: ['close'],
  history: ([n, m]) => m + 8 * n,
  run: ({ close }, [n, m]) => {
    const { value } = blanks(close.length, 'value');
    const alpha = 2 / (n + 1);
    const seen: number[] = [];
    let state = NaN;
    walk([close], index => {
      seen.push(close[index]);
      if (seen.length <= m) {
        state = close[index];
        return;
      }
      const window = seen.slice(-m - 1);
      const moves = window.slice(1).map((price, i) => price - window[i]);
      const path = moves.reduce((total, move) => total + Math.abs(move), 0);
      const strength = path === 0 ? 0 : Math.abs(moves.reduce((total, move) => total + move, 0)) / path;
      state += alpha * strength * (close[index] - state);
      value[index] = state;
    });
    return { value };
  },
};

/** McGinley 1997: speeds up when the price runs away from the line. */
export const mcginley: NativeFactor = {
  fields: ['close'],
  history: ([n]) => 6 * n,
  run: ({ close }, [n]) => {
    const { value } = blanks(close.length, 'value');
    let state = NaN;
    walk([close], (index, previous) => {
      state = previous < 0 ? close[index] : state + (close[index] - state) / (n * (close[index] / state) ** 4);
      value[index] = state;
    });
    return { value };
  },
};

/** Ehlers 2005: the smoothing follows the fractal dimension of the last `n` bars. */
export const frama: NativeFactor = {
  fields: ['high', 'low'],
  history: ([n]) => n + 200,
  run: ({ high, low }, [n]) => {
    const { value } = blanks(high.length, 'value');
    const half = Math.floor(n / 2);
    const price = midpoints(high, low);
    let state = NaN;
    walk([high, low], index => {
      const span = (end: number, bars: number) => (reach(high, end, bars, 1) - reach(low, end, bars, -1)) / bars;
      const [recent, earlier, whole] = [span(index, half), span(index - half, half), span(index, 2 * half)];
      if (![recent, earlier, whole].every(Number.isFinite)) {
        state = price[index];
        return;
      }
      const dimension = recent > 0 && earlier > 0 && whole > 0 ? (Math.log(recent + earlier) - Math.log(whole)) / Math.LN2 : 1;
      const alpha = Math.min(1, Math.max(0.01, Math.exp(-4.6 * (dimension - 1))));
      state += alpha * (price[index] - state);
      value[index] = state;
    });
    return { value };
  },
};

/** Bands around the midpoint that only tighten while the trend lasts. */
export const supertrend: NativeFactor = {
  fields: ['high', 'low', 'close', 'tr'],
  history: ([n]) => 8 * n + 60,
  run: ({ high, low, close, tr }, [n, multiplier]) => {
    const { value, trend } = blanks(close.length, 'value', 'trend');
    let [seen, atr, upper, lower, direction, last] = [0, 0, NaN, NaN, 1, NaN];
    walk([high, low, close, tr], index => {
      seen += 1;
      atr = seen <= n ? atr + tr[index] / n : atr + (tr[index] - atr) / n;
      if (seen < n) {
        last = close[index];
        return;
      }
      const middle = (high[index] + low[index]) / 2;
      const [top, bottom] = [middle + multiplier * atr, middle - multiplier * atr];
      if (Number.isNaN(upper)) [upper, lower] = [top, bottom];
      else {
        if (top < upper || last > upper) upper = top;
        if (bottom > lower || last < lower) lower = bottom;
      }
      if (direction > 0 ? close[index] < lower : close[index] > upper) direction = -direction;
      value[index] = direction > 0 ? lower : upper;
      trend[index] = direction;
      last = close[index];
    });
    return { value, trend };
  },
};

/** Heikin-Ashi candles: the open is the middle of the previous averaged candle. */
export const heikinAshi: NativeFactor = {
  fields: ['open', 'high', 'low', 'close'],
  history: () => 12,
  run: ({ open, high, low, close }) => {
    const result = blanks(close.length, 'open', 'high', 'low', 'close');
    walk([open, high, low, close], (index, previous) => {
      const end = (open[index] + high[index] + low[index] + close[index]) / 4;
      const start = previous < 0 ? (open[index] + close[index]) / 2 : (result.open[previous] + result.close[previous]) / 2;
      result.open[index] = start;
      result.close[index] = end;
      result.high[index] = Math.max(high[index], start, end);
      result.low[index] = Math.min(low[index], start, end);
    });
    return result;
  },
};

/** Ehlers 2002: the price position inside its range, stretched so that turning points stand out. */
export const fisher: NativeFactor = {
  fields: ['high', 'low'],
  history: ([n]) => n + 40,
  run: ({ high, low }, [n]) => {
    const { fisher: line, trigger } = blanks(high.length, 'fisher', 'trigger');
    const price = midpoints(high, low);
    let [position, state] = [0, 0];
    walk([high, low], index => {
      const [top, bottom] = [reach(price, index, n, 1), reach(price, index, n, -1)];
      if (!(top >= bottom)) return;
      const place = top === bottom ? 0.5 : (price[index] - bottom) / (top - bottom);
      position = 0.66 * (place - 0.5) + 0.67 * position;
      if (Math.abs(position) > 0.99) position = 0.999 * Math.sign(position);
      trigger[index] = state;
      state = 0.5 * Math.log((1 + position) / (1 - position)) + 0.5 * state;
      line[index] = state;
    });
    return { fisher: line, trigger };
  },
};

/** Schaff 1999: a double stochastic of the MACD line. A flat range repeats the previous value. */
export const stc: NativeFactor = {
  fields: ['close'],
  history: ([, slow, cycle]) => 4 * slow + 4 * cycle,
  run: ({ close }, [fast, slow, cycle]) => {
    const { value } = blanks(close.length, 'value');
    const alpha = [2 / (fast + 1), 2 / (slow + 1)];
    let averages: number[] | undefined;
    const lines: [number[], number[]] = [[], []];
    const raw = [0, 0];
    const smooth = [NaN, NaN];
    const stochastic = (stage: 0 | 1, input: number): number => {
      const window = lines[stage];
      window.push(input);
      if (window.length > cycle) window.shift();
      const [top, bottom] = [Math.max(...window), Math.min(...window)];
      if (top > bottom) raw[stage] = (100 * (input - bottom)) / (top - bottom);
      smooth[stage] = Number.isNaN(smooth[stage]) ? raw[stage] : smooth[stage] + 0.5 * (raw[stage] - smooth[stage]);
      return smooth[stage];
    };
    walk([close], index => {
      averages = averages ? averages.map((state, i) => state + alpha[i] * (close[index] - state)) : [close[index], close[index]];
      value[index] = stochastic(1, stochastic(0, averages[0] - averages[1]));
    });
    return { value };
  },
};

/** Klinger 1997: volume signed by the trend of high + low + close, compared with the swing it moved through. */
export const klingerForce: NativeFactor = {
  fields: ['high', 'low', 'close', 'volume'],
  history: () => 60,
  run: ({ high, low, close, volume }) => {
    const { value } = blanks(close.length, 'value');
    let [trend, range, swing, level] = [1, 0, 0, 0];
    walk([high, low, close, volume], (index, previous) => {
      const span = high[index] - low[index];
      const now = high[index] + low[index] + close[index];
      if (previous >= 0) {
        const next = now === level ? trend : now > level ? 1 : -1;
        swing = next === trend && swing > 0 ? swing + span : range + span;
        trend = next;
        value[index] = swing === 0 ? 0 : volume[index] * trend * Math.abs(2 * (span / swing) - 1) * 100;
      }
      [range, level] = [span, now];
    });
    return { value };
  },
};

/** Swings of at least `percent` between alternating highs and lows. The last leg is still open and will move. */
export const zigzag: NativeFactor = {
  fields: ['high', 'low'],
  history: () => 250,
  repaints: true,
  run: ({ high, low }, [percent]) => {
    const { value, trend } = blanks(high.length, 'value', 'trend');
    const share = percent / 100;
    const pivots: { index: number; price: number }[] = [];
    let direction = 0;
    let [top, bottom] = [{ index: -1, price: -Infinity }, { index: -1, price: Infinity }];
    walk([high, low], index => {
      if (high[index] > top.price) top = { index, price: high[index] };
      if (low[index] < bottom.price) bottom = { index, price: low[index] };
      if (direction >= 0 && low[index] <= top.price * (1 - share) && top.index < index) {
        pivots.push(top);
        direction = -1;
        bottom = { index, price: low[index] };
        top = { index, price: high[index] };
      } else if (direction <= 0 && high[index] >= bottom.price * (1 + share) && bottom.index < index) {
        pivots.push(bottom);
        direction = 1;
        top = { index, price: high[index] };
        bottom = { index, price: low[index] };
      }
      trend[index] = direction;
    });
    if (direction !== 0) pivots.push(direction > 0 ? top : bottom);
    pivots.forEach(({ index, price }, position) => {
      value[index] = price;
      const next = pivots[position + 1];
      if (!next) return;
      for (let i = index + 1; i < next.index; i += 1) value[i] = price + ((next.price - price) * (i - index)) / (next.index - index);
    });
    return { value, trend };
  },
};

/** Ehlers 2006, "Swiss army knife": one recursion, several filters. */
interface Filter { readonly gain: number; readonly b: readonly [number, number, number]; readonly a1: number; readonly a2: number }

function filterOf(kind: string, n: number, delta: number): Filter {
  const angle = (2 * Math.PI) / n;
  const single = (Math.cos(angle) + Math.sin(angle) - 1) / Math.cos(angle);
  const beta = 2.415 * (1 - Math.cos(angle));
  const double = -beta + Math.sqrt(beta * beta + 2 * beta);
  const poles = { a1: 2 * (1 - double), a2: -((1 - double) ** 2) };
  switch (kind) {
    case 'gauss': return { gain: double ** 2, b: [1, 0, 0], ...poles };
    case 'butter': return { gain: double ** 2 / 4, b: [1, 2, 1], ...poles };
    case '2php': return { gain: (1 - double / 2) ** 2, b: [1, -2, 1], ...poles };
    case 'hp': return { gain: 1 - single / 2, b: [1, -1, 0], a1: 1 - single, a2: 0 };
    case 'ssf': {
      const decay = Math.exp((-Math.SQRT2 * Math.PI) / n);
      const [a1, a2] = [2 * decay * Math.cos((Math.SQRT2 * Math.PI) / n), -(decay ** 2)];
      return { gain: (1 - a1 - a2) / 2, b: [1, 1, 0], a1, a2 };
    }
    default: {
      const gamma = 1 / Math.cos(2 * angle * delta);
      const alpha = gamma - Math.sqrt(gamma * gamma - 1);
      return { gain: (1 - alpha) / 2, b: [1, 0, -1], a1: Math.cos(angle) * (1 + alpha), a2: -alpha };
    }
  }
}

/** Largest root of z² = a1·z + a2: how much of the starting value is left after each bar. */
function decayOf({ a1, a2 }: Filter): number {
  const root = a1 * a1 + 4 * a2;
  return root < 0 ? Math.sqrt(-a2) : (Math.abs(a1) + Math.sqrt(root)) / 2;
}

export function ehlersFilter(kind: 'gauss' | 'butter' | '2php' | 'hp' | 'bp' | 'ssf'): NativeFactor {
  const lowPass = kind === 'gauss' || kind === 'butter' || kind === 'ssf';
  return {
    fields: ['close'],
    history: ([n, delta]) => barsToConverge(1 - decayOf(filterOf(kind, n, delta))),
    run: ({ close }, [n, delta]) => {
      const { value } = blanks(close.length, 'value');
      const { gain, b, a1, a2 } = filterOf(kind, n, delta);
      let [x1, x2, y1, y2] = [NaN, NaN, 0, 0];
      walk([close], (index, previous) => {
        const x = close[index];
        if (previous < 0) {
          // A smoother starts at the price, a detrender at zero.
          const start = lowPass ? x : 0;
          [x1, x2, y1, y2] = [x, x, start, start];
        }
        const y = gain * (b[0] * x + b[1] * x1 + b[2] * x2) + a1 * y1 + a2 * y2;
        [x2, x1, y2, y1] = [x1, x, y1, y];
        value[index] = y;
      });
      return { value };
    },
  };
}

/** Largest fall from a peak to a later close inside the window, in percent (0 or negative). */
export const deepestFall: NativeFactor = {
  fields: ['close'],
  history: ([n]) => n - 1,
  run: ({ close }, [n]) => ({
    value: rolling([close], n, (from, to) => {
      let [peak, worst] = [close[from], 0];
      for (let i = from + 1; i < to; i += 1) {
        peak = Math.max(peak, close[i]);
        worst = Math.min(worst, close[i] / peak - 1);
      }
      return 100 * worst;
    }),
  }),
};
