import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { joinRanges, missingRanges, readHistories, readHistory } from '../../build/quotes/history.js';
import { addDays, addMonths, barsPerYear, isOpenDay, marketToday, startWithHistory } from '../../build/quotes/sessions.js';
import { adjustFields, factorChain, likelySplit, resample, withVwap } from '../../build/quotes/transform.js';
import { FileStore } from '../../build/utils/fileStore.js';

const series = (...values) => Float64Array.from(values);
const round = values => Array.from(values, value => Number(value.toFixed(6)));

test('dates move by calendar rules', () => {
  assert.equal(addMonths('20260331', -1), '20260228');
  assert.equal(addMonths('20240229', 12), '20250228');
  assert.equal(addDays('20261231', 1), '20270101');
  assert.ok(startWithHistory('20260105', 100, 'cn', 'daily') < '20250810');
  assert.equal(startWithHistory('20260105', 100, 'crypto', 'daily'), '20250926');
  assert.equal(barsPerYear('cn', '5min'), 252 * 48);
});

test('a day is over when its own market has closed', () => {
  const at = iso => Date.parse(iso);
  assert.equal(isOpenDay('cn', '20260105', at('2026-01-05T06:59:00Z')), true); // 14:59 in Shanghai
  assert.equal(isOpenDay('cn', '20260105', at('2026-01-05T07:31:00Z')), false);
  assert.equal(isOpenDay('us', '20260105', at('2026-01-05T20:30:00Z')), true); // 15:30 in New York
  assert.equal(isOpenDay('crypto', '20260105', at('2026-01-05T23:59:59Z')), true);
  assert.equal(marketToday('cn', at('2026-01-05T17:00:00Z')), '20260106');
});

test("a bonus issue changes neither the return nor the turnover: BYD, 29 July 2025", () => {
  // Real quotes in yuan; the ex-rights previous close is the one the exchange published.
  const fields = withVwap({ open: series(341, 337.93, 112.01), high: series(341.4, 339.1, 112.5), low: series(335, 335.53, 109.77), close: series(337.93, 337, 111.42), volume: series(100, 100, 300), amount: series(33799, 33719, 33477) });
  assert.equal(likelySplit(fields), 2);
  const { factor, derived } = factorChain(fields.close, undefined, series(342.72, 337.93, 111.01));
  assert.ok(derived);
  const adjusted = adjustFields(fields, factor, 'qfq');
  assert.ok(Math.abs(adjusted.close[1] - 111.01) < 1e-9);
  assert.deepEqual(round(adjusted.close.subarray(2)), [111.42]);
  assert.ok(Math.abs(adjusted.volume[0] - 303.576) < 0.01);
  assert.deepEqual([...adjusted.raw_volume], [100, 100, 300]);
  assert.deepEqual([...adjusted.amount], [33799, 33719, 33477]);
});

test('a factor of the source is used where there is one, and a gap without any source leaves prices alone', () => {
  assert.deepEqual(round(factorChain(series(10, 5, 5), series(1, 2, 2)).factor), [1, 2, 2]);
  assert.deepEqual(round(factorChain(series(10, 5, 5), series(1, NaN, 2), series(NaN, 5, 5)).factor), [1, 2, 2]);
  assert.equal(factorChain(series(10, 5, 5), series(1, NaN, 2)), undefined);
});

test('an average price outside the day range is no price', () => {
  const { vwap } = withVwap({ high: series(11, 11), low: series(9, 9), volume: series(100, 100), amount: series(1000, 100000) });
  assert.deepEqual([vwap[0], Number.isNaN(vwap[1])], [10, true]);
});

test('weeks and months are put together from days', () => {
  const times = ['20260105', '20260106', '20260109', '20260112', '20260113'];
  const bars = { code: 'X', times, fields: { open: series(1, 2, 3, 4, 5), high: series(5, 9, 6, 7, 8), low: series(1, 0.5, 2, 3, 4), close: series(2, 3, 4, 5, 6), volume: series(10, 20, 30, 40, 50) }, units: {}, adjust: 'none', live: false, notes: [] };
  const weekly = resample(bars, 'weekly');
  assert.deepEqual(weekly.times, ['20260109', '20260113']);
  assert.deepEqual(Object.values(weekly.fields).map(values => [...values]), [[1, 4], [9, 8], [0.5, 3], [4, 6], [60, 90]]);
  assert.equal(weekly.live, true); // the second week ends on Friday the 16th
  assert.deepEqual(resample({ ...bars, times: ['20260128', '20260129', '20260130', '20260202', '20260227'] }, 'monthly').times, ['20260130', '20260227']);
});

