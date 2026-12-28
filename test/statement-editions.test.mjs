import assert from 'node:assert/strict';
import test from 'node:test';
import { callOpen } from './helpers/open-sources.mjs';
import { statementSummary } from '../scripts/eval-statements.mjs';

// Public issuer PDFs, transcribed at printed precision. No vendor responses.
const root = 'https://static.cninfo.com.cn/finalpage/';
const period = { issuer: '300277.SZ', start: '2024-01-01', end: '2024-03-31', period: 'ytd' };
const original = {
  ...period, source: 'issuer', origin: '300277.SZ', currency: 'CNY', unit: '元', scope: 'consolidated',
  concept: 'revenue', attribution: 'group', standard: 'CAS', version: '2024-032', filed: '2024-04-25',
  state: 'reported', raw: '29286846.25', filing_kind: 'formal', ref: root + '2024-04-25/1219791574.PDF#page=8',
};
const correction = {
  ...original, version: '2024-053', filed: '2024-08-02', raw: '28841947.57', filing_kind: 'correction',
  ref: root + '2024-08-02/1220778998.PDF#page=14',
};
const first = { source: 'issuer', records: [correction, original] };
const empty = { source: 'none', records: [] };
async function rows(extra = {}, view) {
  const result = await callOpen('fundamentals.audit', {
    ...period, as_of: '2024-08-02', concepts: ['revenue'], left: first, right: empty, ...extra,
  }, view);
  assert.equal(result.isError, false, result.text);
  return result.rows;
}

test('CNINFO 300277.SZ Q1 2024: correction effective on publication, not board approval or fiscal period end', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('offline evidence replay only'));
  for (const [as_of, expected] of [
    ['2024-04-24', undefined], ['2024-04-25', original], ['2024-08-01', original], ['2024-08-02', correction],
  ]) {
    const [row] = await rows({ as_of });
    assert.equal(row.left[0]?.normalized, expected?.raw);
    assert.equal(row.coverage.left.edition.version, expected?.version);
    if (as_of < correction.filed) assert.doesNotMatch(JSON.stringify(row), /28841947|2024-053|1220778998/);
    assert.equal(row.coverage.comparable, 0);
  }
  assert.equal((await rows({ selection: 'first' }))[0].left[0].normalized, original.raw);
  const [revised] = await rows({ selection: 'latest' });
  assert.equal(revised.left[0].fact.ref, correction.ref);
  assert.deepEqual(revised, (await rows({ left: { ...first, records: [original, correction] } }, 'compact'))[0]);
});

test('CNINFO 300750.SZ: Q1 2024 revenue and the following comparative agree at published precision, not independent feeds', async () => {
  const issuer = '300750.SZ';
  const current = { ...original, issuer, origin: issuer, version: '2024-027', filed: '2024-04-16',
    unit: '万元', rounding_step: '0.01', raw: '7977077.86', ref: root + '2024-04-16/1219619642.PDF#page=1' };
  const prior = { ...current, source: 'comparative', version: '2025-034', filing_kind: 'comparative', filed: '2025-04-15',
    unit: '千元', rounding_step: '1', raw: '79770779', ref: root + '2025-04-15/1223094849.PDF#page=1' };
  const [row] = await rows({ issuer, as_of: prior.filed, left: { source: current.source, records: [current] },
    right: { source: prior.source, records: [prior] } });
  assert.equal(row.status, 'incomparable'); // Different editions remain different.
  assert.equal(row.coverage.distinct_origins_declared, 0);
  assert.equal(row.left[0].normalized, '79770778600');
  assert.equal(row.right[0].normalized, '79770779000');
  assert.equal(row.left[0].radius, '50');
  assert.equal(row.right[0].radius, '500');
  assert.ok(BigInt(row.left[0].normalized) + 50n >= BigInt(row.right[0].normalized) - 500n);
});

test('private export summaries retain denominators and drop identifiers, refs, values and source names', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('offline evidence replay only'));
  const copy = { ...correction, source: 'transcription', unit: '万元', raw: '2884.19', rounding_step: '0.01',
    ref: root + '2024-08-02/1220778998.PDF#page=4' };
  const request = { ...period, concepts: ['revenue', 'total_revenue'], left: first, as_of: correction.filed,
    right: { source: copy.source, records: [copy] } };
  const report = await statementSummary(request);
  assert.deepEqual([report.expected, report.comparable, report.insufficient, report.rounding_overlap], [2, 1, 1, 1]);
  assert.equal(report.left.absent, 1);
  assert.equal(report.right.reported, 1);
  assert.equal(report.independence_verified, false);
  assert.equal(report.distinct_origins_declared, 0);
  assert.doesNotMatch(JSON.stringify(report), /300277|2884|cninfo|transcription|issuer|2024-053/);
  const before = await statementSummary({ ...request, left: { ...first, records: [original] } });
  assert.equal(before.incomparable, 1);
  assert.equal(before.comparable, 0);
});

