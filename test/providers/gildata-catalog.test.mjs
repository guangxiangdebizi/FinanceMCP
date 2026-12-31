import assert from 'node:assert/strict';
import test from 'node:test';

import { getAvailableToolList } from '../../build/dispatch.js';
import { runWithRequestContext } from '../../build/config.js';
import { CATALOG_TOOLS, executeCatalogTool, listCatalogTools, parseToolProfile } from '../../build/providers/catalogTools.js';
import { createGildataProvider } from '../../build/providers/gildata/index.js';
import { ProviderError } from '../../build/providers/types.js';
import { TtlCache } from '../../build/utils/ttlCache.js';
import { catalogTools, context, empty, responses, startUpstream, toolResult } from '../helpers/gildata.mjs';

const writable = { name: 'DeleteWatchlist', description: '删除自选股', inputSchema: { type: 'object', properties: {} }, annotations: { title: '删除自选股', readOnlyHint: false } };
const unmarked = { name: 'UnmarkedTool', description: '未标注接口', inputSchema: { type: 'object', properties: {} } };
const allTools = [...catalogTools, writable, unmarked];
const noCredential = { credential: () => undefined };

async function setup(t, { answer = () => toolResult(responses.StockDailyQuote), tools = () => allTools, catalog } = {}) {
  const upstream = await startUpstream(t, async (body, call, count) => (body.method === 'tools/list'
    ? { result: { tools: await tools(call, count) } }
    : answer(call, count)));
  const provider = createGildataProvider({ endpoint: upstream.endpoint, catalog });
  const lists = () => upstream.calls.filter(call => call.body.method === 'tools/list').length;
  const run = (tool, args, ctx = context(), profile) => executeCatalogTool({ tool, args }, [provider], () => ctx, profile);
  return { provider, calls: upstream.calls, lists, run };
}

async function errorOf(promise) {
  const error = await promise.then(() => assert.fail('expected a ProviderError'), reason => reason);
  assert(error instanceof ProviderError, String(error?.stack));
  return error;
}

test('the catalog layer adds three tools within 4,000 characters, and only for a configured catalog', async () => {
  const provider = createGildataProvider();
  const tushareOnly = { credential: field => (field === 'tushareToken' ? 'x' : undefined) };
  assert.deepEqual(listCatalogTools([provider], () => context()).map(tool => tool.name), ['data_api_search', 'data_api_describe', 'data_api_call']);
  assert(JSON.stringify(CATALOG_TOOLS).length <= 4000, `${JSON.stringify(CATALOG_TOOLS).length} characters`);

  assert.deepEqual(listCatalogTools([provider], () => tushareOnly), []);
  assert.deepEqual(listCatalogTools([{ ...provider, catalog: undefined }], () => context()), []);
  await runWithRequestContext({ tushareToken: 'x' }, async () => {
    const current = getAvailableToolList();
    assert.equal(JSON.stringify([...current, ...listCatalogTools([provider], () => tushareOnly)]), JSON.stringify(current));
  });
});

test('the tool profile is auto, core or full', async t => {
  const { provider, run, calls } = await setup(t);
  assert.deepEqual([undefined, '', ' FULL ', 'core', 'typo'].map(value => parseToolProfile(value)), ['auto', 'auto', 'full', 'core', 'auto']);
  assert.equal(listCatalogTools([provider], () => context(), 'full').length, 3);
  assert.equal(listCatalogTools([provider], () => noCredential, 'full').length, 0);
  assert.equal(listCatalogTools([provider], () => context(), 'core').length, 0);
  assert.equal((await errorOf(run('data_api_search', { query: '行情' }, context(), 'core'))).kind, 'unsupported');
  assert.equal(calls.length, 0);
});

test('without a credential all three tools refuse a direct call', async t => {
  const { run, calls } = await setup(t);
  for (const [tool, args] of [['data_api_search', { query: '行情' }], ['data_api_describe', { name: 'StockDailyQuote' }], ['data_api_call', { name: 'StockDailyQuote', arguments: {} }]]) {
    assert.equal((await errorOf(run(tool, args, noCredential))).kind, 'not_configured');
  }
  assert.equal(calls.length, 0);
});

