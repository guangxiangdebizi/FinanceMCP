import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import test from 'node:test';

async function reservePort() {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('malformed credential parameters never take the HTTP server down', async () => {
  const port = await reservePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['build/httpServer.js'], {
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(port), MCP_HTTP_HOST: '127.0.0.1',
      MCP_ALLOWED_HOSTS: '', TUSHARE_TOKEN: '', QVERIS_API_KEY: '', TWINGLY_API_KEY: '',
    },
    stdio: 'ignore',
  });
  try {
    const deadline = Date.now() + 10000;
    while (!(await fetch(`${base}/health`).then(response => response.ok, () => false))) {
      assert.ok(Date.now() < deadline && child.exitCode === null, 'server did not start');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const names = async query => {
      const response = await fetch(`${base}/mcp${query}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      assert.equal(response.status, 200, query);
      return (await response.json()).result.tools.map(tool => tool.name);
    };
    const single = await names('?tushare_token=a');
    assert.deepEqual(await names('?tushare_token=a&tushare_token=b'), single);
    assert.deepEqual(await names('?tushare_token[x]=a'), await names(''));
    assert.deepEqual(await names('?tushare_token=&TUSHARE_TOKEN=a'), single);
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal(child.exitCode, null);
  } finally {
    child.kill();
  }
});
