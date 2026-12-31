import assert from 'node:assert/strict';
import test from 'node:test';

import { getSourcePriority, parseSourcePriority, runWithRequestContext } from '../../build/config.js';
import { dispatchTool, getAvailableToolList } from '../../build/dispatch.js';
import { listProviders, registerProvider } from '../../build/providers/registry.js';
import { fakeProvider, registerFakeProvider } from '../fixtures/fake-provider/index.mjs';
import { startServer } from '../helpers/http-server.mjs';

const TOKEN = 'fake-secret-token';
const CORE = { FINANCE_TOOL_PROFILE: 'core' }; // leaves out the catalog tools, which every caller sees
Object.assign(process.env, CORE);
const names = tools => tools.map(tool => tool.name);

test('one registration puts a source into listing, routing, redaction, CORS and priority', async () => {
  const server = await startServer({
    env: CORE,
    preload: [new URL('../fixtures/fake-provider/register.mjs', import.meta.url)],
  });
  try {
    const headers = { 'X-Fake-Source-Token': TOKEN };

    // Listing: hidden without the credential, exactly its own tools with it.
    assert.equal((await server.listNames()).includes('futures_data'), false);
    assert.deepEqual(await server.listNames({ headers }), ['index_data', 'futures_data']);
    assert.deepEqual(
      await server.listNames({ headers: { 'X-Config': JSON.stringify({ FAKE_SOURCE_TOKEN: TOKEN }) } }),
      ['index_data', 'futures_data'],
    );

    // Routing and table rendering.
    const args = { trade_date: '20260105', symbol: 'CU' };
    const direct = await server.call('futures_data', args, { headers });
    assert.deepEqual(direct.result.content, [{
      type: 'text',
      text: '数据来源: 测试数据源\n\n## 假数据\n\n- 代码: CU\n- 价格(元): 1.5\n\n'
        + `（显示 1 / 共 3 行）\n\n- 凭证长度 ${TOKEN.length}\n- 他源凭证 不可见`,
    }]);

    // Priority: listed first by the caller, it wins over a source that is first by default.
    const preferred = await server.call('futures_data', args, {
      headers: { ...headers, 'X-Tushare-Token': 'other-token', 'X-Finance-Source-Priority': 'fakesource' },
    });
    assert.match(preferred.result.content[0].text, /^数据来源: 测试数据源\n\n/);

    // Direct-call guard.
    const hidden = await server.call('fund_data', {}, { headers });
    assert.match(hidden.error.message, /not available for the configured API credentials/);

    // CORS and log redaction.
    const allowed = (await server.preflight()).headers.get('access-control-allow-headers');
    assert.ok(allowed.split(',').includes('X-Fake-Source-Token'));
    assert.match(server.logs(), /"x-fake-source-token": "\[REDACTED\]"/);
    assert.match(server.logs(), /Has 测试数据源 Credential: true/);
    assert.equal(server.logs().includes(TOKEN), false);
  } finally {
    await server.stop();
  }
});

test('without the registration the same credential means nothing', async () => {
  const server = await startServer();
  try {
    const headers = { 'X-Fake-Source-Token': TOKEN };
    assert.deepEqual(await server.listNames({ headers }), await server.listNames());
    const allowed = (await server.preflight()).headers.get('access-control-allow-headers');
    assert.equal(allowed.includes('X-Fake-Source-Token'), false);
  } finally {
    await server.stop();
  }
});

test('the router explains each ProviderError kind and moves on, except for invalid input', async () => {
  const unregister = registerFakeProvider();
  try {
    const call = symbol => runWithRequestContext({ fakeToken: TOKEN }, () => (
      dispatchTool('futures_data', { trade_date: '20260105', symbol })
    ));
    const route = async symbol => (
      /数据源路由: (.*)\n/.exec((await call(symbol)).content[0].text)[1]
    );
    for (const [kind, reason] of Object.entries({
      not_configured: '未配置凭证',
      auth: '凭证不可用',
      quota: '额度不足',
      rate_limit: '限流',
      timeout: '超时',
      unavailable: '服务不可用',
      invalid_response: '响应无效',
      unsupported: '接口未覆盖',
      empty: '无匹配数据',
    })) assert.equal(await route(`ERROR:${kind}`), `测试数据源（${reason}）`);

    assert.equal(await route('CRASH'), '测试数据源（调用失败）');
    assert.equal(await route('NOROWS'), '测试数据源（无匹配数据）');
    assert.equal(await route('UNSUPPORTED'), '没有已配置且支持该请求的数据源');
    // Wrong arguments stop the search, and the provider's own message reaches the caller as a tool result.
    assert.deepEqual(await call('ERROR:invalid_input'), { isError: true, content: [{ type: 'text', text: 'fake invalid_input' }] });
  } finally {
    unregister();
  }
});

test('registering joins the default order; unregistering restores everything', async () => {
  const before = parseSourcePriority();
  const unregister = registerFakeProvider();
  try {
    const after = parseSourcePriority();
    assert.deepEqual(after.filter(id => id !== 'fakesource'), before);
    assert.ok(after.indexOf('twingly') < after.indexOf('fakesource'));
    assert.ok(after.indexOf('fakesource') < after.indexOf('qveris'));
    assert.equal(parseSourcePriority('fakesource')[0], 'fakesource');
    assert.deepEqual(
      names(await runWithRequestContext({ fakeToken: TOKEN }, async () => getAvailableToolList())),
      ['index_data', 'futures_data'],
    );
  } finally {
    unregister();
  }
  assert.deepEqual(parseSourcePriority(), before);
  assert.deepEqual([...getSourcePriority()], before);
});

test('registration rejects anything that could mix up two sources', () => {
  const variant = changes => ({ ...fakeProvider, ...changes });
  const credential = changes => ({ credentials: [{ ...fakeProvider.credentials[0], ...changes }] });
  const count = listProviders().length;
  for (const [provider, message] of [
    [variant({ id: 'tushare' }), /already registered/],
    [variant({ id: 'Fake Source' }), /Invalid provider id/],
    [variant(credential({ header: 'x-tushare-token' })), /both claim credential header:/],
    [variant(credential({ header: 'x-api-key' })), /both claim credential header:/],
    [variant(credential({ env: 'TUSHARE_TOKEN' })), /both claim credential env:/],
    [variant(credential({ field: 'tushareToken' })), /both claim credential field:/],
    [variant(credential({ header: 'X-Fake-Source-Token' })), /lower-case/],
    [variant({ credentialAliases: { fakeToken: { bearer: true } } }), /both claim credential bearer/],
    [variant({ credentialAliases: { other: {} } }), /unknown credential/],
  ]) assert.throws(() => registerProvider(provider), message);
  assert.equal(listProviders().length, count);
});