test('search, describe and call work end to end', async t => {
  const { run, calls } = await setup(t);
  const { result: found } = await run('data_api_search', { query: 'A股日行情', limit: 3 });
  assert.equal(found.tables[0].rows[0].name, 'StockDailyQuote');
  assert.equal(found.tables[0].rows.length, 3);

  const { result: described } = await run('data_api_describe', { name: 'StockDailyQuote' });
  assert.match(described.text, /restorationStatus/);

  const { provider, result } = await run('data_api_call', { name: 'StockDailyQuote', arguments: { stockObject: ['699999.SH'] } });
  assert.equal(provider.id, 'gildata');
  assert.deepEqual(calls.at(-1).args, { stockObject: ['699999.SH'] });
  const volume = result.tables[0].columns.find(column => column.key === 'turnovervolume');
  assert.deepEqual([volume.label, volume.unit, result.tables[0].rows[0].turnovervolume], ['成交量', '万股', 1234.5678]);
});

test('unmapped results keep upstream units, with the currency column replacing 元', async t => {
  const { run } = await setup(t, { answer: call => toolResult(responses[call.tool]) });
  const { result } = await run('data_api_call', { name: 'AShareLiveQuote', arguments: { keyWord: 'x' } });
  assert.equal(result.tables[0].columns.find(column => column.key === 'totalMV').unit, '亿CNY');
  const { result: recall } = await run('data_api_call', {
    name: 'ParamCandidateRecall',
    arguments: { recall_list: [{ api_name: 'StockDailyQuote', param_name: 'stockObject', keyword: '虚构科技' }] },
  });
  assert.equal(recall.tables[0].rows[0].code, '900001');
});

test('category narrows the search, and an unknown one lists the choices', async t => {
  const { run } = await setup(t);
  const { result } = await run('data_api_search', { query: '日行情', category: '期货期权' });
  assert(result.tables[0].rows.every(row => row.category === '期货期权'));
  assert.match((await errorOf(run('data_api_search', { query: '日行情', category: '不存在' }))).message, /可用分类：.*港股/);
  assert.equal((await errorOf(run('data_api_search', { query: 'zzzz' }))).kind, 'empty');
});

test('only interfaces marked readOnlyHint true can be found, described or called', async t => {
  const { run, calls } = await setup(t);
  for (const name of ['DeleteWatchlist', 'UnmarkedTool', 'NotInCatalog', '__proto__']) {
    assert.equal((await errorOf(run('data_api_describe', { name }))).kind, 'unsupported', name);
    assert.equal((await errorOf(run('data_api_call', { name, arguments: {} }))).kind, 'unsupported', name);
  }
  assert.equal(calls.filter(call => call.body.method === 'tools/call').length, 0);
  const { result } = await run('data_api_search', { query: '删除自选股' }).catch(() => ({ result: { tables: [{ rows: [] }] } }));
  assert(!result.tables[0].rows.some(row => row.name === 'DeleteWatchlist'));
});

test('arguments are checked against the interface schema before anything is sent', async t => {
  const { run, calls } = await setup(t);
  const cases = [
    ['StockDailyQuote', {}, /缺少必填参数 stockObject/],
    ['StockDailyQuote', { stockObject: [] }, /缺少必填参数 stockObject/],
    ['StockDailyQuote', { stockObject: [' '] }, /缺少必填参数 stockObject/],
    ['StockDailyQuote', { stockObject: '699999.SH' }, /stockObject 类型应为 array/],
    ['StockDailyQuote', { stockObject: [1] }, /stockObject\[0\] 类型应为 string/],
    ['StockDailyQuote', { stockObject: ['x'], pageNo: 1.5 }, /pageNo 类型应为 integer/],
    ['StockDailyQuote', { stockObject: ['x'], startDate: '2030-01-01' }, /不存在参数 startDate，可用参数：.*beginDate/],
    ['ParamCandidateRecall', { recall_list: [{ api_name: 'A', keyword: 'B' }] }, /缺少必填参数 recall_list\[0\]\.param_name/],
  ];
  for (const [name, args, pattern] of cases) {
    const error = await errorOf(run('data_api_call', { name, arguments: args }));
    assert.equal(error.kind, 'invalid_input');
    assert.match(error.message, pattern);
  }
  assert.equal((await errorOf(run('data_api_call', { name: 'StockDailyQuote' }))).kind, 'invalid_input');
  assert.equal((await errorOf(run('data_api_search', { query: '行情', limit: 99 }))).kind, 'invalid_input');
  assert.equal(calls.filter(call => call.body.method === 'tools/call').length, 0);
});

test('an empty table from a catalog call is an error with a hint', async t => {
  const { run } = await setup(t, { answer: empty });
  const error = await errorOf(run('data_api_call', { name: 'HKStockDailyQuotes', arguments: { stockObject: ['08999.HK'] } }));
  assert.equal(error.kind, 'empty');
  assert.match(error.message, /ParamCandidateRecall/);
});

