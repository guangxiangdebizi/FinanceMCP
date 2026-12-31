import assert from 'node:assert/strict';
import test from 'node:test';
import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool, getAvailableToolList } from '../../build/dispatch.js';

const name = 'assetfeed.crowd_attention';
const KEY = 'test-assetfeed-key';
const scope = { assetfeedApiKey: KEY };
const invoke = (tool, args, credentials = scope) => runWithRequestContext(credentials, () => dispatchTool(tool, args));
const call = (args = { symbol: 'nvda' }) => invoke('data_api_call', { name, arguments: args, view: 'full' });

// Seven points that end the day before yesterday, one of them empty.
const DATES = [8, 7, 6, 5, 4, 3, 2].map(n => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10));
const VALUES = { mentions: [10, 20, 30, null, 40, 50, 60], index: [40, 50, 60, null, 50, 60, 70] };
const answer = url => Response.json({
  success: true,
  data: { series: DATES.map((date, i) => ({ date, value: VALUES[new URL(url).searchParams.get('kind')][i] })) },
});

test('seven delayed days become one table, with the key only in the header', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async url => answer(url));
  const result = await call();
  const table = result.structuredContent.tables[0];
  assert.equal(table.rows.length, 6);
  assert.match(result.content[0].text, /AssetFeed/);
  assert.match(result.content[0].text, new RegExp(DATES.at(-1)));
  assert.ok(!result.content[0].text.includes(KEY));

  const urls = mock.mock.calls.map(({ arguments: [url] }) => new URL(url));
  assert.deepEqual(urls.map(url => Object.fromEntries(url.searchParams)), ['mentions', 'index'].map(
    kind => ({ class: 'stock', identifier: 'NVDA', kind, days: '7' }),
  ));
  for (const { arguments: [url, options] } of mock.mock.calls) {
    assert.ok(!String(url).includes(KEY));
    assert.equal(options.headers.Authorization, `Bearer ${KEY}`);
    assert.equal(options.redirect, 'error');
  }
});

test('answers are not shared between calls or keys', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async url => answer(url));
  await call();
  await invoke('data_api_call', { name, arguments: { symbol: 'NVDA' } }, { assetfeedApiKey: 'another-key' });
  assert.equal(mock.mock.calls.length, 4);
});

test('refusals are explained without the key, and stop after one request', async t => {
  for (const [status, message] of [[401, '拒绝了 API key'], [402, '额度'], [403, '减小 days'], [422, '没有这个标的'], [429, '过于频繁']]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => new Response('', { status }));
    const result = await call();
    assert.equal(result.isError, true, String(status));
    assert.match(result.content[0].text, new RegExp(message), String(status));
    assert.ok(!result.content[0].text.includes(KEY));
    assert.equal(mock.mock.calls.length, 1);
    mock.mock.restore();
  }
});

test('an empty series and a malformed body are errors, not zeros', async t => {
  for (const body of [{ success: true, data: { series: [] } }, { success: false }]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(body));
    assert.equal((await call()).isError, true);
    mock.mock.restore();
  }
});

test('bad arguments never reach the API', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async url => answer(url));
  for (const args of [{}, { symbol: 'NV DA' }, { symbol: 'NVDA', days: 8 }, { symbol: 'NVDA', asset_class: 'bond' }]) {
    assert.equal((await call(args)).isError, true, JSON.stringify(args));
  }
  assert.equal(mock.mock.calls.length, 0);
});

test('without a key the entry is neither searchable nor callable, and the tool list is unchanged', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async url => answer(url));
  const found = await invoke('data_api_search', { query: '提及量 情绪' }, scope);
  assert.match(found.content[0].text, /assetfeed\.crowd_attention/);
  const hidden = await invoke('data_api_search', { query: '提及量 情绪' }, {});
  assert.ok(!hidden.content[0].text.includes(name));
  assert.equal((await invoke('data_api_call', { name, arguments: { symbol: 'NVDA' } }, {})).isError, true);
  assert.equal(mock.mock.calls.length, 0);

  const names = credentials => runWithRequestContext(credentials, async () => getAvailableToolList().map(tool => tool.name));
  const withoutKey = await names({});
  assert.deepEqual(await names(scope), withoutKey);
  // A source with its own tools still narrows the list, with or without the AssetFeed key.
  assert.deepEqual(await names({ ...scope, twinglyApiKey: 't' }), await names({ twinglyApiKey: 't' }));
});

// The cases below follow https://assetfeed.com/docs/market-data as read on 2026-12-31.
test('identifiers are sent the way each asset class documents them', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async url => answer(url));
  for (const [asset_class, symbol, sent] of [
    ['crypto', 'Bitcoin', 'bitcoin'],
    ['crypto', 'basic-attention-token', 'basic-attention-token'],
    ['commodity', 'gold', 'gold'],
    ['forex', 'eur/usd', 'EUR-USD'],
    ['etf', 'spy', 'SPY'],
    ['stock', 'brk.b', 'BRK.B'],
  ]) {
    const start = mock.mock.calls.length;
    assert.ok(!(await call({ symbol, asset_class })).isError, symbol);
    assert.equal(new URL(mock.mock.calls[start].arguments[0]).searchParams.get('identifier'), sent);
  }
});

test('spent credits are told apart from too many requests', async t => {
  const refuse = error => t.mock.method(globalThis, 'fetch', async () => Response.json({ success: false, error }, { status: 429 }));
  let mock = refuse({ code: 'credits_exhausted', message: `spent ${KEY}`, resets_at: '2027-01-01T00:00:00Z' });
  const spent = (await call()).content[0].text;
  assert.match(spent, /额度已用完.*2027-01-01/);
  assert.ok(!spent.includes(KEY));
  mock.mock.restore();
  mock = refuse({ code: 'rate_limited', resets_at: 'soon' });
  const busy = (await call()).content[0].text;
  assert.match(busy, /过于频繁/);
  assert.doesNotMatch(busy, /额度|soon/);
});

test('an asset without an index keeps its mention counts', async t => {
  t.mock.method(globalThis, 'fetch', async url => (new URL(url).searchParams.get('kind') === 'index'
    ? Response.json({ success: false, error: { code: 'no_data' } }, { status: 422 })
    : answer(url)));
  const result = await call();
  assert.ok(!result.isError);
  const { rows } = result.structuredContent.tables[0];
  assert.equal(rows.length, 6);
  assert.ok(rows.every(row => row.sentiment == null));
  assert.match(result.content[0].text, /没有这个标的的情绪指数/);
});
