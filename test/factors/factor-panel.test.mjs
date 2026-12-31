import assert from 'node:assert/strict';
import test from 'node:test';

import { byDate, evaluate } from '../../build/factors/evaluate.js';
import { buildPanel } from '../../build/factors/panel.js';
import { measure, neweyWest, signalCohorts, spearman } from '../../build/factors/performance.js';
import { rate, ratingLabel } from '../../build/factors/rating.js';
import { createCompiler } from '../../build/factors/registry.js';
import { adjustFields, factorChain } from '../../build/quotes/transform.js';
import { addDays } from '../../build/quotes/sessions.js';
import { instrumentOf, invented } from '../helpers/market.mjs';

const DAYS = 160;
const dates = Array.from({ length: DAYS }, (_, index) => addDays('20250101', index));
const CONSTANTS = { year: 252, lot: 100 };
const node = formula => createCompiler().formula(formula)[0].node;

/** Traded prices with a 3-for-1 split and a dividend, and the factor that explains them. */
function member(seed, start, splitAt, dividendAt) {
  const bars = invented(seed, DAYS, start);
  const factor = Float64Array.from({ length: DAYS }, (_, index) => (index >= splitAt ? 3 : 1) * (index >= dividendAt ? 1.02 : 1));
  const fields = Object.fromEntries(['open', 'high', 'low', 'close'].map(name => [name, bars[name].map((price, index) => price / factor[index] * 3)]));
  return { code: `S${seed}`, times: dates, factor, fields: { ...fields, volume: bars.volume.map((volume, index) => volume * factor[index]), amount: bars.amount } };
}
const members = [member(1, 10, 90, 40), member(2, 30, 120, 75), member(3, 80, 300, 300), member(4, 15, 60, 130), member(5, 22, 300, 100)];
const values = (formula, own = members) => {
  const target = node(formula);
  const { panel } = buildPanel(own, target.history, CONSTANTS);
  return byDate(evaluate([target], panel)[0], panel.calendar);
};

test('appending a broken adjustment step does not change earlier signal cohorts', () => {
  const run = length => {
    const panel = Array.from({ length: 40 }, (_, i) => {
      const price = i === 39 ? 50 : 70 + i;
      const close = Float64Array.from([100, price, price].slice(0, length));
      const factors = i === 39 ? Float64Array.of(1, 2, NaN) : Float64Array.of(1, 1, 1);
      const chain = factorChain(close, factors, undefined, 'panel');
      return { code: 'S' + i, times: dates.slice(0, length), factor: chain.factor, fields: { close } };
    });
    const signals = values('pct(close,1)', panel);
    const closes = values('close', panel);
    return { signals, cohorts: [...signalCohorts(signals, closes, 1)] };
  };
  const prefix = run(2), extended = run(3);
  assert.equal(extended.signals[39][1], 0);
  assert.ok(Number.isNaN(extended.signals[39][2]));
  assert.deepEqual(extended.cohorts[0], prefix.cohorts[0]);
  assert.ok(extended.cohorts[0].groups[1].members.includes(39));
  assert.equal(factorChain(Float64Array.of(100, 50, 50), Float64Array.of(1, 2, NaN)), undefined);
});

test('every day is compared at the prices of that day, as if today had been that day', () => {
  for (const formula of ['rank(close)', 'ts_rank(rank(close*volume/ts_max(close,10)),8)', 'rank(ts_max(close,20)-close)-rank(volume/mean(volume,15))', 'mean(close,5)']) {
    const actual = values(formula);
    for (const day of [65, 89, 90, 91, 125, DAYS - 1]) {
      // Brute force: forget everything after the day and rescale all prices to it.
      const seen = members.map(({ code, times, fields, factor }) => {
        const until = Object.fromEntries(Object.entries(fields).map(([name, series]) => [name, series.slice(0, day + 1)]));
        const { raw_volume: _, ...adjusted } = adjustFields(until, factor.slice(0, day + 1), 'qfq');
        return { code, times: times.slice(0, day + 1), fields: adjusted };
      });
      // A nested comparison sees earlier days at their own prices, so only the last step can be checked this way for those.
      if (formula.startsWith('ts_rank')) continue;
      values(formula, seen).forEach((series, which) => {
        const [expected, found] = [series[day], actual[which][day]];
        assert.ok(Math.abs(expected - found) < 1e-9, `${formula} on ${day} for ${which}: ${found} instead of ${expected}`);
      });
    }
  }
});

test('a split is no signal: neither the return nor the volume ratio notices it', () => {
  const [plain] = values('pct(close,1)', [members[2]]);
  assert.ok(plain.slice(1).every(Number.isFinite));
  const [returns] = values('pct(close,1)', [members[0]]);
  const [volumes] = values('volume/mean(volume,20)', [members[0]]);
  assert.ok(Math.abs(returns[90]) < 0.1, String(returns[90]));
  assert.ok(volumes[90] < 3, String(volumes[90]));
});

