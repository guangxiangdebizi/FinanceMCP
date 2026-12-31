import assert from 'node:assert/strict';
import test from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { describeFailure } from '../../build/utils/failure.js';

const range = { start_date: '20250101', end_date: '20250110' };
const minutes = { start_datetime: '20250102093000', end_datetime: '20250102100000', freq: '1min' };

/** One ordinary call per builtin tool that talks to an upstream API. */
const CALLS = [
  ['stock_data', { code: '000001.SZ', market_type: 'cn', ...range }],
  ['stock_data', { code: 'BTCUSDT', market_type: 'crypto', ...range }],
  ['stock_data_minutes', { code: '000001.SZ', market_type: 'cn', ...minutes }],
  ['stock_data_minutes', { code: 'BTCUSDT', market_type: 'crypto', ...minutes }],
  ['index_data', { code: '000300.SH', ...range }],
  ['macro_econ', { indicator: 'cpi', ...range }],
  ['company_performance', { ts_code: '000001.SZ', data_type: 'forecast', ...range }],
  ['company_performance', { ts_code: '000001.SZ', data_type: 'mainbz', ...range }],
  ['company_performance_hk', { ts_code: '00700.HK', data_type: 'income', ...range }],
  ['company_performance_us', { ts_code: 'AAPL', data_type: 'income', ...range }],
  ['fund_data', { ts_code: '159919.SZ', data_type: 'nav', ...range }],
  ['fund_manager_by_name', { name: '张坤' }],
  ['convertible_bond', { data_type: 'info', ts_code: '113008.SH' }],
  ['block_trade', { code: '000001.SZ', ...range }],
  ['money_flow', { query_type: 'stock', ts_code: '000001.SZ', ...range }],
  ['margin_trade', { data_type: 'margin', ...range }],
  ['dragon_tiger_inst', { trade_date: '20250102' }],
  ['csi_index_constituents', { index_code: '000300.SH', ...range }],
];

async function answers(fakeFetch) {
  const realFetch = globalThis.fetch;
  const silenced = { log: console.log, warn: console.warn, error: console.error };
  globalThis.fetch = fakeFetch;
  console.log = console.warn = console.error = () => {};
  try {
    const out = [];
    for (const [name, args] of CALLS) {
      const result = await runWithRequestContext({ tushareToken: 'secret-token-value' }, () => dispatchTool(name, args));
      out.push([`${name} ${args.market_type ?? args.data_type ?? ''}`.trim(), result]);
    }
    return out;
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(console, silenced);
  }
}

test('a network failure names its error code in every tool', async () => {
  const offline = async () => {
    const cause = Object.assign(new Error('connect ECONNRESET 203.0.113.1:443'), { code: 'ECONNRESET' });
    throw new TypeError('fetch failed', { cause });
  };
  for (const [name, result] of await answers(offline)) {
    const text = result.content[0].text;
    assert.match(text, /网络连接失败（ECONNRESET）/, `${name}: ${text.slice(0, 200)}`);
    assert.equal(result.isError, true, name);
    assert.doesNotMatch(text, /203\.0\.113\.1|secret-token-value/, name);
  }
});

test('a rejected Tushare token is reported as such by every Tushare tool', async () => {
  const rejected = async () => new Response(
    JSON.stringify({ code: 40101, data: null, msg: '您的token不对，请确认。' }),
    { headers: { 'content-type': 'application/json' } },
  );
  for (const [name, result] of await answers(rejected)) {
    if (name.endsWith('crypto')) continue;
    const text = result.content[0].text;
    assert.match(text, /Token 无效/, `${name}: ${text.slice(0, 300)}`);
    assert.doesNotMatch(text, /secret-token-value/, name);
  }
});

test('reasons come from a fixed list and never quote the upstream message', () => {
  const secret = 'abc123secret';
  for (const message of [
    `Tushare API错误: 您的token不对 ${secret}`,
    `抱歉，您每分钟最多访问该接口200次 ${secret}`,
    `抱歉，您没有访问该接口的权限 ${secret}`,
    `Tushare API请求失败: 503 ${secret}`,
  ]) {
    assert.doesNotMatch(describeFailure(new Error(message)).reason, new RegExp(secret));
  }
  assert.equal(describeFailure(new Error(`unexpected ${secret}`)), undefined);
  assert.equal(describeFailure(Object.assign(new Error(secret), { code: secret })), undefined);
});
