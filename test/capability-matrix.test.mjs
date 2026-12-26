import assert from 'node:assert/strict';
import test from 'node:test';
import { getEnabledProviders, runWithRequestContext } from '../build/config.js';
import { getAvailableToolList, dispatchTool, toolList } from '../build/dispatch.js';
import { hasCredentials } from '../build/providers/credentials.js';

const codes = { cn: '600570.SH', us: 'AAPL', hk: '00700.HK', crypto: 'BTCUSDT', fx: 'USDCNH.FXCM',
  repo: '204001.SH', futures: 'CU2501.SHF', fund: '159919.SZ', convertible_bond: '113008.SH', options: '10001313.SH' };
const fields = ['tushareToken', 'gildataToken', 'qverisApiKey', 'twinglyApiKey'];
const profiles = ['auto', 'core', 'lean', 'full'];

function examples(tool, key, value) {
  const common = { ts_code: '600570.SH', start_date: '20250102', end_date: '20250103', [key]: value };
  if (tool === 'index_data') return [{ code: '000300.SH', ...common }];
  if (tool !== 'stock_data' && tool !== 'stock_data_minutes') return [common];
  const markets = key === 'market_type' ? [value] : Object.keys(codes);
  return markets.map(market_type => ({
    code: codes[market_type], market_type, freq: '5min', start_datetime: '20250102093000', end_datetime: '20250102150000',
    ...common,
  }));
}

test('L0: all exposed common-tool enums have a route in every credential subset, profile and public fallback state', async t => {
  for (const name of ['TUSHARE_TOKEN', 'QVERIS_API_KEY', 'GILDATA_TOKEN', 'TWINGLY_API_KEY', 'FINANCE_DISABLED']) delete process.env[name];
  for (const toolProfile of profiles) {
    const failures = [];
    let advertised = 0;
    for (let mask = 0; mask < 2 ** fields.length; mask++) {
      const credentials = Object.fromEntries(fields.filter((_, i) => mask & (1 << i)).map(field => [field, 'offline']));
      for (const disabled of ['', 'binance']) {
        await runWithRequestContext({ ...credentials, disabled, toolProfile }, async () => {
          const providers = getEnabledProviders().filter(hasCredentials);
          const list = getAvailableToolList();
          const catalog = list.filter(tool => tool.name.startsWith('data_api_'));
          assert.ok(JSON.stringify(catalog).length <= 4000);
          for (const { name, inputSchema } of list.filter(tool => toolList.some(raw => raw.name === tool.name))) {
            const sources = providers.filter(provider => provider.tools.includes(name));
            for (const [key, field] of Object.entries(inputSchema.properties ?? {})) {
              if (key === 'view') continue;
              for (const value of field.enum ?? []) {
                advertised++;
                if (!examples(name, key, value).some(args => sources.some(p => p.supports({ tool: name, args })))) {
                  failures.push({ mask, disabled, name, key, value });
                }
              }
            }
          }
        });
      }
    }
    t.diagnostic(`${toolProfile}: ${failures.length}/${advertised} unsupported enum occurrences in 32 configurations`);
    assert.deepEqual(failures, []);
  }
});

test('cross-field exclusions reject ignored options before contacting a provider', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; throw Error('unexpected network'); });
  const q = { qverisApiKey: 'offline' };
  for (const toolProfile of profiles) {
    const config = { ...q, toolProfile };
    const props = await runWithRequestContext(config, async () => Object.fromEntries(
      getAvailableToolList().map(tool => [tool.name, tool.inputSchema.properties]),
    ));
    assert.ok(!props.index_data.indicators);
    assert.match(props.stock_data_minutes.indicators.description, /仅crypto/);
    const denied = [
      ...['none', 'qfq', 'hfq'].map(adjust => ['stock_data', { code: codes.cn, market_type: 'cn', adjust }]),
      ['stock_data_minutes', { code: codes.cn, market_type: 'cn', freq: '5min', indicators: 'ma(5)' }],
      ['index_data', { code: '000300.SH', indicators: 'ma(5)' }],
    ];
    for (const [tool, args] of denied) {
      const result = await runWithRequestContext(config, () => dispatchTool(tool, args));
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /adjust|indicators/);
    }
  }
  assert.equal(requests, 0);
});