test('the catalog is cached per credential, expires, and is shared by concurrent callers', async t => {
  let now = 0;
  const { run, lists } = await setup(t, {
    catalog: { ttlMs: 1000, now: () => now },
    tools: call => (call.headers.authorization === 'Bearer limited' ? [catalogTools[0]] : allTools),
  });
  const search = (token, signal) => run('data_api_search', { query: '港股日行情' }, context(token, signal));
  await Promise.all([search('full'), search('full'), search('full')]);
  assert.equal(lists(), 1);

  assert.equal((await errorOf(run('data_api_describe', { name: 'HKStockDailyQuotes' }, context('limited')))).kind, 'unsupported');
  assert.equal(lists(), 2);
  await search('full');
  assert.equal(lists(), 2);

  now = 1001;
  const cancelled = search('full', AbortSignal.abort());
  const waiting = search('full');
  assert.equal((await errorOf(cancelled)).kind, 'unavailable');
  await waiting;
  assert.equal(lists(), 3, 'one caller giving up does not cancel the shared load');
});

test('a failed load is not cached, and a stale entry is dropped when upstream disagrees', async t => {
  let mode = 'fail';
  const { run, lists } = await setup(t, {
    tools: () => (mode === 'fail' ? 'not a list' : allTools),
    answer: () => ({ error: { code: -32602, message: 'Unknown tool: x' } }),
  });
  const describe = () => run('data_api_describe', { name: 'StockDailyQuote' });
  assert.equal((await errorOf(describe())).kind, 'invalid_response');
  mode = 'ok';
  await describe();
  await describe();
  assert.equal(lists(), 2);
  assert.equal((await errorOf(run('data_api_call', { name: 'StockDailyQuote', arguments: { stockObject: ['x'] } }))).kind, 'unsupported');
  await describe();
  assert.equal(lists(), 3);
});

test('cache keys never contain the token', async t => {
  const seen = [];
  const original = TtlCache.prototype.set;
  TtlCache.prototype.set = function set(key, ...rest) {
    seen.push(key);
    return original.call(this, key, ...rest);
  };
  t.after(() => { TtlCache.prototype.set = original; });
  const token = 'plain-token-value';
  const { provider } = await setup(t, {
    answer: call => (call.tool === 'ParamCandidateRecall'
      ? toolResult(...call.args.recall_list.map(item => ({ keyword: item.keyword, candidates: [{ code: '1', ref_code: '08999.HK', caption: '虚构控股' }] })))
      : toolResult(responses.HKStockDailyQuotes)),
  });
  await provider.catalog.search('行情', { limit: 1 }, context(token));
  await provider.execute({ tool: 'stock_data', args: { code: '08999.HK', market_type: 'hk', end_date: '20300131' } }, context(token));
  assert.equal(seen.length, 2);
  for (const key of seen) {
    assert.match(key, /^[0-9a-f]{64}(\||$)/);
    assert(!key.includes(token));
  }
});

test('the cache is bounded by age, entry count and weight', () => {
  let now = 0;
  const cache = new TtlCache({ ttlMs: 10, maxEntries: 2, maxWeight: 100, now: () => now });
  cache.set('a', 1, 10);
  cache.set('b', 2, 10);
  cache.get('a');
  cache.set('c', 3, 10);
  assert.deepEqual(cache.keys(), ['a', 'c']);
  cache.set('d', 4, 95);
  assert.deepEqual(cache.keys(), ['d']);
  cache.set('e', 5, 101);
  assert.deepEqual([cache.get('e'), cache.weight], [undefined, 95]);
  now = 10;
  assert.equal(cache.get('d'), undefined);
  assert.equal(cache.weight, 0);
});

test('schema detail loads only the top input definition and retains the cached read-only catalog', async t => {
  const { run, calls } = await setup(t);
  const args = { query: 'A股日行情', detail: 'schema', limit: 3 };
  const { result } = await run('data_api_search', args);
  const first = JSON.parse(result.text);
  assert.equal(first.source, 'gildata');
  assert.equal(first.name, 'StockDailyQuote');
  assert.ok(first.inputSchema.properties.restorationStatus);
  assert.ok(first.alternatives.length);
  assert.ok(first.alternatives.every(row => !row.inputSchema));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.method, 'tools/list');
  const { result: summary } = await run('data_api_search', { ...args, detail: 'summary' });
  assert.equal(summary.kind, 'tables');
  assert.ok(!JSON.stringify(summary).includes('inputSchema'));
  assert.equal(calls.length, 1);
});