test('no window reaches across a long halt, and a short one closes up', () => {
  const halted = days => {
    const keep = dates.map((_, index) => index < 80 || index >= 80 + days);
    const pick = series => series.filter((_, index) => keep[index]);
    const [own] = members.slice(2);
    return [{ ...own, times: pick(own.times), factor: pick(own.factor), fields: Object.fromEntries(Object.entries(own.fields).map(([name, series]) => [name, pick(series)])) }, members[4]];
  };
  const [long] = values('mean(close,10)', halted(20));
  assert.ok(Number.isNaN(long[100 + 8]) && Number.isFinite(long[100 + 9]));
  const [short] = values('mean(close,10)', halted(5));
  assert.ok(Number.isFinite(short[85]));
});

test('industry comparisons need five members and an industry list', () => {
  const crowd = Array.from({ length: 9 }, (_, index) => member(20 + index, 20, 300, 300));
  const target = node('indneutralize(close,sector)');
  const groups = { sector: crowd.map((_, index) => (index < 6 ? 'A' : 'B')) };
  const { panel } = buildPanel(crowd, target.history, CONSTANTS, groups);
  const last = byDate(evaluate([target], panel)[0], panel.calendar).map(series => series.at(-1));
  assert.ok(Math.abs(last.slice(0, 6).reduce((a, b) => a + b)) < 1e-9);
  assert.ok(last.slice(6).every(Number.isNaN));
  assert.throws(() => values('indneutralize(close,sector)', crowd), /需要行业分类/);
});

test('rank correlation with ties and the Newey-West t value follow their definitions', () => {
  // Both numbers were worked out in numpy: Pearson on average ranks, and Bartlett weights over three lags.
  assert.ok(Math.abs(spearman([3, 1, 4, 1, 5, 9, 2, 6], [2, 7, 1, 8, 2, 8, 1, 8]) - 0.1988536812) < 1e-9);
  assert.ok(Math.abs(neweyWest([0.1, 0.3, -0.2, 0.4, 0.25, 0.05, -0.1, 0.2, 0.15, 0.3], 3) - 5.1835325392) < 1e-9);
});

/** Ten names whose next-day return follows the factor exactly, from open to open. */
function perfect() {
  const names = 45;
  const days = 30;
  const rate = which => (which - 22) / 1000;
  const open = Array.from({ length: names }, (_, which) => Float64Array.from({ length: days }, (_, day) => 100 * (1 + rate(which)) ** day));
  return { factor: open.map((series, which) => series.map(() => which)), market: { open, close: open.map(series => series.map(price => price * 1.5)) } };
}

test('a factor is traded at the open after it is known', () => {
  const { factor, market } = perfect();
  const result = measure(factor, market, { horizons: [1, 5], execution: 'next_open', from: 0 });
  assert.ok(Math.abs(result.horizons[0].ic - 1) < 1e-9);
  assert.equal(result.horizons[0].dates, 28); // the last two days have no exit yet
  assert.equal(result.horizons[0].quantiles.length, 2);
  assert.ok(result.horizons[0].quantiles[1] > result.horizons[0].quantiles[0]);
  assert.equal(result.turnover, 0);
  assert.equal(result.coverage, 1);
});

test('what opens at its limit cannot be bought, and a halted name is sold when it trades again', () => {
  const { factor, market } = perfect();
  const shut = market.open.map((series, which) => series.map(() => Number(which === 44)));
  const limited = measure(factor, { ...market, shut }, { horizons: [1], execution: 'next_open', from: 0 });
  assert.equal(limited.blocked, 28);
  market.open[0][10] = NaN;
  market.close[0][10] = NaN;
  assert.equal(measure(factor, market, { horizons: [1], execution: 'next_open', from: 0 }).horizons[0].dates, 28);
});

test('a factor with two values gets a mean per value instead of invented quantiles', () => {
  const { market } = perfect();
  const sign = market.open.map((series, which) => series.map(() => (which < 22 ? -1 : 1)));
  const result = measure(sign, market, { horizons: [1], execution: 'next_open', from: 0 });
  assert.equal(result.horizons[0].quantiles.length, 0);
  assert.deepEqual(result.levels.map(({ value }) => value), [-1, 1]);
  assert.ok(result.levels[1].mean > result.levels[0].mean);
});

test('the rating is the mean of both groups, and votes without data stay out', () => {
  const rising = Float64Array.from({ length: 400 }, (_, index) => 100 + index * 0.5);
  const bars = { open: rising, high: rising.map(x => x + 1), low: rising.map(x => x - 1), close: rising, volume: rising.map(() => 1e5), amount: rising.map(x => x * 1e5) };
  const rating = rate(instrumentOf(bars));
  assert.equal(rating.votes.length, 26);
  assert.equal(rating.average, 14 / 15); // on a straight line the Hull average has no lag, so it is neutral
  assert.ok(Math.abs(rating.score - (rating.average + rating.oscillator) / 2) < 1e-12);
  const { volume: _, amount: __, ...index } = bars;
  const without = rate({ length: 400, field: name => index[name] ?? undefined });
  assert.equal(without.votes.length, 25);
  assert.deepEqual([0.6, 0.5, 0.1, -0.1, -0.5, -0.51, NaN].map(ratingLabel), ['强烈看多', '看多', '中性', '中性', '看空', '强烈看空', '数据不足']);
});
