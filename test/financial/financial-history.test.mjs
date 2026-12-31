import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { appendHistory, replayHistory } from '../../build/archive/history.js';
import { replay } from '../../build/financial/replay.js';
import { FileStore } from '../../build/utils/fileStore.js';

const cli = fileURLToPath(new URL('../../build/snapshotCli.js', import.meta.url));
const first = {
  issuer: 'demo', concept: 'assets', period: 'instant', end: '2024-12-31', standard: 'CAS',
  source: 'filings', scope: 'consolidated', attribution: 'group', currency: 'CNY', unit: '元',
  state: 'reported', raw: '123456.000', version: 'first', ref: 'original-page', filed: '2025-03-31',
};
const input = (records, through, more = {}) => ({
  records, coverage: { source: first.source, from: '2025-03-01', through, ...more },
});
const initial = input([first], '2025-04-01');

function setup(t, changes = {}) {
  const base = mkdtempSync(join(tmpdir(), 'finance-journal-'));
  const directory = join(base, 'journal');
  const policy = {
    directory, source: first.source, scope: 'desk-a', retention: 'records',
    access_through: '2099-12-31', allow_export: true, ...changes,
  };
  const saved = { FINANCE_ARCHIVE_KEY: process.env.FINANCE_ARCHIVE_KEY, FINANCE_ARCHIVE_POLICY: process.env.FINANCE_ARCHIVE_POLICY };
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.FINANCE_ARCHIVE_KEY = randomBytes(32).toString('hex');
  const grant = (change = {}) => {
    const file = join(base, randomBytes(10).toString('hex') + '.json');
    writeFileSync(file, JSON.stringify({ ...policy, ...change }), { flag: 'wx' });
    process.env.FINANCE_ARCHIVE_POLICY = file;
  };
  grant();
  return { base, directory, grant };
}

test('independent public, observed and latest replay; repeated collections preserve first observation and old pins', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-04-01') });
  t.mock.method(globalThis, 'fetch', () => assert.fail('no retrieval during replay'));
  const { directory } = setup(t);
  const start = await appendHistory('desk-a', input([first, first], '2025-04-01'), true);
  assert.equal(start.inserted, 1);
  assert.equal(start.duplicates, 1);
  const again = await appendHistory('desk-a', initial, false);
  assert.equal(again.inserted, 0);
  assert.equal(again.sha256, start.sha256);
  const pinned = await replayHistory('desk-a');
  const original = readFileSync(join(directory, '1.batch'));
  assert.ok(!original.includes(first.raw) && !original.includes(first.ref));
  assert.deepEqual(pinned.request.records, [{ ...first, observed: '2025-04-01' }]);
  t.mock.timers.setTime(Date.parse('2025-08-05'));
  const correction = { ...first, version: 'rev1', filed: '2025-06-01', raw: '150', ref: 'page4' };
  const late = await appendHistory('desk-a', input([first, correction], '2025-08-05'), false, start.sha256);
  assert.equal(late.inserted, 1);
  await assert.rejects(appendHistory('desk-a', initial, false, start.sha256), /head changed/);
  t.mock.timers.setTime(Date.parse('2025-11-20'));
  const revision = { ...first, version: 'rev2', filed: '2025-10-01', raw: '152', ref: 'page7' };
  await appendHistory('desk-a', input([revision], '2025-11-20'), false);
  assert.deepEqual(readFileSync(join(directory, '1.batch')), original);
  assert.equal(readdirSync(directory).length, 3);
  assert.deepEqual(await replayHistory('desk-a', undefined, undefined, start.sha256), pinned);
  const known = await replayHistory('desk-a', '2025-06-01');
  const seen = await replayHistory('desk-a', '2025-06-01', '2025-06-01');
  const current = await replayHistory('desk-a');
  for (const [result, version, observed] of [[known, 'rev1', '2025-08-05'], [seen, 'first', '2025-04-01'], [current, 'rev2', '2025-11-20']]) {
    const [{ fact }] = replay(result.request).rows;
    assert.equal(fact.version, version);
    assert.equal(fact.observed, observed);
  }
  assert.equal(seen.windows.length, 1);
  assert.deepEqual(seen.issues, ['archive_gap']);
  assert.equal((await replayHistory('desk-a', undefined, '2025-03-31')).status, 'no_visible_rows');
  assert.equal((await replayHistory('desk-a', '2025-06-01', '2025-08-05')).request.records[0].version, 'rev1');
  await assert.rejects(replayHistory('desk-a', undefined, undefined, '0'.repeat(64)), /Pinned archive unavailable/);
});

