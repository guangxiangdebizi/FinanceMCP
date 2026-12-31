import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { byDate, evaluate } from '../../build/factors/evaluate.js';
import { buildPanel } from '../../build/factors/panel.js';
import { createCompiler, FACTORS, findFactor, searchFactors } from '../../build/factors/registry.js';
import { isCumulative, needsUniverse, repaints } from '../../build/factors/compile.js';
import { addDays } from '../../build/quotes/sessions.js';
import { instrumentOf, invented } from '../helpers/market.mjs';

/** Written by other programs: test/reference/factors.py. */
const fixture = JSON.parse(readFileSync(new URL('../fixtures/factors.json', import.meta.url), 'utf8'));
const BARS = invented(20261226, 900);
const cut = (bars, from, to) => Object.fromEntries(Object.entries(bars).map(([name, values]) => [name, values.subarray(from, to)]));
const run = (formula, bars = BARS) => evaluate(createCompiler().formula(formula).map(output => output.node), { instruments: [instrumentOf(bars)] }).map(([series]) => series);
const near = (actual, expected, relative, absolute = 0) => Math.abs(actual - expected) <= Math.max(relative * Math.abs(expected), absolute);
const defaults = factor => factor.params.map(param => param.value);

test('indicators equal TA-Lib and independent pandas code', () => {
  const wrong = Object.entries(fixture.indicators).flatMap(([formula, expected]) => {
    const actual = run(formula)[0].slice(-expected.length);
    // Oscillators around zero are compared with the size of the price, not with a value that may be next to nothing.
    return expected.every((value, index) => near(actual[index], value, 1e-6, 1e-9)) ? [] : [`${formula}: ${[...actual]} instead of ${expected}`];
  });
  assert.deepEqual(wrong, []);
  assert.ok(Object.keys(fixture.indicators).length > 200);
});

test('indicators under their Chinese names follow charting software', () => {
  for (const [formula, expected] of Object.entries(fixture.charting)) {
    const actual = run(formula)[0].slice(-expected.length);
    expected.forEach((value, index) => assert.ok(near(actual[index], value, 1e-6, 0.00051), `${formula}: ${actual[index]} instead of ${value}`));
  }
});

const DAYS = 420;
const times = Array.from({ length: DAYS }, (_, index) => addDays('20240101', index));
const stocks = Array.from({ length: 12 }, (_, stock) => {
  const bars = invented(1000 + stock, DAYS, 10 + 5 * stock);
  return { ...bars, vwap: bars.amount.map((amount, index) => amount / bars.volume[index]), cap: bars.close.map(close => 1e8 * (stock + 1) * close) };
});
const latest = (factor, params, fields) => {
  const [{ node }] = createCompiler().factor(factor, params);
  const { panel } = buildPanel(fields.map((own, stock) => ({ code: `S${stock}`, times, fields: own })), node.history, { year: 252, lot: 100 });
  return byDate(evaluate([node], panel)[0], panel.calendar).map(series => series.at(-1));
};

test('formulaic alphas equal an independent implementation wherever the paper is unambiguous', () => {
  const inShares = stocks.map(fields => ({ ...fields, amount: fields.volume })); // qweave counts adv in shares
  const wrong = Object.entries(fixture.alphas).flatMap(([name, expected]) => {
    const [, kind, days] = /^([A-Z]+\d?|[a-z]+)(\d*)$/.exec(name);
    const factor = kind === kind.toLowerCase() ? findFactor(name) : findFactor(`qlib_${name.toLowerCase()}`) ?? findFactor(`qlib_${name.replace(/\d+$/, '').toLowerCase()}`);
    const params = factor.params.length > 0 ? [Number(/\d+$/.exec(name)[0])] : [];
    const actual = latest(factor, params, kind === 'wq' ? inShares : stocks);
    const same = expected.every((value, stock) => (value === null ? !Number.isFinite(actual[stock]) : near(actual[stock], value, 1e-6, 1e-8)));
    return same ? [] : [`${name}${days && ''}: ${actual.slice(0, 3)} instead of ${expected.slice(0, 3)}`];
  });
  assert.deepEqual(wrong, []);
});

test('no factor sees the future: later bars never change an earlier value', () => {
  const singles = FACTORS.filter(factor => {
    const nodes = createCompiler().factor(factor, defaults(factor)).map(output => output.node);
    return !needsUniverse(nodes) && !repaints(nodes);
  });
  const extra = length => Object.fromEntries(['cap', 'float_cap', 'turnover', 'pe_ttm', 'pb', 'ps_ttm', 'dv_ttm'].map(name => [name, BARS.close.subarray(0, length)])
    .concat(['index_open', 'index_close', 'index500_open', 'index500_close'].map((name, index) => [name, invented(index % 2 + 5, 900).close.subarray(0, length)])));
  const lookahead = [];
  for (const factor of singles) {
    const nodes = createCompiler().factor(factor, defaults(factor)).map(output => output.node);
    const whole = evaluate(nodes, { instruments: [instrumentOf(BARS, extra(900))] });
    for (const end of [700, 811]) {
      const part = evaluate(nodes, { instruments: [instrumentOf(cut(BARS, 0, end), extra(end))] });
      nodes.forEach((_, output) => {
        const [before, after] = [part[output][0][end - 1], whole[output][0][end - 1]];
        if (!Object.is(before, after) && !near(before, after, 1e-9)) lookahead.push(`${factor.id} at ${end}: ${before} became ${after}`);
      });
    }
  }
  assert.deepEqual(lookahead, []);
  assert.ok(singles.length > 400);
});

