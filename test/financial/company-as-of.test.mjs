import assert from 'node:assert/strict';
import test from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool, getAvailableToolList } from '../../build/dispatch.js';
import { ask, paged, refused } from '../helpers/tushare-upstream.mjs';

const tool = 'company_performance';
const request = { ts_code: '600000.SH', data_type: 'income_basic', period: '20231231', as_of: '2024-04-30' };
const native = { tushareToken: 'offline' };
const other = { gildataToken: 'offline', qverisApiKey: 'offline' };
const mixed = { ...native, ...other, sourcePriority: ['gildata', 'qveris', 'tushare'] };
const call = (context, args = {}) => runWithRequestContext(context, () => dispatchTool(tool, { ...request, ...args }));

// Synthetic revision pair, not live responses. Both rows refer to the same report period.
const original = {
  ts_code: request.ts_code, end_date: request.period, report_type: '1', comp_type: '2', update_flag: '0',
  ann_date: '20240429', f_ann_date: '20240430', revenue: 1230000, total_assets: 1230000, n_cashflow_act: 1230000,
};
const revised = {
  ...original, f_ann_date: '20240830', update_flag: '1', revenue: 4560000, total_assets: 4560000, n_cashflow_act: 4560000,
};

function upstream(t, pages) {
  const requests = [];
  for (const key of ['log', 'warn', 'error']) t.mock.method(console, key, () => {});
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    if (body.api_name !== 'income') throw new Error('Unexpected alternate provider');
    const page = typeof pages === 'function' ? pages(body.params) : pages;
    if (!Array.isArray(page)) return Response.json(page);
    const fields = body.fields.split(',');
    return Response.json({ code: 0, data: {
      fields, items: page.map(row => fields.map(key => row[key] ?? null)), has_more: page.hasMore ?? false,
    } });
  });
  return requests;
}

test('each formal statement chooses from visible versions before applying latest flags', async () => {
  for (const [kind, api] of [['income', 'income'], ['cashflow', 'cashflow'], ['balance', 'balancesheet']]) {
    for (const detail of ['basic', 'all']) {
      const args = { ...request, data_type: kind + '_' + detail };
      const source = { [api]: [revised, original] };
      for (const [as_of, selected, absent] of [
        ['2024-04-30', '123', '456'], ['2024-08-29', '123', '456'], ['2024-08-30', '456', '123'],
      ]) {
        const result = await ask(tool, { ...args, as_of }, source);
        assert.deepEqual(result.requests[0].params, { ts_code: args.ts_code, period: args.period });
        assert.ok(result.text.includes('| ' + selected + ' |'), result.text);
        assert.ok(!result.text.includes('| ' + absent + ' |'));
        assert.match(result.text, /不保证更正历史完整/);
      }
      const latest = await ask(tool, { ...args, as_of: undefined }, source);
      assert.match(latest.text, /只列最新版本/);
      assert.match(latest.text, /\| 456 \|/);
    }
  }
});

test('the historical contract is only advertised when an eligible provider is enabled', async () => {
  for (const toolProfile of ['lean', 'core', 'full', 'auto']) {
    for (const [context, available] of [[mixed, true], [native, true], [other, false], [{ ...mixed, disabled: 'tushare' }, false]]) {
      const props = await runWithRequestContext({ ...context, toolProfile }, async () =>
        getAvailableToolList().find(item => item.name === tool).inputSchema.properties);
      assert.equal(Boolean(props.as_of), available);
      assert.equal(Boolean(props.source), available);
    }
  }
});

test('explicit source and cutoff cannot be silently dropped, including stale lists and non-statements', async t => {
  const requests = upstream(t, [original]);
  for (const [context, args] of [
    [other, {}], [mixed, { source: 'gildata' }], [mixed, { source: 'qveris' }], [other, { source: 'tushare' }],
    [mixed, { data_type: 'forecast' }], [mixed, { data_type: 'express' }], [mixed, { data_type: 'indicators' }],
  ]) {
    const result = await call(context, args);
    assert.equal(result.structuredContent.status, 'uncovered');
    assert.match(result.content[0].text, /未覆盖.*as_of/);
  }
  assert.equal(requests.length, 0);
  for (const args of [{}, { source: 'tushare' }]) {
    const result = await call(mixed, args);
    assert.equal(result.structuredContent.source, 'tushare');
    assert.equal(result.structuredContent.history.coverage, 'returned_versions_only');
    assert.equal(result.structuredContent.history.filed, '2024-04-30');
  }
  assert.deepEqual(requests.map(body => body.api_name), ['income', 'income']);
});

test('a failed historical query never retries against latest-only providers', async t => {
  const requests = upstream(t, refused);
  const result = await call({ ...mixed, sourcePriority: ['tushare'] });
  assert.equal(result.structuredContent.status, 'failed');
  assert.equal(requests.length, 1);
});

test('invalid cutoff, missing period or multiple codes fail before I/O', async t => {
  const requests = upstream(t, []);
  for (const args of [
    ...['', null, '2024-02-31', '20240430', '2024-04-30T00:00:00Z', 20240430].map(as_of => ({ as_of })),
    { period: undefined }, { ts_code: '600000.SH,600519.SH' },
  ]) {
    const result = await call(mixed, args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /as_of/);
  }
  assert.equal(requests.length, 0);
});