test('only the missing days are asked for', () => {
  assert.deepEqual(missingRanges(['20260101', '20260131'], [['20260105', '20260110'], ['20260120', '20260225']]), [['20260101', '20260104'], ['20260111', '20260119']]);
  assert.deepEqual(joinRanges([['20260111', '20260119'], ['20260101', '20260110'], ['20260201', '20260205']]), [['20260101', '20260119'], ['20260201', '20260205']]);
});

const days = (from, to) => { const list = []; for (let day = from; day <= to; day = addDays(day, 1)) list.push({ time: day, value: Number(day) }); return list; };
function open(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'finance-store-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, store: new FileStore({ directory, maxBytes: 1e9, ...options }) };
}
const files = directory => readdirSync(directory, { recursive: true }).filter(name => name.endsWith('.json.gz'));

test('stored days are not fetched twice, and the unfinished day is always fresh', async t => {
  const { store } = open(t);
  const asked = [];
  const query = (start, end) => readHistory(store, { key: 'k', start, end, finalUntil: '20260120', fetch: async (from, to) => { asked.push([from, to]); return { rows: days(from, to) }; } });
  assert.equal((await query('20260105', '20260110')).rows.length, 6);
  assert.equal((await query('20260106', '20260109')).rows.length, 4);
  assert.deepEqual(asked, [['20260105', '20260110']]);
  await query('20260101', '20260121');
  assert.deepEqual(asked.slice(1), [['20260101', '20260104'], ['20260111', '20260121']]);
  await query('20260101', '20260121');
  assert.deepEqual(asked.slice(3), [['20260121', '20260121']]);
});

test('an incomplete answer is used but never taken for complete', async t => {
  const { store } = open(t);
  let calls = 0;
  const query = (rows, truncated) => readHistory(store, { key: 'k', start: '20260101', end: '20260110', finalUntil: '20260110', fetch: async () => { calls += 1; return { rows, truncated }; } });
  assert.equal((await query(days('20260105', '20260110'), true)).truncated, true);
  // Published late: the last days have no row yet, so they are asked for again.
  await query(days('20260101', '20260108'));
  await query(days('20260109', '20260110'));
  assert.equal(calls, 3);
  assert.equal((await query([])).rows.length, 10);
  assert.equal(calls, 3);
});

test('requests for the same series at the same time share one download', async t => {
  const { store } = open(t);
  let calls = 0;
  const query = () => readHistory(store, { key: 'k', start: '20260101', end: '20260110', finalUntil: '20260110', fetch: async (from, to) => { calls += 1; await new Promise(resolve => setTimeout(resolve, 20)); return { rows: days(from, to) }; } });
  const answers = await Promise.all([query(), query(), query()]);
  assert.deepEqual(answers.map(({ rows }) => rows.length), [10, 10, 10]);
  assert.equal(calls, 1);
});

test('several series fetched together are stored one by one', async t => {
  const { store } = open(t);
  const asked = [];
  const query = (keys, start) => readHistories(store, { keys, start, end: '20260110', finalUntil: '20260110', fetch: async (from, to) => { asked.push([from, to]); return keys.map(() => ({ rows: days(from, to) })); } });
  await query(['a', 'b'], '20260105');
  const [a, c] = await query(['a', 'c'], '20260105');
  assert.deepEqual([a.rows.length, c.rows.length], [6, 6]);
  await query(['a', 'b', 'c'], '20260106');
  assert.equal(asked.length, 2);
});

test('a damaged file, a full disk and a directory that cannot be written never fail a request', async t => {
  const { directory, store } = open(t);
  await store.write('k', { a: 1 });
  assert.deepEqual((await store.read('k')).value, { a: 1 });
  const [file] = files(directory);
  assert.ok(!file.includes('k.json'));
  writeFileSync(join(directory, file), 'not gzip');
  assert.equal(await store.read('k'), undefined);
  await store.write('k', { a: 2 });
  assert.deepEqual((await store.read('k')).value, { a: 2 });

  const blocked = new FileStore({ directory: join(directory, file), maxBytes: 1e9 });
  await blocked.write('x', 1);
  assert.equal(await blocked.read('x'), undefined);
});

test('a sweep never removes unrelated gzip files in a configured directory', async t => {
  const { directory, store } = open(t, { maxBytes: 1 });
  const other = join(directory, 'archive.json.gz');
  writeFileSync(other, 'not managed by FinanceMCP');
  await store.write('test', 1);
  assert.ok(existsSync(other));
});

test('the least recently used files go first when space runs out', async t => {
  let now = Date.parse('2026-01-01T00:00:00Z');
  const { directory, store } = open(t, { maxBytes: 250, now: () => now });
  for (const key of ['a', 'b', 'c', 'd']) { now += 7_200_000; await store.write(key, key.repeat(50)); }
  assert.ok(files(directory).length < 4);
  assert.equal(await store.read('a'), undefined);
  assert.ok(await store.read('d'));
});
