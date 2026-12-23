import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';

import { startServer } from './helpers/http-server.mjs';

const initialize = protocolVersion => ({
  method: 'initialize',
  params: { protocolVersion, capabilities: {}, clientInfo: { name: 'negotiation-test', version: '1.0' } },
});

async function overStdio(protocolVersion) {
  const child = spawn(process.execPath, ['build/index.js'], {
    env: { ...process.env, TUSHARE_TOKEN: '', QVERIS_API_KEY: '', TWINGLY_API_KEY: '' },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let stdout = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stdin.end(`${JSON.stringify({ jsonrpc: '2.0', id: 1, ...initialize(protocolVersion) })}\n`);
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
      assert.deepEqual(http, await overStdio(requested));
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
