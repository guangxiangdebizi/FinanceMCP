import { spawn } from 'node:child_process';
import http from 'node:http';
import { listProviders } from '../../build/providers/registry.js';
import { blankCredentials } from './credentials.mjs';

async function reservePort() {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

/** Starts the real HTTP server. `preload` modules run before any application code. */
export async function startServer({ env = {}, preload = [] } = {}) {
  const port = await reservePort();
  const child = spawn(
    process.execPath,
    [...preload.flatMap(url => ['--import', url.href]), 'build/httpServer.js'],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(port),
        MCP_HTTP_HOST: '127.0.0.1',
        MCP_ALLOWED_HOSTS: '',
        ...blankCredentials(listProviders()),
        FINANCE_DISABLED: '',
        FINANCE_TOOL_PROFILE: '',
        FINANCE_VIEW: '',
        FINANCE_SOURCE_PRIORITY: '',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  const base = `http://127.0.0.1:${port}`;

  const deadline = Date.now() + 10000;
  for (;;) {
    try {
      if ((await fetch(`${base}/health`)).ok) break;
    } catch {}
    if (Date.now() > deadline || child.exitCode !== null) {
      child.kill();
      throw new Error(`HTTP test server did not become healthy:\n${logs}`);
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }

  const post = (body, { headers = {}, query = '' } = {}) => fetch(`${base}/mcp${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }),
  });

  return {
    base,
    post,
    logs: () => logs,
    listText: async options => (await post({ method: 'tools/list' }, options)).text(),
    listNames: async options => (
      (await (await post({ method: 'tools/list' }, options)).json()).result.tools.map(tool => tool.name)
    ),
    call: async (name, args, options) => (
      (await post({ method: 'tools/call', params: { name, arguments: args } }, options)).json()
    ),
    preflight: () => fetch(`${base}/mcp`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://client.example', 'Access-Control-Request-Method': 'POST' },
    }),
    async stop() {
      if (child.exitCode !== null) return;
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await exited;
    },
  };
}
