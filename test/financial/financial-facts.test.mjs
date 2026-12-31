import assert from 'node:assert/strict';
import test from 'node:test';
import { callOpen } from '../helpers/open-sources.mjs';
import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { isIsoDay, visibleOn } from '../../build/financial/time.js';
import { normalizeFact } from '../../build/financial/facts.js';
import { statementDecimal } from '../../build/utils/units.js';

// Deliberately synthetic observations so identity, timing and rounding can vary independently.
const original = {
  issuer: 'issuer:1', concept: 'net_income', standard: 'CAS', period: 'annual',
  start: '2024-01-01', end: '2024-12-31', scope: 'consolidated', attribution: 'group',
  currency: 'CNY', unit: '万元', version: 'initial', source: 'one', origin: 'filing',
  ref: 'a/page3', filed: '2025-03-31', observed: '2025-04-02', state: 'reported', raw: '12.3400',
};
const second = { ...original, unit: '元', raw: '123400', source: 'two', ref: 'b/72' };
const amendment = { ...original, version: 'amended', raw: '13', filed: '2025-05-02', observed: '2025-05-13', ref: 'a/page4' };

async function rows(name, args, view) {
  const result = await callOpen('fundamentals.' + name, args, view);
  assert.equal(result.isError, false, result.text);
  return result.rows;
}
const snapshot = (records, extra = {}, view) => rows('snapshot', { records, as_of: '2025-05-02', ...extra }, view);
const pair = async (left, right) => (await rows('reconcile', { left, right }))[0];

test('issuer, security and listing identity survive renames, re-use and dual listings', async () => {
  const old = { issuer: 'A', security: 'A1', listing: 'X1', market: 'X', symbol: 'CODE', from: '2020-01-01', through: '2022-03-03' };
  const renamed = { ...old, symbol: 'NEW', from: '2022-03-04', through: '2025-12-31' };
  const reused = { ...renamed, issuer: 'B', security: 'B1', listing: 'X2', symbol: 'CODE' };
  const secondClass = { ...renamed, security: 'A2', listing: 'Y1', market: 'Y' };
  const mappings = [old, renamed, reused, secondClass, old];
  const lookup = (symbol, as_of, market) => rows('resolve_listing', { mappings, symbol, as_of, ...(market && { market }) });
  assert.equal((await lookup('CODE', '2022-03-03'))[0].issuer, 'A');
  assert.equal((await lookup('CODE', '2022-03-04'))[0].issuer, 'B');
  assert.equal((await lookup('NEW', '2022-03-04', 'X'))[0].security, 'A1');
  const candidates = await lookup('NEW', '2022-03-04');
  assert.deepEqual(candidates.map(r => [r.status, r.security]), [['ambiguous', 'A1'], ['ambiguous', 'A2']]);
  assert.equal((await lookup('UNKNOWN', '2022-03-04'))[0].status, 'uncovered');
});

test('statement units preserve exact decimals and the original precision across views', async () => {
  assert.equal(statementDecimal('-0.03001', '万元', '元'), '-300.1');
  assert.equal(statementDecimal('-300.1', '元', '万元'), '-0.03001');
  assert.equal(statementDecimal('0.05', '基点', '小数'), '0.000005');
  assert.equal(statementDecimal('-0.0', '元', '万元'), '0');
  assert.throws(() => statementDecimal('1', '股', '万元'));
  assert.throws(() => statementDecimal('1', '秒', '小数'), RangeError);
  assert.throws(() => statementDecimal('1', 'unknown', '小数'), RangeError);
  assert.throws(() => normalizeFact({ ...original, issuer: ' ' }), RangeError);
  assert.throws(() => normalizeFact({ ...original, period: 'invalid' }), RangeError);
  const large = { ...original, raw: '9007199254740993.00010' };
  const [a] = await snapshot([large]);
  const [b] = await snapshot([large], {}, 'compact');
  assert.equal(a.normalized, '90071992547409930001');
  assert.equal(a.input.raw, large.raw);
  assert.equal(b.input.raw, large.raw);
  assert.ok(a.fact_id);
  assert.equal(a.fact_id, b.fact_id);
  assert.equal(a.fact_id, (await snapshot([second]))[0].fact_id);
  assert.notEqual(a.record_id, (await snapshot([second]))[0].record_id);
});

