import assert from 'node:assert/strict';
import test from 'node:test';
import { getEnabledProviders, runWithRequestContext } from '../../build/config.js';
import { getAvailableToolList, dispatchTool, toolList } from '../../build/dispatch.js';
import { hasCredentials } from '../../build/providers/credentials.js';

import { codes, profiles, measureEnums } from '../helpers/enum-matrix.mjs';

test('L0: all exposed common-tool enums have a route in every credential subset, profile and public fallback state', async t => {
  for (const name of ['TUSHARE_TOKEN', 'QVERIS_API_KEY', 'GILDATA_TOKEN', 'TWINGLY_API_KEY', 'FINANCE_DISABLED']) delete process.env[name];
  for (const profile of profiles) {
    const { failures, advertised, catalogMax } = await measureEnums({
      getEnabledProviders, runWithRequestContext, getAvailableToolList, toolList, hasCredentials,
    }, profile);
    t.diagnostic(`${profile}: ${failures.length}/${advertised} unsupported enum occurrences in 32 configurations; catalog max ${catalogMax} characters`);
    assert.ok(catalogMax <= 4000);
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
