import assert from 'node:assert/strict';
import test from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { stubFetch } from '../helpers/open-sources.mjs';

const symbol = { name: 'symbol', type: 'string', required: true };
const limit = { name: 'limit', type: 'integer' };
const rows = { data: [{ symbol: 'AAPL', date: '2025-12-31', revenue: 100 }] };

/** Search, inspect, probe and execute as Qveris answers them. `calls` collects what was executed. */
function qveris(t, candidates, { inspected = candidates, result = rows } = {}) {
  const calls = [];
  stubFetch(t, (url, _count, init) => {
    const { pathname, searchParams, hostname } = new URL(url);
    if (hostname.includes('binance')) return [[Date.UTC(2026, 11, 24), '47067.7', '49964.8', '46889.6', '49212.9', '30220.4', Date.UTC(2026, 11, 25) - 1, '1', 1, '1', '1', '0']];
    if (pathname.endsWith('/search')) return { search_id: 's', total: candidates.length, results: candidates };
    if (pathname.endsWith('/tools/by-ids')) return { search_id: 's', total: inspected.length, results: inspected };
    if (pathname.endsWith('/tools/probe')) return { schema: { valid: true }, quote: {} };
    calls.push({ tool: searchParams.get('tool_id'), ...JSON.parse(init.body).parameters });
    return { execution_id: 'e', success: true, result, cost: 1, remaining_credits: 9 };
  });
  return calls;
}

async function invoke(tool, args) {
  const result = await runWithRequestContext({ qverisApiKey: 'test' }, () => dispatchTool(tool, args));
  return { isError: result.isError === true, text: result.content[0].text };
}

test('the most relevant interface is called, not the cheapest one', async t => {
  const constituents = { tool_id: 'x.index.constituents.v1', name: 'Index constituents', params: [symbol, limit], expected_cost: '5' };
  const logo = { tool_id: 'x.company.logo.v1', name: 'Company logo image', params: [symbol], expected_cost: '0.1' };
  // The inspect answer may come in any order; the search order decides.
  const calls = qveris(t, [constituents, logo], { inspected: [logo, constituents] });
  await invoke('csi_index_constituents', { index_code: '000300.SH' });
  assert.deepEqual(calls, [{ tool: 'x.index.constituents.v1', symbol: '000300.SH', limit: 500 }]);
});

test('filters the interface cannot take are named', async t => {
  const income = { tool_id: 'x.income.v1', name: 'Income statement', params: [symbol, limit] };
  const range = { ts_code: 'AAPL', data_type: 'income', start_date: '20190101', end_date: '20191231' };
  qveris(t, [income]);
  assert.match((await invoke('company_performance_us', range)).text, /所选接口不能按日期范围筛选，返回的数据可能不在所要的范围内/);
  assert.match((await invoke('company_performance_us', { ...range, period: '20191231' })).text, /所选接口不能指定报告期 20191231/);

  const dated = { ...income, params: [...income.params, { name: 'from', type: 'string' }, { name: 'to', type: 'string' }] };
  const calls = qveris(t, [dated]);
  assert.doesNotMatch((await invoke('company_performance_us', range)).text, /所选接口不能/);
  assert.deepEqual([calls[0].from, calls[0].to], ['20190101', '20191231']);
});

test('a missing interval parameter matters only when something else than daily was asked for', async t => {
  qveris(t, [{ tool_id: 'x.prices.v1', name: 'Price history', params: [symbol] }]);
  const prices = async timeframe => (await invoke('stock_data', { code: 'AAPL', market_type: 'us', timeframe })).text;
  assert.doesNotMatch(await prices('daily'), /所选接口不能/);
  assert.match(await prices('weekly'), /所选接口不能按周期筛选/);
});

test('index types map to a real interval, or to none', async t => {
  const history = { tool_id: 'x.index.v1', name: 'Index history', params: [symbol, { name: 'interval', type: 'string', description: 'Bar size, e.g. daily' }] };
  for (const [dataType, interval] of [['global', 'daily'], ['weekly', 'weekly'], ['valuation', undefined], ['basic', undefined]]) {
    const calls = qveris(t, [history]);
    await invoke('index_data', { code: 'SPX', data_type: dataType });
    assert.equal(calls[0].interval, interval, dataType);
  }
});

test('hot_news_7x24 passes the requested number of items on', async t => {
  const calls = qveris(t, [{ tool_id: 'x.news.v1', name: 'Market news', params: [{ name: 'query', type: 'string', required: true }, limit] }]);
  await invoke('hot_news_7x24', { limit: 5 });
  await invoke('hot_news_7x24', {});
  assert.deepEqual(calls.map(call => call.limit), [5, 30]);
});

test('an empty answer goes on to the next source instead of being passed on as data', async t => {
  const crypto = { tool_id: 'x.crypto.v1', name: 'Crypto history', params: [symbol] };
  const candles = { code: 'BTCUSDT', market_type: 'crypto', start_date: '20261224', end_date: '20261224' };
  for (const result of [null, [], {}, { data: [] }, { status: 'ok', data: null }, { data: { rows: [] }, count: 0 }]) {
    qveris(t, [crypto], { result });
    const { isError, text } = await invoke('stock_data', candles);
    assert.equal(isError, false, JSON.stringify(result));
    assert.match(text, /Qveris（没有返回数据） → Binance（成功）/);
  }
  for (const result of [{ data: [{ close: 0 }] }, { symbol: 'BTC', name: 'Bitcoin', items: [] }]) {
    qveris(t, [crypto], { result });
    assert.match((await invoke('stock_data', candles)).text, /^数据来源: Qveris/, JSON.stringify(result));
  }
});