test('inclusive disclosure and observation cutoffs, late correction, idempotence and same-day conflict', async () => {
  const all = [amendment, original, { ...original, observed: '2025-04-04' }];
  assert.equal((await snapshot(all, { as_of: '2025-03-30' }))[0].status, 'uncovered');
  const [first] = await snapshot(all, { as_of: original.filed });
  assert.deepEqual(first.input, original);
  assert.deepEqual(await snapshot(all), await snapshot(all.toReversed()));
  assert.deepEqual((await snapshot(all))[0].input, amendment);
  assert.deepEqual((await snapshot(all, { observed_by: '2025-05-12' }))[0].input, original);
  assert.deepEqual((await snapshot(all, { observed_by: '2025-05-13' }))[0].input, amendment);
  const conflict = await snapshot([...all, { ...amendment, raw: '14' }]);
  assert.deepEqual(conflict.map(r => r.status), ['conflict', 'conflict']);
  assert.equal(new Set(conflict.map(r => r.record_id)).size, 2);
  for (const view of ['compact', 'auto']) {
    const other = await snapshot([{ ...amendment, raw: '14' }, ...all], {}, view);
    assert.deepEqual(other, conflict);
  }
  const { filed, ...undated } = original;
  assert.equal((await snapshot([undated]))[0].status, 'uncovered');
  const { observed, ...unseen } = original;
  assert.equal((await snapshot([unseen], { observed_by: '2025-06-01' }))[0].status, 'uncovered');
});

test('missing, undisclosed and uncovered states do not compare equal to zero', async () => {
  const { raw, ...meta } = original;
  const zero = { ...original, raw: '0.00' };
  for (const state of ['missing', 'undisclosed', 'uncovered']) {
    const row = { ...meta, state };
    assert.equal((await snapshot([row]))[0].status, state);
    assert.equal((await pair(row, zero)).status, 'insufficient');
  }
  assert.equal((await snapshot([zero]))[0].normalized, '0');
});

test('snapshot verification pins the evidence and cutoff, not array order, future filings or a cache', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('no retrieval during replay'));
  const extra = { observed_by: '2025-05-12', coverage: [
    { source: 'one', from: '2025-04-01', through: '2025-05-01', issues: ['observation_gap', 'partial_page'] },
    { source: 'two', issues: ['latest_only', 'archive_gap'] },
  ] };
  const [first] = await snapshot([original, second, amendment], extra);
  assert.equal(first.coverage.axis, 'observed');
  assert.equal(first.coverage.replayability, 'supplied_rows_only');
  assert.equal(first.coverage.sources[0].inRange, false);
  assert.equal(first.coverage.sources[1].inRange, null);
  assert.equal(first.coverage.selected, 2);
  const pin = { ...extra, expected_snapshot_id: first.snapshot_id };
  const again = await snapshot([second, original, original], { ...pin, coverage: extra.coverage.toReversed() });
  assert.equal(again[0].snapshot_id, first.snapshot_id);
  assert.equal((await snapshot([original, second, amendment], extra, 'compact'))[0].snapshot_id, first.snapshot_id);
  for (const edit of [{ records: [original] }, { records: [original, { ...second, raw: '123400.0' }] },
    { observed_by: '2025-05-13' }, { coverage: [] }, { records: [original, { ...second, observed: '2025-04-04' }] }]) {
    const result = await callOpen('fundamentals.snapshot', { records: [original, second], as_of: '2025-05-02', ...pin, ...edit });
    assert.equal(result.isError, true);
    assert.match(result.text, /快照不匹配/);
  }
});

