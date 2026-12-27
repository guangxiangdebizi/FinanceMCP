import assert from 'node:assert/strict';
import test from 'node:test';

import { runWithRequestContext } from '../build/config.js';
import { dispatchTool, getAvailableToolList } from '../build/dispatch.js';
import { ask, paged, refused } from './helpers/tushare-upstream.mjs';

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
