import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { runWithRequestContext } from '../build/config.js';
import { dispatchTool } from '../build/dispatch.js';
import { clearOpenCache } from '../build/providers/openHttp.js';

const name = 'bitpont.aave_usdc';
const invoke = (tool, args) => runWithRequestContext({}, () => dispatchTool(tool, args));
const call = (args = {}) => invoke('data_api_call', { name, arguments: args, view: 'full' });
beforeEach(clearOpenCache);

function response(change = {}) {
  return Response.json({
    resource: 'aave.reserve', state: 'available', freshness: 'observed',
    data: {
      chainId: 8453, asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
      pool: '0xa238dd80c259a72e81d7e4664a9801593f98d1c5', decimals: 6,
      blockTimestampMs: Date.now(), apy: 0, variableBorrowApr: 4.25,
      active: true, paused: false, frozen: true, borrowEnabled: false,
      liquidity: '9007199254740993', ...change,
    },
  });
}

test('catalog discovers current reserves but excludes historical queries', async () => {
  for (const query of ['USDC 存款利率', 'Aave USDC', 'Aave USDC 历史走势']) {
    const result = await invoke('data_api_search', { query });
    assert.equal(result.content[0].text.includes(name), !query.includes('历史'));
  }
  const description = await invoke('data_api_describe', { name });
  assert.match(description.content[0].text, /network/);
});

test('one network uses one fixed URL and keeps exact amounts and zero rates', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => response());
  assert.equal((await call({ network: 'other' })).isError, true);
  assert.equal(mock.mock.callCount(), 0);
  const result = await call({ network: 'base' });
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(String(mock.mock.calls[0].arguments[0]), 'https://www.bitpont.com/api/v1/read/aave.reserve?network=base');
  const table = result.structuredContent.tables[0];
  const row = { ...table.common, ...table.rows[0] };
  assert.equal(row.availableUsdc, '9007199254.740993');
  assert.equal(row.supplyApy, 0);
  assert.equal(row.variableBorrowApr, 4.25);
  assert.equal(row.frozen, true);
});

test('a mismatched network is omitted with a visible note', async t => {
  t.mock.method(globalThis, 'fetch', async () => response());
  const result = await call();
  assert.equal(result.structuredContent.tables[0].rows.length, 1);
  assert.match(result.content[0].text, /ethereum 暂无可核验数据/);
});

test('rejects stale blocks and mismatched or malformed reserves', async t => {
  let change;
  t.mock.method(globalThis, 'fetch', async () => response(change));
  for (change of [{ blockTimestampMs: 1 }, { asset: 'other' }, { pool: 'other' }, { decimals: 18 }, { apy: null }, { liquidity: '-1' }]) {
    clearOpenCache();
    assert.equal((await call({ network: 'base' })).isError, true);
  }
});
