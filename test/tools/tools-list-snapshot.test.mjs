import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import * as config from '../../build/config.js';
import * as dispatch from '../../build/dispatch.js';
import { scenarios, toolListJson } from '../fixtures/tools-list/scenarios.mjs';
import { startServer } from '../helpers/http-server.mjs';

// The snapshot covers the 19 common tools; `core` is the profile without the catalog tools.
process.env.FINANCE_TOOL_PROFILE = 'core';
const directory = new URL('../fixtures/tools-list/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', directory), 'utf8'));
const expected = name => readFileSync(new URL(`payloads/${index.scenarios[name]}.json`, directory), 'utf8');

test('tools/list is byte-identical to the stored output for every credential combination', async () => {
  const all = scenarios();
  assert.deepEqual(all.map(item => item.name), Object.keys(index.scenarios));
  for (const scenario of all) {
    const actual = await toolListJson(scenario, { config, dispatch });
    assert.ok(actual === expected(scenario.name), `tools/list changed for: ${scenario.name}`);
  }
});

test('without a profile, every credential combination gains exactly the three catalog tools', async () => {
  delete process.env.FINANCE_TOOL_PROFILE;
  try {
    for (const scenario of scenarios()) {
      const tools = JSON.parse(await toolListJson(scenario, { config, dispatch }));
      assert.equal(JSON.stringify(tools.slice(0, -3)), expected(scenario.name), scenario.name);
      assert.deepEqual(tools.slice(-3).map(tool => tool.name), ['data_api_search', 'data_api_describe', 'data_api_call']);
      assert.ok(JSON.stringify(tools.slice(-3)).length <= 4000, `${JSON.stringify(tools.slice(-3)).length} characters`);
    }
  } finally {
    process.env.FINANCE_TOOL_PROFILE = 'core';
  }
});

test('HTTP tools/list returns the same bytes for every request credential combination', async () => {
  const server = await startServer({ env: {
    FINANCE_TOOL_PROFILE: 'core',
    ...Object.fromEntries(scenarios().at(-1).env.map(item => [item.env, `env-${item.id}`])),
  } });
  try {
    for (const scenario of scenarios().filter(item => item.request.length > 0 && item.env.length > 0)) {
      const headers = Object.fromEntries(scenario.request.map(item => [item.header, `request-${item.id}`]));
      if (scenario.priority) headers['X-Finance-Source-Priority'] = scenario.priority;
      const body = await server.listText({ headers });
      assert.ok(
        body === `{"jsonrpc":"2.0","result":{"tools":${expected(scenario.name)}},"id":1}`,
        `HTTP tools/list changed for: ${scenario.name}`,
      );
    }
  } finally {
    await server.stop();
  }
});