test('operator authorization binds scope, source, key, access window and export independently of CLI input', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-04-02') });
  const { directory, grant } = setup(t);
  await assert.rejects(appendHistory('desk-b', initial, true), /scope mismatch/);
  await assert.rejects(appendHistory('desk-a', { ...initial, scope: 'desk-b' }, true), /Invalid archive input/);
  await assert.rejects(appendHistory('desk-a', input([{ ...first, source: 'unknown' }], '2025-04-01'), true), /outside/);
  await assert.rejects(appendHistory('desk-a', input([{ ...first, observed: '2025-04-01' }], '2025-04-01'), true), /server-assigned/);
  await appendHistory('desk-a', initial, true);
  await assert.rejects(appendHistory('desk-a', initial, true), { code: 'EEXIST' });
  assert.equal(readdirSync(directory).length, 1);
  await assert.rejects(replayHistory('desk-b'), /scope mismatch/);
  grant({ scope: 'desk-b' });
  await assert.rejects(replayHistory('desk-b'), /integrity mismatch/);
  grant({ source: 'other' });
  await assert.rejects(replayHistory('desk-a'), /integrity mismatch/);
  grant({ access_through: '2025-04-01' });
  await assert.rejects(replayHistory('desk-a'), /access_expired/);
  await assert.rejects(appendHistory('desk-a', initial, false), /access_expired/);
  grant({ allow_export: false });
  const denied = await replayHistory('desk-a');
  assert.equal(denied.status, 'export_denied');
  assert.equal(denied.request, undefined);
  assert.ok(!JSON.stringify(denied).includes(first.raw));
  grant();
  process.env.FINANCE_ARCHIVE_KEY = randomBytes(32).toString('hex');
  await assert.rejects(replayHistory('desk-a'), /integrity mismatch/);
});

test('reference-only grants store a locator, never values; availability and disjoint windows stay explicit', async t => {
  const { directory } = setup(t, { retention: 'reference_only' });
  const ref = 'statement-page-3';
  await assert.rejects(appendHistory('desk-a', input([first], '2025-04-01', { ref }), true), /cannot include/);
  await assert.rejects(appendHistory('desk-a', input([], '2025-04-01'), true), /Reference required/);
  await appendHistory('desk-a', input([], '2025-04-01', { ref }), true);
  await appendHistory('desk-a', input([], '2025-06-01', { from: '2025-05-01', ref: 'statement-page-5' }), false);
  const result = await replayHistory('desk-a', '2025-04-15');
  assert.equal(readdirSync(directory).length, 2);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.selected, 0);
  assert.equal(result.request, undefined);
  assert.equal(result.windows[0].ref, ref);
  assert.deepEqual(result.windows.map(w => w.in_range), [false, false]);
  assert.deepEqual(result.issues, ['archive_gap', 'reference_only']);
});

