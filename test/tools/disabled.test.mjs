import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool, getAvailableToolList } from '../../build/dispatch.js';
import { listProviders } from '../../build/providers/registry.js';
import { startServer } from '../helpers/http-server.mjs';

const listed = context => runWithRequestContext(context, async () => getAvailableToolList());
const names = async context => (await listed(context)).map(tool => tool.name);
const search = (query, context) => runWithRequestContext(context, () => dispatchTool('data_api_search', { query }));

test('a source that is switched off disappears from listing, search and calls', async () => {
  const text = async context => (await search('美联储降息概率', context)).content[0].text;
  assert.match(await text({}), /polymarket\.search/);
  assert.doesNotMatch(await text({ disabled: 'Polymarket' }), /polymarket/i);
  const description = (await listed({ disabled: 'polymarket' })).find(tool => tool.name === 'data_api_search').description;
  assert.doesNotMatch(description, /预测市场/);
  const call = await runWithRequestContext({ disabled: 'polymarket' }, () => dispatchTool('data_api_call', { name: 'polymarket.top_markets', arguments: {} }));
  assert.equal(call.isError, true);
});

test('single tools can be switched off, and a direct call is refused', async () => {
  const all = await names({ tushareToken: 'x' });
  const fewer = await names({ tushareToken: 'x', disabled: 'fund_data, data_api_call' });
  assert.deepEqual(all.filter(name => !fewer.includes(name)), ['fund_data', 'data_api_call']);
  for (const name of ['fund_data', 'data_api_call']) {
    await assert.rejects(runWithRequestContext({ tushareToken: 'x', disabled: name }, () => dispatchTool(name, {})), /switched off by FINANCE_DISABLED/);
  }
});

test('switching off every free catalog removes the catalog tools', async () => {
  const free = listProviders().filter(provider => provider.credentials.length === 0 && provider.catalog).map(provider => provider.id);
  assert.equal((await names({ tushareToken: 'x', disabled: free.join(',') })).some(name => name.startsWith('data_api_')), false);
});

test('a disabled source is skipped by the router', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => assert.fail('nothing may be requested');
  const result = await runWithRequestContext({ disabled: 'binance' }, () => dispatchTool('stock_data', { code: 'BTC-USDT', market_type: 'crypto' }).catch(error => error));
  assert.match(result.message, /not available/);
});

test('over HTTP a request can switch off more, but not switch on what the server removed', async t => {
  const server = await startServer({ env: { FINANCE_DISABLED: 'current_timestamp' } });
  t.after(() => server.stop());
  const own = await server.listNames();
  assert.ok(!own.includes('current_timestamp') && own.includes('finance_news'));
  const both = await server.listNames({ headers: { 'X-Finance-Disabled': 'web' } });
  assert.ok(!both.includes('current_timestamp') && !both.includes('finance_news'));
  const config = await server.listNames({ headers: { 'X-Config': JSON.stringify({ FINANCE_DISABLED: 'web' }) } });
  assert.deepEqual(config, both);
  assert.match((await server.preflight()).headers.get('access-control-allow-headers'), /X-Finance-Disabled/);
});

test('the README lists every source ID', () => {
  const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
  for (const { id } of listProviders()) assert.ok(readme.includes(`\`${id}\``), id);
});
