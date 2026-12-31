import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';

import { startServer } from '../helpers/http-server.mjs';
import { listProviders } from '../../build/providers/registry.js';
import { blankCredentials } from '../helpers/credentials.mjs';

const initialize = protocolVersion => ({
  method: 'initialize',
  params: { protocolVersion, capabilities: {}, clientInfo: { name: 'negotiation-test', version: '1.0' } },
});

async function overStdio(request, env = {}) {
  const child = spawn(process.execPath, ['build/index.js'], {
    env: { ...process.env, ...blankCredentials(listProviders()), ...env },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let stdout = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stdin.end(`${JSON.stringify({ jsonrpc: '2.0', id: 1, ...request })}\n`);
  await new Promise(resolve => child.once('close', resolve));
  return JSON.parse(stdout);
}

test('HTTP and stdio answer initialize identically', async () => {
  const server = await startServer();
  try {
    const versions = {
      '2024-11-05': '2024-11-05',
      '2025-03-26': '2025-03-26',
      '2025-06-18': '2025-06-18',
      '2025-11-25': '2025-11-25',
      '1999-01-01': '2025-11-25',
    };
    for (const [requested, negotiated] of Object.entries(versions)) {
      const http = await (await server.post(initialize(requested))).json();
      assert.equal(http.result.protocolVersion, negotiated);
      assert.deepEqual(http, await overStdio(initialize(requested)));
      const headers = { 'Mcp-Protocol-Version': negotiated, 'Mcp-Session-Id': 'legacy' };
      const list = await (await server.post({ method: 'tools/list' }, { headers })).json();
      assert.deepEqual(Object.keys(list.result), ['tools']);
      assert.deepEqual((await (await server.post({ method: 'resources/list' }, { headers })).json()).result, { resources: [] });
    }

    // Lenient as before: a client that sends no version still gets an answer.
    const bare = await (await server.post({ method: 'initialize' })).json();
    assert.equal(bare.result.protocolVersion, '2025-11-25');

    // Clients send this header after negotiating 2025-06-18 or later.
    const allowed = (await server.preflight()).headers.get('access-control-allow-headers');
    assert.ok(allowed.split(',').includes('Mcp-Protocol-Version'));
  } finally {
    await server.stop();
  }
});

const revision = '2026-07-28';
const meta = {
  'io.modelcontextprotocol/protocolVersion': revision,
  'io.modelcontextprotocol/clientInfo': { name: 'protocol-test', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};
const message = (method, params = {}) => ({ method, params: { _meta: meta, ...params } });
const modernPost = (server, request, extra = {}) => server.post(request, {
  headers: {
    Accept: 'application/json, text/event-stream',
    'Mcp-Protocol-Version': revision, 'Mcp-Method': request.method,
    ...(request.params.name && { 'Mcp-Name': request.params.name }), ...extra,
  },
});

test('modern HTTP and stdio share discovery, private cache hints and tool calls without a session', async t => {
  const env = { FINANCE_LIST_TTL_MS: '31415', FINANCE_DISABLED: '', FINANCE_TOOL_PROFILE: '', FINANCE_SOURCE_PRIORITY: '' };
  const server = await startServer({ env });
  t.after(() => server.stop());
  for (const request of [
    message('server/discover'), message('tools/list'),
    message('tools/call', { name: 'data_api_describe', arguments: { name: 'factors.list' } }),
  ]) {
    const response = await modernPost(server, request);
    assert.equal(response.status, 200);
    assert.equal(response.headers.has('mcp-session-id'), false);
    const http = await response.json();
    assert.deepEqual(http, await overStdio(request, env));
    assert.equal(http.result.resultType, 'complete');
    if (request.method === 'tools/call') {
      assert.equal(http.result.ttlMs, undefined);
      assert.ok(!http.result.isError);
    } else {
      assert.equal(http.result.ttlMs, 31415);
      assert.equal(http.result.cacheScope, 'private');
    }
  }
  const allowed = (await server.preflight()).headers.get('access-control-allow-headers').split(',');
  for (const name of ['Mcp-Method', 'Mcp-Name']) assert.ok(allowed.includes(name));
  assert.equal((await (await fetch(server.base + '/health')).json()).activeSessions, 0);
});

test('modern lists are deterministic per request and never reused between credential scopes', async t => {
  const server = await startServer({ env: { FINANCE_LIST_TTL_MS: '-1' } });
  t.after(() => server.stop());
  const list = async headers => (await modernPost(server, message('tools/list'), headers)).text();
  const [before, keyed, disabled, after] = await Promise.all([
    list(), list({ 'X-Tushare-Token': 'fixture' }), list({ 'X-Finance-Disabled': 'binance' }), list(),
  ]);
  assert.equal(before, after);
  for (const body of [before, keyed, disabled]) {
    const result = JSON.parse(body).result;
    assert.ok(result.ttlMs > 0);
    assert.equal(result.cacheScope, 'private');
    assert.ok(result.tools.every(tool => tool.annotations.readOnlyHint === true));
  }
  assert.match(keyed, /"name":"block_trade"/);
  assert.doesNotMatch(before, /"name":"block_trade"/);
  assert.match(before, /"name":"stock_data"/);
  assert.doesNotMatch(disabled, /"name":"stock_data"/);
});

test('invalid modern envelopes do not fall through to the legacy handler', async t => {
  const server = await startServer();
  t.after(() => server.stop());
  for (const [request, headers, status, code] of [
    [message('tools/list'), { 'Mcp-Method': 'tools/call' }, 400, -32020],
    [message('tools/list'), { 'Mcp-Protocol-Version': '2025-11-25' }, 400, -32020],
    [message('tools/call', { name: 'stock_data' }), { 'Mcp-Name': 'index_data' }, 400, -32020],
    [{ method: 'tools/list', params: {} }, {}, 400, -32602],
    [message('resources/list'), {}, 404, -32601],
    [message('tools/list'), { Origin: 'https://not-allowed.example' }, 403, -32000],
  ]) {
    const response = await modernPost(server, request, headers);
    assert.equal(response.status, status);
    assert.equal((await response.json()).error.code, code);
  }
  const missing = await server.post(message('tools/list'), { headers: { Accept: 'application/json, text/event-stream' } });
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error.code, -32020);
});
