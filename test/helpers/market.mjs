/** The invented prices of scripts/reference/factors.py, built from operations that give the same bits in Python. */

function* generator(seed) {
  let state = seed;
  for (;;) {
    state = state * 48271 % 2147483647;
    yield state / 2147483647;
  }
}

const cents = value => Math.floor(value * 100 + 0.5) / 100;

export function invented(seed, length, start = 50) {
  const random = generator(seed);
  const draw = () => random.next().value;
  const bars = Object.fromEntries(['open', 'high', 'low', 'close', 'volume', 'amount'].map(name => [name, new Float64Array(length)]));
  let price = start;
  for (let index = 0; index < length; index += 1) {
    const open = cents(price * (1 + (draw() - 0.5) * 0.012));
    const close = cents(open * (1 + (draw() + draw() + draw() - 1.5) * 0.036));
    const high = cents(Math.max(open, close) * (1 + draw() * 0.008));
    const low = cents(Math.min(open, close) * (1 - draw() * 0.008));
    const volume = Math.floor(1000 + draw() * 9000) * 100;
    const amount = Math.floor(volume * (open + high + low + close) / 4);
    for (const [name, value] of Object.entries({ open, high, low, close, volume, amount })) bars[name][index] = value;
    price = close;
  }
  return bars;
}

/** One instrument for the evaluator. */
export function instrumentOf(bars, extra = {}) {
  const length = bars.close.length;
  const fields = { ...bars, vwap: bars.amount.map((amount, index) => amount / bars.volume[index]), year: new Float64Array(length).fill(252), lot: new Float64Array(length).fill(100), ...extra };
  return { length, field: name => fields[name] };
}