test('missing filings, incomplete pages, expired originals and interrupted collection cannot certify completeness', async t => {
  setup(t);
  const { filed, ...undated } = first;
  const issues = ['latest_only', 'observation_gap', 'partial_page'];
  await appendHistory('desk-a', input([undated], '2025-04-01', { issues }), true);
  const unknown = await replayHistory('desk-a', filed);
  assert.equal(unknown.undated, 1);
  assert.equal(unknown.status, 'undated_inputs');
  assert.deepEqual(unknown.issues, issues);
  assert.equal(unknown.request, undefined);
  await appendHistory('desk-a', input([], '2025-04-01', { issues: ['access_expired'] }), false);
  assert.equal((await replayHistory('desk-a', filed)).status, 'unavailable');
});

test('a clean later window cannot strip original coverage gaps from a selected edition', async t => {
  setup(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-04-01') });
  const issues = ['latest_only', 'partial_page'];
  await appendHistory('desk-a', input([first], '2025-04-01', { issues }), true);
  t.mock.timers.setTime(Date.parse('2025-04-02'));
  await appendHistory('desk-a', input([], '2025-04-02', { from: '2025-04-02' }), false);
  const pinned = await replayHistory('desk-a', '2025-04-02');
  assert.deepEqual(pinned.issues, issues);
  assert.deepEqual(pinned.request.coverage[0].issues, issues);
  assert.equal(replay(pinned.request).rows[0].fact.raw, first.raw);
  assert.throws(() => replay({ ...pinned.request, coverage: [{ source: first.source }] }), /快照不匹配/);
  t.mock.timers.setTime(Date.parse('2025-04-03'));
  const next = { ...first, version: 'later', filed: '2025-04-03', raw: '150' };
  await appendHistory('desk-a', input([next], next.filed, { from: next.filed }), false);
  assert.deepEqual((await replayHistory('desk-a')).issues, []);
});

test('evicting disposable cache entries leaves the independently pinned evidence replayable', async t => {
  const { base } = setup(t);
  const directory = join(base, 'temporary-cache');
  const cache = new FileStore({ directory, maxBytes: Infinity });
  await cache.write('fixture', first);
  assert.deepEqual((await cache.read('fixture')).value, first);
  const { sha256 } = await appendHistory('desk-a', initial, true);
  await new FileStore({ directory, maxBytes: 0 }).write('evict', null);
  assert.equal(await cache.read('fixture'), undefined);
  const result = await replayHistory('desk-a', first.filed, undefined, sha256);
  assert.equal(replay(result.request).rows[0].fact.raw, first.raw);
});

test('CLI replays without cache, fails closed on missing or damaged batches and can still read the pinned prefix', t => {
  const { base, directory } = setup(t);
  const source = join(base, 'input.json');
  writeFileSync(source, JSON.stringify(initial), { flag: 'wx' });
  const run = (...args) => spawnSync(process.execPath, [cli, ...args, '--scope', 'desk-a'], {
    env: { ...process.env, FINANCE_CACHE: 'off', FINANCE_CACHE_DIR: join(base, 'missing-cache') },
    encoding: 'utf8', windowsHide: true,
  });
  const args = ['append', '--init', '--input', source];
  assert.notEqual(run(...args).status, 0);
  const added = run(...args, '--allow-retention');
  assert.equal(added.status, 0, added.stderr);
  assert.ok(!added.stdout.includes(first.raw));
  const { sha256 } = JSON.parse(added.stdout);
  const pinned = () => run('replay', '--as-of', first.filed, '--sha256', sha256);
  const request = JSON.parse(pinned().stdout).request;
  assert.equal(replay(request).rows[0].fact.raw, first.raw);
  assert.notEqual(run('replay', '--sha256', '').status, 0);
  const bytes = readFileSync(join(directory, '1.batch'));
  writeFileSync(join(directory, '3.batch'), bytes, { flag: 'wx' });
  assert.match(run('replay').stderr, /archive_gap/);
  writeFileSync(join(directory, '2.batch'), bytes, { flag: 'wx' });
  const damaged = run('replay');
  assert.match(damaged.stderr, /integrity mismatch/);
  assert.equal(damaged.stdout, '');
  assert.deepEqual(JSON.parse(pinned().stdout).request, request);
});
