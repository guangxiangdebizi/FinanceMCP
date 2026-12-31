import assert from 'node:assert/strict';
import test from 'node:test';
import { callOpen } from '../helpers/open-sources.mjs';

// NVIDIA FY2025 10-K, p.54, millions of USD. The second encoding is NOT a second source.
const filing = 'https://www.sec.gov/Archives/edgar/data/1045810/000104581025000023/nvda-20250126.htm';
const period = { issuer: 'CIK1045810', period: 'instant', end: '2025-01-26' };
const reported = (concept, raw) => ({
  ...period, concept, raw, state: 'reported', unit: '百万元', currency: 'USD', scope: 'consolidated',
  standard: 'US-GAAP', attribution: 'group', source: 'annual', origin: 'issuer', version: '10-K',
  ref: filing + '#p54:' + concept, filed: '2025-02-26',
});
const left = { source: 'annual', records: [reported('assets', '111601'), reported('liabilities', '32274'), reported('equity', '79327')] };
const right = { source: 'copy', records: left.records.map(r => ({ ...r, source: 'copy', raw: r.raw + '000000', unit: '元' })) };
const query = { ...period, concepts: ['assets'], balance_sheet: true, left, right };
const call = (extra = {}, view) => callOpen('fundamentals.audit', { ...query, ...extra }, view);
async function audit(extra, view) {
  const result = await call(extra, view);
  assert.equal(result.isError, false, result.text);
  return result.rows;
}

test('one filing, two scales: ties out without counting a re-encoding as corroboration', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('must not fetch a statement'));
  const rows = await audit();
  assert.deepEqual(rows, await audit({}, 'compact'));
  const { coverage, left: [first] } = rows[0];
  assert.equal(first.normalized, '111601000000');
  assert.equal(first.fact.ref, filing + '#p54:assets');
  assert.equal(coverage.comparable, 3);
  assert.equal(coverage.equal, 3);
  assert.equal(coverage.distinct_origins_declared, 0);
  assert.equal(coverage.left.balance.delta, '0');
  assert.equal(coverage.right.balance.status, 'equal');
});

test('missing, partial, duplicate and off-period data are not silently selected, added or zeroed', async () => {
  const [asset, debt, equity] = left.records;
  const { raw, ...meta } = debt;
  const records = [asset, asset, { ...meta, state: 'undisclosed' }, { ...equity, end: '2024-01-28' }, reported('liabilities_and_equity', raw)];
  const rows = await audit({ left: { ...left, records, partial_page: true }, right: { ...right, records: [] } });
  assert.deepEqual(rows.map(r => r.status), ['duplicate', 'insufficient', 'insufficient']);
  const { coverage: c } = rows[0];
  assert.deepEqual([c.expected, c.comparable, c.duplicate, c.insufficient], [3, 0, 1, 2]);
  assert.ok(c.left.partial_page && c.right.empty);
  assert.deepEqual(c.left.missing, ['liabilities']);
  assert.deepEqual(c.left.absent, ['equity']);
  assert.deepEqual(c.left.excluded.map(e => e.reason), ['end', 'not_requested']);
  assert.equal(c.left.balance.status, 'insufficient');
  assert.equal(c.right.balance.delta, undefined);
});

test('source reversal preserves diagnostics, sign and exact precision even beyond safe integers', async () => {
  const edited = { ...right, records: right.records.map((r, i) => i ? r : { ...r, raw: '111601000000.00000000001' }) };
  for (const [a, b, sign] of [[left, edited, '-'], [edited, left, '']]) {
    const [first] = await audit({ left: a, right: b });
    assert.equal(first.delta, sign + '0.00000000001');
    assert.equal(first.coverage.different, 1);
    assert.equal(first.coverage.comparable, 3);
    assert.equal(first.coverage[sign ? 'right' : 'left'].balance.status, 'different');
  }
  for (const edit of [{ version: 'revised' }, { currency: 'CNY' }, { attribution: 'owners' }, { scope: 'standalone' }]) {
    const rows = await audit({ left: { ...left, records: left.records.map(r => r.concept === 'equity' ? { ...r, ...edit } : r) } });
    assert.equal(rows[2].status, 'incomparable');
    assert.equal(rows[2].coverage.left.balance.status, 'incomparable');
  }
});

test('declared rounding intervals: touching is overlap, not equality; inconsistent precision is rejected', async () => {
  const probe = (a, b) => ({ balance_sheet: false,
    left: { ...left, records: [{ ...reported('assets', '-1.20'), unit: '万元', rounding_step: '0.01', ...a }] },
    right: { ...right, records: [{ ...right.records[0], raw: '-12050', ...b }] },
  });
  const [touch] = await audit(probe());
  assert.deepEqual([touch.delta, touch.tolerance, touch.status], ['50', '50', 'rounding_overlap']);
  assert.equal((await audit(probe({}, { raw: '-12050.0001' })))[0].status, 'different');
  assert.equal((await audit(probe({}, { raw: '-12050.005', rounding_step: '0.001' })))[0].status, 'different');
  for (const edit of [{ raw: '-1.201' }, { rounding_step: '0' }, { rounding_step: '3' }, { source: 'foreign' }]) {
    assert.equal((await call(probe(edit))).isError, true);
  }
  assert.equal((await call({ concepts: ['assets', 'assets'] })).isError, true);
});