test('incomplete, ambiguous and latest-only histories are not substituted; flash and forecast records cannot win', async () => {
  const omit = name => Object.fromEntries(Object.entries(correction).filter(([key]) => key !== name));
  for (const [edit, reason] of [
    [{ partial_page: true }, 'partial_page'], [{ latest_only: true }, 'latest_only'],
    [{ records: [original, omit('filed')] }, 'unknown_filing_day'],
    [{ records: [original, omit('version')] }, 'unknown_edition'],
    [{ records: [original, omit('filing_kind')] }, 'unknown_edition'],
    [{ records: [original, { ...correction, filed: original.filed }] }, 'same_day_conflict'],
  ]) {
    const [row] = await rows({ left: { ...first, ...edit } });
    assert.equal(row.coverage.left.edition.reason, reason);
    assert.deepEqual(row.left, []);
  }
  const missing = await rows({ selection: 'first', left: { ...first, records: [correction] } });
  assert.equal(missing[0].coverage.left.edition.reason, 'original_not_covered');
  const preview = ['flash', 'forecast'].map(filing_kind => ({ ...correction, filing_kind }));
  const [selected] = await rows({ left: { ...first, records: [...preview, original] } });
  assert.equal(selected.left[0].normalized, original.raw);
  assert.equal(selected.coverage.left.edition.omitted.preview, 2);
  const [absent] = await rows({ left: { ...first, records: [original, { ...correction, concept: 'total_revenue' }] } });
  assert.deepEqual(absent.left, []); // Do not splice release A into release B.
  assert.equal(absent.coverage.left.reported, 0);
});

test('synthetic YTD: select both editions first, subtract only comparable additive flows and preserve prior provenance', async () => {
  const q1 = { ...original, issuer: 'synthetic', origin: 'sim', raw: '110.75', ref: 'q1' };
  const restated = { ...q1, filed: '2024-07-01', version: 'B', ref: 'revised', filing_kind: 'correction', raw: '115.01' };
  const half = { ...q1, end: '2024-06-30', version: 'H1', filed: '2024-07-31', ref: 'h1', raw: '120.12' };
  const quarter = async (prior, current = half, extra = {}) => {
    const [row] = await rows({ issuer: q1.issuer, end: current.end, concepts: [current.concept], calendar_quarter: true,
      left: { ...first, records: [current, ...prior] }, ...extra });
    return row.quarter.left;
  };
  const result = await quarter([q1, restated]);
  assert.equal(result.value, '5.11');
  assert.equal(result.prior[0].fact.ref, 'revised');
  assert.equal(result.start, '2024-04-01');
  assert.equal(result.available_on, half.filed);
  assert.equal((await quarter([q1, restated], half, { selection: 'first' })).value, '9.37');
  assert.equal((await quarter([q1], half, { as_of: '2024-07-30' })).value, undefined);
  assert.equal((await quarter([], q1)).value, q1.raw);
  assert.equal((await quarter([], { ...q1, rounding_step: '0.01' })).radius, '0.005');
  for (const [previous, current] of [
    [{ ...q1, filing_kind: 'comparative' }, half],
    [q1, { ...half, filing_kind: 'comparative' }],
  ]) {
    const mixed = await quarter([previous], current);
    assert.equal(mixed.status, 'incomparable');
    assert.equal(mixed.reason, 'comparative_basis_changed');
    assert.equal(mixed.value, undefined);
  }
  assert.equal((await quarter([])).reason, 'prior_missing_or_duplicate');
  assert.equal((await quarter([{ ...q1, currency: 'USD' }])).reason, 'basis_changed');
  assert.equal((await quarter([{ ...q1, filed: '2024-08-01' }])).reason, 'prior_revised_after_current');
  assert.equal((await quarter([q1], { ...half, concept: 'EPS' })).reason, 'non_additive_or_unknown');
});

test('partial pages count visible input separately from selected records and do not disclose future records', async () => {
  const visible = [original, { ...original, concept: 'total_revenue' }];
  const partial = async records => (await rows({ as_of: '2024-05-01', left: { ...first, partial_page: true, records } }))[0];
  const row = await partial(visible);
  assert.equal(row.coverage.left.received, 2);
  assert.equal(row.coverage.left.empty, false);
  assert.equal(row.coverage.left.selected, 0);
  assert.equal(row.coverage.left.edition.reason, 'partial_page');
  assert.deepEqual(await partial([...visible, correction]), row);
});