test('before disclosure, invalid evidence, truncation and unresolved ties give no historical figures', async t => {
  const cases = {
    empty: [],
    future: [revised],
    missingDate: [{ ...original, f_ann_date: null }],
    invalidDate: [{ ...original, f_ann_date: '20240231' }],
    malformedDate: [{ ...original, f_ann_date: ['20240430'] }],
    missingType: [original, { ...revised, report_type: null }],
    conflictingDates: [{ ...original, ann_date: '20240501' }],
    sameDayTie: [original, { ...revised, f_ann_date: original.f_ann_date }],
    unrelated: [{ ...original, end_date: '20221231' }, { ...original, ts_code: '600519.SH' }, { ...original, report_type: '6' }],
    incomplete: params => params.offset ? refused : Object.assign([original], { hasMore: true }),
  };
  for (const [name, rows] of Object.entries(cases)) {
    await t.test(name, async inner => {
      upstream(inner, rows);
      const result = await call(native);
      assert.equal(result.structuredContent.status, 'uncovered');
      assert.equal(result.structuredContent.history.coverage, 'uncovered');
      assert.doesNotMatch(result.content[0].text, /\| (123|456) \||20240830/);
    });
  }
});

test('late announcements, duplicate flags and unrelated filings do not change a prior answer across pages', async t => {
  const requests = upstream(t, paged([revised, original, { ...original, update_flag: '1' }, { ...revised, end_date: '20221231' }], 1));
  const before = await call(native, { as_of: '2024-04-29' });
  assert.equal(before.structuredContent.status, 'uncovered');
  const onDay = await call(native);
  assert.equal(onDay.structuredContent.status, 'data');
  assert.equal(onDay.structuredContent.history.filed, '2024-04-30');
  assert.doesNotMatch(onDay.content[0].text, /20240830|20221231/);
  assert.deepEqual(requests.map(body => body.params.offset), [undefined, 1, 2, 3, undefined, 1, 2, 3]);
});

test('a retained pre-adjustment row requires a dated replacement; no future labels or values leak', async t => {
  let rows = [{ ...original, report_type: '5' }, revised];
  upstream(t, () => rows);
  const before = await call(native);
  assert.equal(before.structuredContent.history.filing_kind, 'formal');
  assert.match(before.content[0].text, /\| 123 \|/);
  assert.doesNotMatch(JSON.stringify(before), /调整前|20240830|2024-08-30|\| 456 \|/);
  rows = [original];
  assert.deepEqual(await call(native), before);
  rows = [{ ...original, report_type: 5 }];
  assert.equal((await call(native)).structuredContent.status, 'uncovered');
  rows.push({ ...revised, report_type: 4, f_ann_date: '20250430', ann_date: '20250501' });
  const after = await call(native, { as_of: '2025-05-01' });
  assert.equal(after.structuredContent.history.filing_kind, 'comparative');
  assert.equal(after.structuredContent.history.available_on, '2025-05-01');
  assert.match(after.content[0].text, /\| 456 \|/);
  assert.match(after.content[0].text, /不一定为会计差错更正/);
  rows = [original, { ...revised, report_type: 4, f_ann_date: '20231101' }];
  assert.equal((await call(native)).structuredContent.status, 'uncovered');
});

test('expanded historical queries are operator opt-in, filter each type and fail closed on incomplete evidence', async t => {
  const key = 'FINANCE_TUSHARE_STATEMENT_HISTORY';
  const saved = process.env[key];
  t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  process.env[key] = '1';
  const pages = { 1: [revised], 4: [], 5: [{ ...original, report_type: '5' }] };
  const requests = upstream(t, params => pages[params.report_type ?? '1']);
  const result = await call(mixed);
  assert.equal(result.structuredContent.history.available_on, '2024-04-30');
  assert.deepEqual(requests.map(r => r.params.report_type), ['1', '4', '5']);
  assert.match(result.content[0].text, /\| 123 \|/);
  const latest = await call(native, { as_of: undefined });
  assert.equal(requests.length, 4);
  assert.equal(requests.at(-1).params.report_type, undefined);
  assert.match(latest.content[0].text, /\| 456 \|/);
  pages[4] = [original];
  assert.equal((await call(mixed)).structuredContent.status, 'uncovered');
  pages[4] = refused;
  assert.equal((await call(mixed)).structuredContent.status, 'failed');
  assert.ok(requests.every(r => r.api_name === 'income'));
});

test('a later comparative cannot be available before the corresponding period ends next year', async t => {
  let published = '20240105';
  const period = '20230930';
  upstream(t, () => [{ ...original, end_date: period, report_type: '4', ann_date: published, f_ann_date: published }]);
  const early = await call(native, { period, as_of: '2024-01-06' });
  assert.equal(early.structuredContent.status, 'uncovered');
  published = '20240929';
  assert.equal((await call(native, { period, as_of: '2024-09-30' })).structuredContent.status, 'uncovered');
  published = '20240930';
  const onDay = await call(native, { period, as_of: '2024-09-30' });
  assert.equal(onDay.structuredContent.status, 'data');
  assert.equal(onDay.structuredContent.history.filing_kind, 'comparative');
});

test('metadata and unusable figures do not produce data or fall back to older figures; zero counts', async t => {
  let revenue = null;
  upstream(t, () => [original, { ...revised, revenue }]);
  for (const data_type of ['income_basic', 'income_all']) {
    const args = { as_of: '2024-08-30', data_type };
    for (revenue of [null, ' ', 'N/A', false]) {
      const result = await call(mixed, args);
      assert.equal(result.structuredContent.status, 'uncovered');
      assert.equal(result.structuredContent.history.coverage, 'uncovered');
      assert.doesNotMatch(result.content[0].text, /\| 123 \|/);
    }
    for (revenue of [0, '0.00']) {
      const zero = await call(mixed, args);
      assert.equal(zero.structuredContent.status, 'data');
      assert.equal(zero.structuredContent.history.filed, '2024-08-30');
    }
  }
});
