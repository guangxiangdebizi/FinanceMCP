import assert from 'node:assert/strict';
import test from 'node:test';

import { startServer } from '../helpers/http-server.mjs';

const CATALOG = ['data_api_search', 'data_api_describe', 'data_api_call'];
const secret = 'gildata-secret-value';
const gildata = { 'X-Gildata-Token': secret };
const onlyCatalog = names => names.filter(name => CATALOG.includes(name));

test('catalog tools follow the request credential and the tool profile over HTTP', async t => {
  const server = await startServer({ env: { GILDATA_TOKEN: 'server-side-token' } });
  t.after(() => server.stop());

  const names = await server.listNames({ headers: gildata });
  assert.deepEqual(names.slice(-3), CATALOG);
  assert.ok(names.includes('stock_data') && !names.includes('money_flow'));

  // Another tenant's own credential hides the server's keyed catalog; only the public ones remain.
  const tushare = { 'X-Tushare-Token': 'tenant-token' };
  const refused = await server.call('data_api_search', { query: '龙虎榜', source: 'gildata' }, { headers: tushare });
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /没有这个目录数据源/);
  const { tools } = (await (await server.post({ method: 'tools/list' }, { headers: tushare })).json()).result;
  assert.doesNotMatch(tools.find(tool => tool.name === 'data_api_search').description, /聚源/);

  const core = { ...gildata, 'X-Finance-Tool-Profile': 'core' };
  assert.deepEqual(onlyCatalog(await server.listNames({ headers: core })), []);
  assert.equal((await server.call('data_api_describe', { name: 'X' }, { headers: core })).result.isError, true);
  assert.deepEqual(onlyCatalog(await server.listNames({ headers: { ...gildata, 'X-Finance-Tool-Profile': 'typo' } })), CATALOG);

  const invalid = await server.call('data_api_call', { name: 'X' }, { headers: gildata });
  assert.equal(invalid.result.isError, true);
  assert.match(invalid.result.content[0].text, /arguments/);

  const allowed = (await server.preflight()).headers.get('access-control-allow-headers');
  assert.match(allowed, /X-Gildata-Token/);
  assert.match(allowed, /X-Finance-Tool-Profile/);
  assert.ok(!server.logs().includes(secret));
});

test('the view argument is offered only where the first source returns tables', async t => {
  const server = await startServer();
  t.after(() => server.stop());
  const viewOf = async headers => (await (await server.post({ method: 'tools/list' }, { headers })).json())
    .result.tools.find(tool => tool.name === 'stock_data').inputSchema.properties.view;
  assert.deepEqual((await viewOf(gildata)).enum, ['auto', 'compact', 'full']);
  assert.equal(await viewOf({ 'X-Tushare-Token': 'tenant-token' }), undefined);
  assert.equal(await viewOf({ ...gildata, 'X-Tushare-Token': 'tenant-token' }), undefined);
  assert.match((await server.preflight()).headers.get('access-control-allow-headers'), /X-Finance-View/);
});

test('FINANCE_TOOL_PROFILE sets the default and a request can override it', async t => {
  const server = await startServer({ env: { FINANCE_TOOL_PROFILE: 'core' } });
  t.after(() => server.stop());
  assert.deepEqual(onlyCatalog(await server.listNames({ headers: gildata })), []);
  assert.deepEqual(onlyCatalog(await server.listNames({ headers: { ...gildata, 'X-Finance-Tool-Profile': 'auto' } })), CATALOG);
});