test('the history a factor asks for is enough: more bars change nothing that is printed', () => {
  const short = [];
  for (const factor of FACTORS.filter(({ family }) => !['wq101', 'gtja191', 'pattern'].includes(family))) {
    const nodes = createCompiler().factor(factor, defaults(factor)).map(output => output.node);
    const names = ['cap', 'float_cap', 'turnover', 'pe_ttm', 'pb', 'ps_ttm', 'dv_ttm', 'index_open', 'index_close'];
    if (isCumulative(nodes) || repaints(nodes) || needsUniverse(nodes)) continue;
    const needed = Math.max(...nodes.map(node => node.history)) + 1;
    if (needed > 850) continue;
    const extra = from => Object.fromEntries(names.map(name => [name, BARS.close.subarray(from)]));
    const enough = evaluate(nodes, { instruments: [instrumentOf(cut(BARS, 900 - needed, 900), extra(900 - needed))] });
    const plenty = evaluate(nodes, { instruments: [instrumentOf(BARS, extra(0))] });
    nodes.forEach((_, output) => {
      const [a, b] = [enough[output][0].at(-1), plenty[output][0].at(-1)];
      if (!near(a, b, 2e-4, 1e-4)) short.push(`${factor.id}: ${a} with ${needed} bars, ${b} with 900`);
    });
  }
  assert.deepEqual(short, []);
});

test('alphas that are known indicators in disguise equal them', () => {
  for (const [alpha, indicator] of [
    ['gtja63', 'rsi(6)'], ['gtja79', 'rsi(12)'], ['gtja67', 'rsi(24)'], ['gtja57', 'kdj(9,3,3).kv'], ['gtja28', 'kdj(9,3,3).jv'], ['gtja89', 'macd(12,26,9).macd'],
    ['gtja52', 'cr(26)'], ['gtja118', 'brar(20).ar'], ['gtja128', 'mfi(14)'], ['gtja112', 'cmo(12)'], ['gtja53', 'psy(12)'],
    ['gtja31', 'bias(12)'], ['gtja20', 'roc(6)'], ['gtja161', 'atrma(12)'], ['gtja166', '-ret_skew(20)'],
  ]) {
    const [a, b] = [run(alpha)[0].at(-1), run(indicator)[0].at(-1)];
    assert.ok(near(a, b, 1e-6, 1e-9), `${alpha} ${a}, ${indicator} ${b}`);
  }
});

test('equal prices with rounding noise are neither up nor down', () => {
  const flat = { ...BARS, high: BARS.high.map(() => 0.1 + 0.2), low: BARS.low.map(() => 0.3), close: BARS.close.map((_, index) => (index % 2 ? 0.3 : 0.1 + 0.2)) };
  assert.equal(run('mfi(14)', flat)[0].at(-1), 50);
  assert.equal(run('updown', flat)[0].at(-1), 0);
  assert.equal(run('close>delay(close,1)', flat)[0].at(-1), 0);
});

test('a formula of the caller works in the spelling of TongDaXin, WorldQuant and Python', () => {
  const same = (...formulas) => formulas.map(formula => run(formula).at(-1).at(-1)).forEach((value, _, [first]) => assert.ok(near(value, first, 1e-12), formulas.join(' / ')));
  same('LC:=REF(CLOSE,1); SMA(MAX(CLOSE-LC,0),6,1)/SMA(ABS(CLOSE-LC),6,1)*100', 'lc := delay(close,1); 100*sma(max(close-lc,0),6,1)/sma(abs(close-lc),6,1)');
  same('HHV(HIGH,20)', 'ts_max(high,20)', 'Ts_Max(high, 20.7)');
  same('IF(C>O,1,0)', 'close > open ? 1 : 0', '(close>open)*1');
  same('MA(VOL,5)', 'mean(volume,5)/100'); // charting software counts lots
  same('MACD(12,26,9).DIF', 'ema(close,12)-ema(close,26)');
  same('rsi(volume,14)', 'vrsi(14)');
});

test('mistakes are named, and nothing is guessed', () => {
  const message = formula => { try { run(formula); } catch (error) { return error.message; } return 'accepted'; };
  assert.match(message('clsoe/2'), /不认识“clsoe”，是不是想写 close/);
  assert.match(message('refx(close,5)'), /会用到之后的K线/);
  assert.match(message('max(close,5)'), /两种读法.*ts_max\(x,5\).*max\(x,5\.0\)/);
  assert.match(message('macd(12,26,9)+1'), /多个输出.*macd\(\.\.\.\)\.dif/);
  assert.match(message('alpha12'), /wq12.*gtja12/);
  assert.match(message('gtja30'), /没有收录.*Fama-French/);
  assert.match(message('gtja143'), /没有收录.*逐日连乘/);
  assert.match(message('mean(close,0)'), /窗口应为 1 到 5000/);
  assert.match(message('rank(close)'), /要和其他标的比较/);
  assert.match(message('(close'), /括号没有闭合/);
  assert.match(message('x := close;'), /没有要显示的输出/);
  assert.match(message(`${'('.repeat(500)}close${')'.repeat(500)}`), /嵌套/);
});

test('the pool is found by Chinese and English names, and every entry explains itself', () => {
  const first = keyword => searchFactors({ keyword })[0]?.id;
  assert.deepEqual(['布林带', 'bollinger', 'KDJ', '锤头线', '非流动性', 'alpha101_012', '贝塔'].map(first), ['boll', 'boll', 'kdj', 'cdl_hammer', 'amihud', undefined, 'beta']);
  assert.equal(findFactor('alpha101_012').id, 'wq12');
  assert.equal(findFactor('gtja_alpha005').id, 'gtja5');
  assert.deepEqual(FACTORS.filter(({ note, title, outputs }) => !note || !title || outputs.length === 0).map(({ id }) => id), []);
  assert.ok(FACTORS.length >= 600);
});
