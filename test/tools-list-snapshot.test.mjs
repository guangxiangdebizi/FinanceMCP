import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import * as config from '../build/config.js';
import * as dispatch from '../build/dispatch.js';
import { scenarios, toolListJson } from './fixtures/tools-list/scenarios.mjs';
import { startServer } from './helpers/http-server.mjs';

const directory = new URL('./fixtures/tools-list/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', directory), 'utf8'));
const expected = name => readFileSync(new URL(`payloads/${index.scenarios[name]}.json`, directory), 'utf8');

test('tools/list is byte-identical to the pre-registry output for every credential combination', async () => {
  const all = scenarios();
  assert.deepEqual(all.map(item => item.name), Object.keys(index.scenarios));
  for (const scenario of all) {
    const actual = await toolListJson(scenario, { config, dispatch });
    assert.ok(actual === expected(scenario.name), `tools/list changed for: ${scenario.name}`);
  }
});

test('HTTP tools/list returns the same bytes for every request credential combination', async () => {
  const server = await startServer({ env: Object.fromEntries(
    scenarios().at(-1).env.map(item => [item.env, `env-${item.id}`]),
  ) });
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