test('gaps stay explicit with empty, reference-only, expired and undated inputs', async () => {
  const coverage = [{ source: 'one', issues: ['reference_only'], ref: 'page3' },
    { source: 'two', issues: ['access_expired'] }];
  const [empty] = await snapshot([], { coverage });
  assert.equal(empty.status, 'uncovered');
  assert.equal(empty.coverage.replayability, 'unavailable');
  assert.equal((await snapshot([]))[0].coverage.replayability, 'no_visible_rows');
  const { filed, ...undated } = original;
  assert.equal((await snapshot([undated]))[0].coverage.undated, 1);
  for (const extra of [{ coverage, records: [second] }, { coverage, expected_snapshot_id: empty.snapshot_id },
    { coverage: [{ source: 'one', issues: ['reference_only'] }] }, { coverage: coverage.concat(coverage) },
    { coverage: [{ source: 'one', from: '2025-03-01', through: '2024-01-01' }] }]) {
    assert.equal((await callOpen('fundamentals.snapshot', { as_of: filed, records: [], ...extra })).isError, true);
  }
});

test('compact multi-issuer comparison never drops currency or the normalized value', async () => {
  const other = { ...original, issuer: 'issuer:2', concept: 'revenue', raw: '42.3', currency: 'USD' };
  const compact = await snapshot([original, other], {}, 'compact');
  assert.deepEqual(compact, await snapshot([other, original]));
  assert.deepEqual(compact.map(r => [r.currency, r.normalized]).sort(), [['CNY', '123400'], ['USD', '423000']]);
});

test('comparison rejects false matches; the same original feed is not corroboration', async () => {
  const equal = await pair(original, second);
  assert.equal(equal.status, 'equal');
  assert.match(equal.reason, /不构成独立验证/);
  assert.equal(equal.delta, '0');
  const changed = { ...second, raw: '123399.9999999999999999999' };
  assert.equal((await pair(original, changed)).delta, '0.0000000000000000001');
  assert.equal((await pair(changed, original)).delta, '-0.0000000000000000001');
  for (const edit of [
    { currency: 'USD' }, { concept: 'operating_profit' }, { issuer: 'issuer:2' }, { standard: 'IFRS' },
    { scope: 'standalone' }, { attribution: 'owners' }, { version: 'amended' },
    { period: 'quarter', start: '2024-10-01' }, { start: '2024-01-02' },
    { unit: '元/股', security: 'ordinary' }, { filed: '2025-03-30' },
  ]) {
    const other = { ...second, ...edit };
    for (const args of [[original, other], [other, original]]) {
      const r = await pair(...args);
      assert.equal(r.status, 'incomparable');
      assert.equal(r.delta, undefined);
    }
  }
  const { version, ...unversioned } = original;
  assert.equal((await pair(unversioned, second)).status, 'unverified');
});

test('date and nested input validation fail closed', async () => {
  assert.ok(isIsoDay('2024-02-29'));
  assert.ok(!visibleOn('2025-02-29', '2025-03-02'));
  for (const edit of [
    { observed: '2025-01-01' }, { raw: '1e50' }, { raw: 0 }, { state: 'missing' },
    { period: 'instant' }, { unit: '元/股' }, { unit: '股' }, { unexpected: 'ignore' },
    { filed: '2025-02-29' }, { currency: '' },
  ]) {
    const r = await callOpen('fundamentals.reconcile', { left: { ...original, ...edit }, right: second });
    assert.ok(r.isError, JSON.stringify(edit));
  }
});

test('the local analysis catalog is discoverable, opt-out and does not call external feeds', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected request'));
  const found = await runWithRequestContext({}, () => dispatchTool('data_api_search', { query: '财报对账' }));
  assert.match(found.content[0].text, /fundamentals\.reconcile/);
  await pair(original, second);
  const hidden = await runWithRequestContext({ disabled: 'fundamentals' }, () => dispatchTool('data_api_call',
    { name: 'fundamentals.snapshot', arguments: { records: [original], as_of: original.filed } }));
  assert.equal(hidden.isError, true);
});
