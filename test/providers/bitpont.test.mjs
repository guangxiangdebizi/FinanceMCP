import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { clearOpenCache } from '../../build/providers/openHttp.js';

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

test('reserve discovery requires matching scope, even for weak matches and single-source search', async () => {
  const supported = [
    'USDC 存款利率', 'USDC借款利率', 'Aave USDC', 'Aave V3 USDC', 'Aave USDC supply APY', 'Base USDC', 'Base USDC.',
    'Aave native USDC on Base', 'Aave non-bridged USDC', '非桥接 USDC 存款利率',
    '以太坊USDC可用流动性', 'Aave USDC 浮动借款 APR', 'USDC APY', name, 'Bitpont', 'Aave V3', '稳定币借贷', 'DeFi lending APY',
  ];
  const unsupported = [
    '银行存款利率', '存款利率', '中国银行存款利率', '人民币存款利率', '美元存款利率', '定期存款利率', '央行存款利率',
    'USDT 存款利率', 'Aave USDT APY', 'Aave DAI APY', '比特币借贷利率', 'USDC 价格', 'USDC 汇率',
    'Aave USDC 历史', 'Aave USDC history', 'Aave USDC 历史走势', 'Aave USDC historical APY', 'Aave USDC K线',
    'USDC 历史利率', 'Aave USDC 昨天的利率', 'Aave USDC 过去30天APY', 'USDC price', 'SOFR 利率', 'SHIBOR利率',
    'LPR利率', 'Aave USDC on Polygon',
    'Bridged USDC (Base)', 'USDC (Bridged)', 'Base USDC (USDbC)', '桥接版USDC借款利率', 'USDC（桥接）',
    'Aave USDC.e APY', 'Base USDC.e', 'USDC.E 存款利率', 'Aave USDC．e', 'USDC.e借款利率',
  ];
  for (const scope of [{}, { source: 'bitpont' }]) {
    for (const query of supported) {
      const result = await invoke('data_api_search', { query, ...scope });
      const table = result.structuredContent?.tables[0];
      assert.equal(table?.rows[0]?.name ?? table?.common?.name, name, query);
    }
    for (const query of unsupported) {
      const result = await invoke('data_api_search', { query, ...scope, detail: 'schema' });
      assert.ok(!result.content[0].text.includes(name), query);
      if (scope.source) assert.equal(result.isError, true, query);
    }
  }
  const description = await invoke('data_api_describe', { name });
  assert.match(description.content[0].text, /network/);
});

test('network and protocol qualifiers distinguish supported snapshots from other markets and windows', async () => {
  const search = query => invoke('data_api_search', { query, source: 'bitpont' });
  for (const query of ['USDC on Aave V3', 'USDC on Base', 'Aave V3 USDC on Ethereum']) {
    assert.match((await search(query)).content[0].text, /bitpont\.aave_usdc/, query);
  }
  for (const query of ['Aave V2 USDC', 'USDC on Aave V3 on Arbitrum', 'USDC APY last 7 days', 'USDC 2025-01-01 利率']) {
    assert.equal((await search(query)).isError, true, query);
  }
});

test('a missing reserve history does not produce unrelated prediction or FX schemas', async () => {
  for (const query of ['Aave USDC 历史走势', 'Aave USDC history']) {
    const result = await invoke('data_api_search', { query, detail: 'schema' });
    assert.equal(result.isError, true, result.content[0].text);
    assert.match(result.content[0].text, /没有匹配的接口/);
  }
});

test('disabled source and core profile hide discovery and prevent direct calls', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => response());
  for (const settings of [{ disabled: 'bitpont' }, { toolProfile: 'core' }]) {
    const run = (tool, args) => runWithRequestContext(settings, () => dispatchTool(tool, args));
    const search = await run('data_api_search', { query: 'USDC 存款利率' });
    assert.ok(!search.content[0].text.includes(name));
    assert.equal((await run('data_api_describe', { name })).isError, true);
    assert.equal((await run('data_api_call', { name, arguments: {} })).isError, true);
  }
  assert.equal(mock.mock.callCount(), 0);
});

test('a comparison preserves the two block times, exact USDC amounts and percentage points', async t => {
  // Values from a pair of public reserve reads on 2026-12-26 UTC.
  t.mock.method(Date, 'now', () => 1798301252812);
  t.mock.method(globalThis, 'fetch', async url => response(new URL(url).searchParams.get('network') === 'ethereum'
    ? { chainId: 1, asset: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', pool: '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2',
        blockTimestampMs: 1798301243000, apy: 3.6713701128807554, variableBorrowApr: 4.589001921654514, liquidity: '344823401209567' }
    : { blockTimestampMs: 1798301252000, apy: 3.610159847203439, variableBorrowApr: 4.627763188718763, liquidity: '22924389260479' }));
  const table = (await call()).structuredContent.tables[0];
  const rows = table.rows.map(row => ({ ...table.common, ...row }));
  assert.deepEqual(rows.map(r => [r.network, r.availableUsdc, r.supplyApy, r.variableBorrowApr, r.observedAt]), [
    ['ethereum', '344823401.209567', 3.6713701128807554, 4.589001921654514, new Date(1798301243000).toISOString()],
    ['base', '22924389.260479', 3.610159847203439, 4.627763188718763, new Date(1798301252000).toISOString()],
  ]);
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
  for (change of [
    { blockTimestampMs: 1 }, { blockTimestampMs: Date.now() + 60000 }, { asset: 'other' }, { pool: 'other' },
    { decimals: 18 }, { apy: null }, { variableBorrowApr: -1 }, { paused: null }, { liquidity: '-1' },
    { liquidity: null }, { liquidity: (2n ** 256n).toString() },
  ]) {
    clearOpenCache();
    assert.equal((await call({ network: 'base' })).isError, true);
  }
});

test('no-store snapshots share an in-flight read but a new request can recover immediately', async t => {
  let liquidity = null;
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    const result = response({ liquidity });
    result.headers.set('Cache-Control', 'no-store');
    return result;
  });
  const read = () => call({ network: 'base' });
  const failed = await Promise.all([read(), read()]);
  assert.ok(failed.every(result => result.isError));
  assert.equal(mock.mock.callCount(), 1);
  for (liquidity of ['0', '1']) {
    const result = await read();
    assert.ok(!result.isError, result.content[0].text);
    const table = result.structuredContent.tables[0];
    assert.equal(({ ...table.common, ...table.rows[0] }).availableUsdc, '0.00000' + liquidity);
  }
  assert.equal(mock.mock.callCount(), 3);
});
