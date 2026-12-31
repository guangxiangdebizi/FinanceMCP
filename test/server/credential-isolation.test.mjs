/**
 * Tenant boundary: a request that carries any credential must never use, or
 * reveal the existence of, a credential from the server environment.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { getConfiguredCredentialSources, runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { createProviderContext, hasCredentials } from '../../build/providers/credentials.js';
import { listProviders } from '../../build/providers/registry.js';
import { startServer } from '../helpers/http-server.mjs';

const credentialed = listProviders().filter(provider => provider.credentials.length > 0);
const serverSecret = spec => `SERVER-SECRET-${spec.env}`;
const serverEnv = Object.fromEntries(credentialed.flatMap(provider => (
  provider.credentials.map(spec => [spec.env, serverSecret(spec)])
)));

async function withServerCredentials(run) {
  const saved = Object.fromEntries(Object.keys(serverEnv).map(name => [name, process.env[name]]));
  Object.assign(process.env, serverEnv);
  try {
    return await run();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test('each request credential hides every server credential from every provider', async () => {
  await withServerCredentials(async () => {
    for (const owner of credentialed) {
      const context = Object.fromEntries(owner.credentials.map(spec => [spec.field, `REQUEST-${spec.field}`]));
      await runWithRequestContext(context, async () => {
        assert.deepEqual(getConfiguredCredentialSources(), [owner.id]);
        for (const provider of credentialed) {
          assert.equal(hasCredentials(provider), provider === owner, `${owner.id} must not enable ${provider.id}`);
          const ctx = createProviderContext(provider);
          for (const spec of provider.credentials) assert.equal(ctx.credential(spec.field), context[spec.field]);
        }
      });
    }
    // Blank values are not credentials, so the server's own configuration still applies.
    await runWithRequestContext({ [credentialed[0].credentials[0].field]: '  ' }, async () => {
      assert.equal(getConfiguredCredentialSources().length, credentialed.length);
    });
  });
});

test('concurrent requests keep their own credentials all the way to the upstream call', async () => {
  const originalFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (_url, init) => {
    await new Promise(resolve => setTimeout(resolve, Math.random() * 10));
    const { token, params } = JSON.parse(init.body);
    seen.push([params.symbol, token]);
    throw new Error('stop');
  };
  try {
    await withServerCredentials(() => Promise.all(Array.from({ length: 20 }, (_, index) => (
      runWithRequestContext({ tushareToken: `tenant-${index}` }, () => (
        dispatchTool('futures_data', { trade_date: '20260105', symbol: `S${index}` })
      ))
    ))));
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(seen.length, 20);
  for (const [symbol, token] of seen) assert.equal(token, `tenant-${symbol.slice(1)}`);
});

test('an undeclared credential field fails instead of falling back to the server credentials', () => {
  assert.throws(() => runWithRequestContext({ tushareTokn: 'typo' }, async () => {}), /Unknown request context field/);
});

test('over HTTP, no way of sending a credential lets a server credential through', async () => {
  const server = await startServer({
    env: serverEnv,
    preload: [new URL('../fixtures/record-upstream.mjs', import.meta.url)],
  });
  try {
    const sampleArgs = {
      hot_news_7x24: {},
      finance_news: { query: 'market' },
      stock_data: { code: '000001.SZ', market_type: 'cn' },
      index_data: { code: '000300.SH' },
      macro_econ: { indicator: 'gdp' },
      company_performance: { ts_code: '000001.SZ', data_type: 'income_basic' },
    };
    // Sources without a tool of their own are reached through the catalog.
    const catalogArgs = { assetfeed: { name: 'assetfeed.crowd_attention', arguments: { symbol: 'NVDA' } } };
    const secret = 'TENANT-SECRET';
    const tushare = credentialed.find(provider => provider.id === 'tushare');
    const carriers = [
      { owner: tushare, headers: { Authorization: `Bearer ${secret}` } },
      { owner: tushare, query: `?tushare_token=${secret}` },
      { owner: tushare, query: `?TUSHARE_TOKEN=${secret}` },
      { owner: tushare, headers: { 'X-Api-Key': secret } },
      ...credentialed.flatMap(owner => owner.credentials.flatMap(spec => [
        { owner, headers: { [spec.header]: secret } },
        ...['X-Config', 'X-Smithery-Config', 'X-Session-Config']
          .map(name => ({ owner, headers: { [name]: JSON.stringify({ [spec.env]: secret }) } })),
      ])),
    ];
    let upstreamCalls = 0;
    for (const { owner, ...carrier } of carriers) {
      const tool = Object.keys(sampleArgs).find(name => owner.tools.includes(name))
        ?? (catalogArgs[owner.id] && 'data_api_call');
      assert.ok(tool, `add sample arguments for one tool of ${owner.id}`);
      for (const priority of credentialed.map(provider => provider.id)) {
        const start = server.logs().length;
        const response = await server.call(tool, sampleArgs[tool] ?? catalogArgs[owner.id], {
          ...carrier,
          headers: { ...carrier.headers, 'X-Finance-Source-Priority': priority },
        });
        assert.ok(response.result, JSON.stringify(response));
        assert.ok(response.result.content[0].text.includes(owner.label), `${owner.id} was not tried`);
        const upstream = server.logs().slice(start).split('\n').filter(line => line.startsWith('UPSTREAM '));
        upstreamCalls += upstream.length;
        // Public sources take no credential; everything else must use the tenant's.
        for (const line of upstream.filter(item => /token|authorization/i.test(item))) {
          assert.ok(line.includes(secret), 'upstream call must use the request credential');
        }
      }
    }
    assert.ok(upstreamCalls > 0);
    assert.equal(server.logs().includes('SERVER-SECRET'), false);

    // Outside the recorded upstream calls, the tenant's secret never reaches the log either.
    const applicationLog = server.logs().split('\n').filter(line => !line.startsWith('UPSTREAM ')).join('\n');
    assert.equal(applicationLog.includes(secret), false);

    // Control: without a request credential the server's own credentials are used.
    await server.call('hot_news_7x24', {});
    assert.equal(server.logs().includes('SERVER-SECRET'), true);
  } finally {
    await server.stop();
  }
});

test('a repeated credential query parameter is handled instead of crashing the server', async () => {
  const server = await startServer({ env: serverEnv });
  try {
    const single = await server.listNames({ query: '?tushare_token=one' });
    assert.deepEqual(await server.listNames({ query: '?tushare_token=one&tushare_token=two' }), single);
    assert.equal((await fetch(`${server.base}/health`)).ok, true);
    assert.equal(/tushare_token=(one|two)/.test(server.logs()), false);
  } finally {
    await server.stop();
  }
});
