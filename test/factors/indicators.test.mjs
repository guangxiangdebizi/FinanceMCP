import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { evaluate } from '../../build/factors/evaluate.js';
import { planFactors } from '../../build/factors/request.js';
import { buildFactorTable } from '../../build/factors/table.js';
import { startWithHistory } from '../../build/quotes/sessions.js';

function raw(name, close, high, low) {
  const fields = { close, high, low };
  const nodes = planFactors(name).items[0].columns.map(c => c.node);
  const instrument = { length: close.length, field: key => Float64Array.from(fields[key]) };
  return evaluate(nodes, { instruments: [instrument] }).map(([series]) => series);
}
const calculateRSI = (prices, n = 14) => raw('rsi(' + n + ')', prices)[0];
function calculateMACD(prices) {
  const [dif, dea, macd] = raw('macd', prices);
  return { dif, dea, macd };
}
function calculateKDJ(high, low, prices) {
  const [k, d, j] = raw('kdj', prices, high, low);
  return { k, d, j };
}
function calculateBOLL(prices) {
  const [upper, middle, lower] = raw('boll', prices);
  return { upper, middle, lower };
}
const requiredBars = names => planFactors(names.join(' ')).bars;
const buildIndicators = ({ closes, highs, lows }, names) => buildFactorTable(names.length ? planFactors(names.join(' ')) : { items: [], bars: 0 }, {
  fields: { close: closes, high: highs, low: lows }, year: 365,
});

const fixture = JSON.parse(readFileSync(new URL('../fixtures/indicators.json', import.meta.url), 'utf8'));
const { high, low, close } = fixture;
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} instead of ${expected}`);

test('indicators agree with values computed independently in pandas on real prices', () => {
  const macd = calculateMACD(close);
  const kdj = calculateKDJ(high, low, close);
  const actual = { ...macd, rsi: calculateRSI(close), ...kdj, ...calculateBOLL(close) };
  for (const [name, expected] of Object.entries(fixture.expected)) {
    assert.equal(actual[name].length, close.length, `${name} must line up with the prices`);
    fixture.fromEnd.forEach((offset, index) => near(actual[name].at(-offset), expected[index], 1e-6, `${name}[-${offset}]`));
  }
});

test('RSI reproduces the published 14-day worked example', () => {
  // StockCharts ChartSchool, "Relative Strength Index", worked example with Wilder smoothing.
  const prices = [44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931, 46.0328, 45.6140,
    46.2820, 46.2820, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439];
  const rsi = calculateRSI(prices, 14);
  assert.ok(rsi.slice(0, 14).every(Number.isNaN));
  [70.53, 66.32, 66.55, 69.41, 66.36, 57.97].forEach((expected, index) => near(rsi[14 + index], expected, 0.1, `RSI day ${15 + index}`));
});

test('the MACD bar uses DIF and DEA of the same day', () => {
  const { dif, dea, macd } = calculateMACD(close);
  macd.forEach((value, index) => near(value, 2 * (dif[index] - dea[index]), 1e-9, `bar ${index}`));
});

test('flat prices and gaps do not poison later values', () => {
  const flat = Array(12).fill(10);
  const rising = [11, 12, 13];
  const prices = [...flat, ...rising];
  const { k, j } = calculateKDJ(prices, prices, prices);
  assert.equal(k[11], 50);
  assert.ok([...k.slice(8), ...j.slice(8)].every(Number.isFinite) && k.at(-1) > 50);
  assert.equal(calculateRSI(flat, 5).at(-1), 50);
  assert.equal(calculateRSI([1, 2, 3, 4, 5, 6, 7], 5).at(-1), 100);

  const gap = [...close];
  gap[100] = NaN;
  const { dif } = calculateMACD(gap);
  assert.ok(Number.isNaN(dif[100]) && dif.slice(101).every(Number.isFinite));
});

test('the warm-up is long enough for the starting value to disappear', async () => {
  for (const [indicator, column, tolerance] of [['macd(12,26,9)', 2, 0.002], ['rsi(14)', 0, 0.05], ['kdj(9,3,3)', 2, 0.1]]) {
    const bars = requiredBars([indicator]);
    const cut = values => values.slice(-bars - 1);
    const full = (await buildIndicators({ closes: close, highs: high, lows: low }, [indicator])).cells(0);
    const short = (await buildIndicators({ closes: cut(close), highs: cut(high), lows: cut(low) }, [indicator])).cells(0);
    near(Number(short[column]), Number(full[column]), column === 2 && indicator.startsWith('macd') ? close.at(-1) * tolerance : tolerance, indicator);
  }
});

test('history is requested in bars of the chosen timeframe', () => {
  const days = timeframe => (Date.UTC(2026, 0, 5) - Date.parse(startWithHistory('20260105', 100, 'cn', timeframe).replace(/(....)(..)(..)/, '$1-$2-$3'))) / 86400000;
  assert.ok(days('daily') >= 150 && days('daily') < 200);
  assert.ok(days('weekly') >= 700);
  assert.ok(days('monthly') >= 3100);
});

test('the shared table labels, formats and explains what it computed', async () => {
  const series = { closes: close, highs: high, lows: low };
  const table = await buildIndicators(series, ['macd(12, 26, 9), rsi(6) rsi(14) ma(5)']);
  assert.deepEqual(table.headers, ['MACD_DIF', 'MACD_DEA', 'MACD', 'RSI(6)', 'RSI(14)', 'MA5']);
  assert.equal(table.cells(0)[5], (close.slice(-5).reduce((sum, price) => sum + price, 0) / 5).toFixed(2));
  assert.match(table.legend, /柱值 = 2 × \(DIF − DEA\)/);
  assert.deepEqual((await buildIndicators(series, [])).cells(0), []);
  assert.equal((await buildIndicators(series, [])).legend, '');

  const cheap = values => values.map(value => value / 1e10);
  assert.match((await buildIndicators({ closes: cheap(close), highs: cheap(high), lows: cheap(low) }, ['ma(5)'])).cells(0)[0], /^0\.00000\d{3,}$/);
  assert.match((await buildIndicators({ closes: close.slice(0, 30), highs: high.slice(0, 30), lows: low.slice(0, 30) }, ['macd(12,26,9)'])).legend, /尚未收敛/);
});

test('parameters that have no meaning are refused', () => {
  for (const indicator of ['macd(26,12,9)', 'rsi(0)', 'rsi(2.5)', 'rsi(-3)', 'ma(5001)']) {
    assert.throws(() => requiredBars([indicator]), { name: 'FormulaError' }, indicator);
  }
  assert.equal(requiredBars(['rsi']), requiredBars(['rsi(14)']));
  assert.equal(requiredBars(['macd(12,26)']), requiredBars(['macd(12,26,9)']));
  assert.equal(requiredBars(['boll(20,2.5)']), 20);
});
