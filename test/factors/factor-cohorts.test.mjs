import assert from 'node:assert/strict';
import test from 'node:test';
import { COHORT_METHOD, measure, signalCohorts } from '../../build/factors/performance.js';
import { EVALUATE_ENDPOINTS } from '../../build/providers/factors/evaluate.js';

const rows = (n, f) => Array.from({ length: n }, (_, index) => Float64Array.from(f(index + 1)));
const options = { horizons: [1], execution: 'next_open', from: 0 };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);

test('#77: a missing exit cannot promote the boundary name or reweight the surviving names', () => {
  const factor = rows(40, i => [i, i, i]);
  for (const last of [100, NaN]) {
    const open = rows(40, i => [100, 100, i === 40 ? last : i === 20 ? 110 : 100]);
    const [signal] = signalCohorts(factor, open, 0);
    assert.deepEqual(signal.groups.map(group => group.weight), [1 / 20, 1 / 20]);
    assert.deepEqual(signal.groups.map(group => group.members[0]), [0, 20]);
    const { horizons: [h], coverage } = measure(factor, { open, close: open }, options);
    assert.equal(coverage, 1);
    near(h.quantiles[0], 0.005);
    assert.equal(h.outcomes.pending, 80 - Number(Number.isNaN(last)));
    if (Number.isFinite(last)) {
      assert.equal(h.quantiles[1], 0);
      assert.deepEqual(h.quantileDates, [1, 1]);
      near(h.spread, -0.005);
      near(h.excess, -0.0025);
    } else {
      assert.ok(Number.isNaN(h.quantiles[1]));
      assert.deepEqual(h.quantileDates, [1, 0]);
      assert.ok(Number.isNaN(h.spread));
      assert.equal(h.outcomes.unresolved, 1);
    }
  }
});

test('appending entrants, sparse and discrete dates cannot change earlier weights or group count', () => {
  const factor = rows(80, i => [i, i, i % 2, i, i > 39 ? NaN : i]);
  const close = rows(80, i => [i <= 40 ? NaN : 100, 100, 100, 100, 100]);
  const prefix = matrix => matrix.map(row => row.slice(0, 2));
  const days = [...signalCohorts(factor, close, 0)];
  assert.deepEqual(days.slice(0, 2), [...signalCohorts(prefix(factor), prefix(close), 0)]);
  assert.deepEqual(days.map(day => day.groups.length), [2, 2, 0, 2, 0]);
  assert.equal(days[0].groups[1].members.length, 20);
  assert.equal(days[1].groups[1].members.length, 40);
  assert.equal(days[1].turnover, 0.5); // All previous members retained, each at half its target weight.
  assert.equal(days[3].turnover, undefined);
  const shut = rows(80, i => [0, Number(i === 80), 0, 0, 0]);
  const baseline = measure(factor, { open: close, close }, options);
  const blocked = measure(factor, { open: close, close, shut }, options);
  assert.equal(blocked.blocked, 1);
  assert.equal(blocked.turnover, baseline.turnover);
  assert.equal(blocked.turnoverDates, 1);
  assert.equal(blocked.turnover, 0.5);
});

test('ties straddling a boundary stay together; a large tie cannot create empty buckets', () => {
  const tied = rows(40, i => [i === 21 ? 20 : i]);
  const [day] = signalCohorts(tied, tied, 0);
  assert.deepEqual(day.groups.map(group => group.members.length), [19, 21]);
  assert.deepEqual(day.groups[1].members.slice(0, 2), [19, 20]);
  const large = rows(60, i => [Math.max(55, i)]);
  assert.deepEqual([...signalCohorts(large, large, 0)][0].groups, []);
  const discrete = rows(40, i => [i % 2, i, i]);
  assert.deepEqual([...signalCohorts(discrete, discrete, 0)].map(day => day.groups.length), [0, 2, 2]);
});

