import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCompiler } from '../../build/factors/registry.js';
import { buildPanel } from '../../build/factors/panel.js';
import { FileStore } from '../../build/utils/fileStore.js';
import { useStore } from '../../build/quotes/store.js';
import { cachedValues } from '../../build/quotes/values.js';
import { readFileSync } from 'node:fs';

const prices = JSON.parse(readFileSync(new URL('../fixtures/indicators.json', import.meta.url))).close;
const node = formula => createCompiler().formula(formula)[0].node;

test('factor results survive a store restart, including NaNs; changing an input invalidates the entry', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'finance-factors-'));
  const open = () => new FileStore({ directory, maxBytes: 2 ** 20 });
  t.after(() => useStore(undefined));
  const close = Float64Array.from(prices);
  const panel = { instruments: [{ length: close.length, field: name => name === 'close' ? close : undefined }] };
  const nodes = [node('ma(close,5)'), node('rsi(14)')];
  useStore(open());
  const original = await cachedValues(nodes, panel);
  assert.ok(Number.isNaN(original[0][0][0]));
  assert.ok(Number.isFinite(original[0][0].at(-1)));
  const next = open();
  const writes = t.mock.method(next, 'write');
  useStore(next);
  assert.deepEqual(await cachedValues(nodes, panel), original);
  assert.equal(writes.mock.callCount(), 0);
  const other = await cachedValues([node('ma(close,6)'), node('rsi(14)')], panel);
  assert.equal(writes.mock.callCount(), 1);
  assert.notEqual(other[0][0].at(-1), original[0][0].at(-1));
  close[close.length - 1] = NaN;
  assert.ok(Number.isNaN((await cachedValues(nodes, panel))[0][0].at(-1)));
  assert.equal(writes.mock.callCount(), 2);
});

test('a cache hit requires the same panel calendar and industry groups', async t => {
  const entries = new Map();
  useStore({ read: async key => entries.get(key), write: async (key, value) => entries.set(key, { value }) });
  t.after(() => useStore(undefined));
  const nodes = [node('rank(close)')];
  const member = (times, start) => ({ times, fields: { close: Float64Array.from(prices.slice(start, start + 2)) } });
  const compute = (dates, groups) => cachedValues(nodes, buildPanel([
    member(['20260105', '20260106'], 0), member(dates, 2),
  ], 0, {}, { industry: groups }).panel);
  const days = ['20260105', '20260106'];
  const first = await compute(days, ['a', 'a']);
  assert.deepEqual(await compute(days, ['a', 'a']), first);
  assert.equal(entries.size, 1);
  await compute(days, ['a', 'b']);
  await compute(['20260106', '20260107'], ['a', 'a']);
  assert.equal(entries.size, 3);
});
