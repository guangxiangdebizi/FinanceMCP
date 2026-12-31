import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { PATTERNS } from '../../build/factors/patterns.js';

/** Written with TA-Lib itself by test/reference/patterns.py, which also explains the three series. */
const fixture = JSON.parse(readFileSync(new URL('../fixtures/patterns.json', import.meta.url), 'utf8'));
const FIELDS = ['open', 'high', 'low', 'close'];
const SERIES = ['ordinary', 'edges', 'rounding'];

const pricesOf = name => Object.fromEntries(FIELDS.map(field => [field, Float64Array.from(fixture[name][field])]));
const cut = (prices, from, to) => Object.fromEntries(FIELDS.map(field => [field, prices[field].slice(from, to)]));

/** The bars with a value other than 0, grouped by value, the way the fixture stores them. */
function hits(values) {
  const found = {};
  values.forEach((value, bar) => { if (value !== 0) (found[value] ??= []).push(bar); });
  return found;
}

test('every pattern equals TA-Lib on every bar', () => {
  for (const name of SERIES) {
    const prices = pricesOf(name);
    for (const pattern of PATTERNS) {
      const values = pattern.detect(prices);
      assert.equal(values.length, prices.close.length);
      assert.deepEqual(hits(values), fixture[name].hits[pattern.talib], `${pattern.talib} on the ${name} series`);
    }
  }
});

test('all 61 patterns of TA-Lib are there, with its lookback, and each one occurs in the reference data', () => {
  assert.equal(PATTERNS.length, 61);
  assert.deepEqual(Object.fromEntries(PATTERNS.map(pattern => [pattern.talib, pattern.lookback])), fixture.lookback);
  const occurs = pattern => SERIES.some(name => Object.keys(hits(pattern.detect(pricesOf(name)))).length > 0);
  assert.deepEqual(PATTERNS.filter(pattern => !occurs(pattern)), []);
});

test('ids and names point to one pattern only', () => {
  const repeated = words => words.filter((word, index) => words.indexOf(word) !== index);
  assert.deepEqual(repeated(PATTERNS.map(pattern => pattern.id)), []);
  assert.deepEqual(repeated(PATTERNS.flatMap(pattern => [pattern.title, ...pattern.aliases]).map(name => name.toLowerCase())), []);
  const { talib, title, aliases } = PATTERNS.find(pattern => pattern.id === 'cdl_hammer');
  assert.deepEqual([talib, title, aliases], ['CDLHAMMER', '锤子线', ['锤头线', 'hammer']]);
});

test('a missing price silences the bars that need it and leaves all others alone', () => {
  const prices = cut(pricesOf('edges'), 0, 1200);
  FIELDS.forEach((field, index) => {
    const gap = 250 + 230 * index;
    const holed = cut(prices, 0, 1200);
    holed[field][gap] = NaN;
    for (const pattern of PATTERNS) {
      const values = pattern.detect(holed);
      // Each side is judged like a series of its own, so TA-Lib's answers for that series still apply.
      const expected = [...pattern.detect(cut(prices, 0, gap)), 0, ...pattern.detect(cut(prices, gap + 1, 1200))];
      assert.deepEqual([...values], expected, `${pattern.talib} without ${field}[${gap}]`);
      assert.ok(values.slice(gap, gap + pattern.lookback + 1).every(value => value === 0), pattern.talib);
    }
  });
});

test('empty, short and broken series give zeros instead of errors', () => {
  const prices = pricesOf('ordinary');
  const nothing = new Float64Array(40).fill(NaN);
  const everyThird = cut(prices, 0, 300);
  for (let bar = 0; bar < 300; bar += 3) everyThird.high[bar] = NaN;
  for (const pattern of PATTERNS) {
    // Two bars in a row are never enough: the shortest lookback is 2.
    for (const broken of [
      cut(prices, 0, 0), cut(prices, 0, 1), cut(prices, 0, pattern.lookback), everyThird,
      { open: nothing, high: nothing, low: nothing, close: nothing },
    ]) assert.deepEqual([...pattern.detect(broken)], Array(broken.close.length).fill(0), pattern.talib);
  }
});
