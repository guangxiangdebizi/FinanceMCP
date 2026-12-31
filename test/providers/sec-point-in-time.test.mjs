import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { callOpen, stubFetch } from '../helpers/open-sources.mjs';

// Original companyconcept excerpts recorded on 2026-12-26. Synthetic changes below are local to each test.
const recorded = JSON.parse(readFileSync(new URL('../fixtures/open-sources/sec-facts.json', import.meta.url), 'utf8'));
const eps = 'EarningsPerShareDiluted';
const cash = 'NetCashProvidedByUsedInOperatingActivities';
const income = 'NetIncomeLoss';
const query = (company, concept, args, view) => callOpen('secedgar.financial_concept', { company, concept, ...args }, view);
const nvidia = (args, view) => query('1045810', eps, args, view);
const annual = result => result.rows.find(row => row.end === '2024-01-28');

function replay(t, records = recorded) {
  return stubFetch(t, url => {
    const key = /companyconcept\/(.+)\.json$/.exec(url)?.[1];
    assert.ok(key, url);
    return records[key] ? Response.json(records[key], { headers: { 'cache-control': 'no-store' } }) : new Response('', { status: 404 });
  });
}

test('the complete NVDA fixture yields the original EPS until the split-basis figures appear', async t => {
  replay(t);
  const early = await nvidia({ as_of: '2024-02-20' });
  assert.ok(early.rows.length);
  assert.equal(annual(early), undefined);
  const filingDay = await nvidia({ as_of: '2024-02-21' });
  assert.equal(annual(filingDay).value, 11.93);
  const original = await nvidia({ as_of: '2024-02-22' });
  const row = annual(original);
  assert.deepEqual([row.value, row.filed, row.cik, row.tag, row.version, row.as_of],
    [11.93, '2024-02-21', '0001045810', 'us-gaap:EarningsPerShareDiluted', 'latest', '2024-02-22']);
  assert.equal(row.inputs[0].accession, null);
  assert.match(original.text, /日终.*盘中/);
  assert.match(original.text, /不可直接计算同比或与股价拼接/);
  assert.doesNotMatch(original.text, /10:1 拆股|2025-02-26|最新一期只到/);
  const revised = await nvidia({ as_of: '2025-02-27' });
  assert.deepEqual([annual(revised).value, annual(revised).filed], [1.19, '2025-02-26']);
  const first = await nvidia({ as_of: '2025-02-27', version: 'first' });
  assert.equal(annual(first).value, 11.93);
  assert.match(annual(first).basis, /未计入 10:1 拆股/);
  assert.equal(annual(await nvidia({ version: 'first' })).value, 11.93);
  assert.equal(annual(await nvidia({})).value, 1.19);
});

test('a tag switch is only visible after submission; unchanged amounts still retain their own submission dates', async t => {
  replay(t);
  const toyota = args => query('1094517', income, args);
  const gaap = await toyota({ as_of: '2020-06-25' });
  assert.equal(gaap.rows[0].tag, 'us-gaap:NetIncomeLoss');
  assert.doesNotMatch(gaap.text, /ifrs-full|2024-03-31/);
  const ifrs = await toyota({ as_of: '2024-06-25' });
  assert.equal(ifrs.rows[0].tag, 'ifrs-full:ProfitLossAttributableToOwnersOfParent');
  const first = await toyota({ as_of: '2020-06-25', version: 'first' });
  assert.equal(gaap.rows[1].value, first.rows[1].value);
  assert.deepEqual([gaap.rows[1].filed, first.rows[1].filed], ['2020-06-24', '2019-06-21']);
});

test('later restatements, tags, units and undated rows cannot affect an earlier result or any of its hints', async t => {
  const records = structuredClone(recorded);
  replay(t, records);
  const args = { as_of: '2024-02-22' };
  const before = await nvidia(args);
  const record = records['CIK0001045810/us-gaap/' + eps];
  record.entityName = 'New name after cutoff';
  const amendment = { ...record.units['USD/shares'].at(-1), val: 123, filed: '2027-02-23' };
  record.units['USD/shares'].push(amendment, { ...amendment, filed: '2024-02-00' }, { ...amendment, filed: undefined },
    { ...amendment, form: null, val: null });
  record.units['EUR/shares'] = [amendment];
  records['CIK0001045810/ifrs-full/DilutedEarningsLossPerShare'] = { ...record, units: { 'GBP/shares': [amendment] } };
  assert.deepEqual(await nvidia(args), before);
  const unitError = await nvidia({ ...args, unit: 'JPY' });
  assert.ok(unitError.isError);
  assert.doesNotMatch(unitError.text, /EUR|GBP/);
});