test('entry and exit denominators reconcile; delay counts actual sessions and respects the execution price', () => {
  const factor = rows(40, i => [i, i, NaN, NaN, NaN]);
  const open = rows(40, i => [100, 100, i === 38 ? NaN : 100, i >= 39 ? NaN : 100, i === 39 ? NaN : 102]);
  const close = rows(40, () => [100, 100, 100, 100, 100]);
  const shut = rows(40, i => [0, 1, Number(i === 37), 0, 0]);
  const config = { ...options, horizons: [1, 2, 3], from: 1 };
  const { horizons: [one, two, three] } = measure(factor, { open, close, shut }, config);
  assert.deepEqual(one.outcomes, {
    signals: 40, pending: 0, blocked: 1, missingEntry: 1, entered: 38, unresolved: 1,
    exited: 37, delayed: 1, delayedByHolding: { 2: 1 },
  });
  assert.equal(one.dates, 1); // Paired IC survives an incomplete group.
  assert.equal(two.outcomes.delayed, 0);
  assert.equal(two.outcomes.exited, 37);
  assert.equal(three.outcomes.pending, 40);
  assert.equal(three.outcomes.entered, 0);
  for (const execution of ['next_close', 'same_close']) {
    const { horizons: [h] } = measure(factor, { open, close, shut }, { ...config, execution });
    assert.equal(h.outcomes.exited, 40);
    assert.equal(h.outcomes.blocked, 0);
  }
});

test('spread and excess compare the same dates even if individual groups have more observations', () => {
  const factor = rows(40, i => [i, i, i, i]);
  const open = rows(40, i => [100, 100, 100, i === 40 ? NaN : i <= 20 ? 110 : 100]);
  const { horizons: [h] } = measure(factor, { open, close: open }, options);
  assert.deepEqual(h.quantileDates, [2, 1]);
  near(h.quantiles[0], 0.05);
  assert.equal(h.comparisonDates, 1);
  assert.equal(h.spread, 0);
  assert.equal(h.excess, 0);
});

test('a close-only signal still requests execution prices from a field-projecting provider', async () => {
  const codes = Array.from({ length: 10 }, (_, i) => 'stock' + i);
  const times = ['20240102', '20240103', '20240104'];
  for (const execution of ['next_open', 'next_close']) {
    const quotes = {
      async panel(requests) {
        const bars = requests.map(({ code, fields }, index) => {
          const close = Float64Array.from(times, () => 100 + index);
          const open = Float64Array.from([100, 100, 110]);
          return { code, times, fields: { close, amount: close, ...(fields.has('open') && { open }) }, notes: [] };
        });
        return { bars, source: 'fixture' };
      },
    };
    const { table } = await EVALUATE_ENDPOINTS[0].run({
      codes, market: 'us', start_date: '2024-01-02', end_date: '2024-01-04', factor: 'price:close', horizons: [1], execution,
    }, {}, { quotes });
    assert.equal(table.rows[0].entered, 10);
    assert.equal(table.rows[0].missingEntry, 0);
    assert.equal(table.rows[0].universe, execution === 'next_open' ? 10 : 0);
  }
});

test('catalog returns coverage for unobserved labels and reports delayed exits even with no estimable IC', async () => {
  const codes = Array.from({ length: 40 }, (_, i) => `stock${i}`);
  const times = ['20240102', '20240103', '20240104', '20240105'];
  const quotes = {
    async panel(requests) {
      const bars = requests.map(({ code }, index) => {
        const close = Float64Array.from(times, () => 100 + index);
        const open = Float64Array.from([100, 100, index === 39 ? NaN : 100, 100]);
        return { code, times, fields: { close, open, amount: close }, notes: [] };
      });
      return { bars, source: 'fixture' };
    },
  };
  const { table, notes } = await EVALUATE_ENDPOINTS[0].run({
    codes, market: 'us', start_date: '2024-01-02', end_date: '2024-01-05', factor: 'price:close', horizons: [1, 5],
  }, {}, { quotes });
  assert.equal(table.rows[0].dates, 0);
  assert.equal(table.rows[0].ic, undefined);
  assert.equal(table.rows[0].signals, 160);
  assert.equal(table.rows[0].entered, 79);
  assert.equal(table.rows[0].delayed, 1);
  assert.equal(table.rows[1].pending, 160);
  assert.equal(table.rows[1].q1, undefined);
  assert.ok(notes.some(note => note.includes(COHORT_METHOD)));
  assert.ok(notes.some(note => note.includes('2 日 × 1')));
  assert.doesNotMatch(notes.join('\n'), /NaN|undefined/);
});