test('unrevised AMZN annual report excludes trailing 10-Q periods and the subsequent proxy statement', async t => {
  replay(t);
  const amazon = args => query('1018724', income, args);
  assert.ok((await amazon({ as_of: '2026-02-05' })).isError);
  const exposure = r => r.rows.map(({ end, value, filed, form }) => [end, value, filed, form]);
  const expected = [['2025-12-31', 77_670_000_000, '2026-02-06', '10-K']];
  for (const version of ['first', 'latest']) {
    assert.deepEqual(exposure(await amazon({ as_of: '2026-02-06', version })), expected);
    assert.deepEqual(exposure(await amazon({ as_of: '2026-11-01', version })), expected);
  }
});

test('future-only facts are indistinguishable from an absent concept at the cutoff', async t => {
  const records = {};
  replay(t, records);
  const before = await nvidia({ as_of: '2010-03-05' });
  assert.ok(before.isError);
  assert.match(before.text, /2010-03-05.*可见/);
  Object.assign(records, recorded);
  assert.deepEqual(await nvidia({ as_of: '2010-03-05' }), before);
});

test('a derived quarter exposes both operands and cannot predate the later one', async t => {
  const records = structuredClone(recorded);
  const rows = records['CIK0000320193/us-gaap/' + cash].units.USD;
  // Synthetic Q1 correction filed after the first half, with distinct accession IDs.
  rows[1].accn = '0000000001-26-000002';
  rows.push({ ...rows[0], filed: '2026-05-04', val: 54_000_000_000, accn: '0000000001-26-000003' });
  replay(t, records);
  const apple = (as_of, view) => query('320193', cash, { period: 'quarterly', as_of }, view);
  const initial = (await apple('2026-05-01')).rows[0];
  assert.deepEqual([initial.value, initial.filed], [28_702_000_000, '2026-05-01']);
  const changed = (await apple('2026-05-05')).rows[0];
  assert.deepEqual([changed.value, changed.filed, changed.method], [28_627_000_000, '2026-05-04', '累计相减']);
  assert.deepEqual(changed.inputs.map(r => [r.role, r.end, r.value, r.filed, r.accession]), [
    ['minuend', '2026-03-28', 82_627_000_000, '2026-05-01', '0000000001-26-000002'],
    ['subtrahend', '2025-12-27', 54_000_000_000, '2026-05-04', '0000000001-26-000003'],
  ]);
  const compact = (await apple('2026-05-05', 'compact')).rows[0];
  assert.deepEqual(compact.inputs, changed.inputs);
  assert.equal(compact.as_of, '2026-05-05');
  const quarterly = await query('320193', eps, { period: 'quarterly', as_of: '2026-11-03' });
  assert.ok(quarterly.rows.length && quarterly.rows.every(row => row.method === '单独申报'));
  assert.ok(!quarterly.rows.some(row => row.end === '2026-09-26'));
});

test('missing amounts may not turn into zero operands in cumulative differences', async t => {
  const records = structuredClone(recorded);
  records['CIK0000320193/us-gaap/' + cash].units.USD[0].val = null;
  replay(t, records);
  const result = await query('320193', cash, { period: 'quarterly', as_of: '2026-05-05' });
  assert.ok(result.isError);
  assert.equal(result.rows.length, 0);
});

test('conflicting same-day filings yield evidence but no number even when used for a difference', async t => {
  const records = structuredClone(recorded);
  const rows = records['CIK0000320193/us-gaap/' + cash].units.USD;
  rows.push({ ...rows[0], val: 99 });
  replay(t, records);
  const args = { period: 'quarterly', as_of: '2026-05-02' };
  const answer = await query('320193', cash, args);
  assert.ok(!answer.isError);
  assert.match(answer.text, /同日申报.*冲突/);
  assert.equal(answer.rows.length, 2);
  assert.ok(answer.rows.every(r => r.value == null && r.method === '同日申报冲突'));
  assert.deepEqual(answer.rows[0].inputs.map(input => input.value), [82_627_000_000, 99, 53_925_000_000]);
  rows.reverse();
  assert.deepEqual(await query('320193', cash, args), answer);
});

test('invalid dates and unsupported version policies stop before ticker lookup', async t => {
  const requests = replay(t);
  for (const as_of of ['', '0000-01-01', '2023-02-29', '2024-2-20', ' 2024-01-01', '2024-01-01T00:00:00Z', 20240101]) {
    const rejected = await query('NVDA', eps, { as_of });
    assert.ok(rejected.isError);
    assert.match(rejected.text, /as_of/);
  }
  assert.ok((await query('NVDA', eps, { version: 'unsafe' })).isError);
  assert.deepEqual(requests, []);
});
