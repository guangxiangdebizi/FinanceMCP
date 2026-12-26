import assert from 'node:assert/strict';
import test from 'node:test';

import { runWithRequestContext } from '../build/config.js';
import { dispatchTool } from '../build/dispatch.js';
import { fromBuiltinResult } from '../build/providers/builtin.js';
import { ProviderError } from '../build/providers/types.js';
import { failed, failureOf, invalidInput } from '../build/utils/failure.js';

const result = text => ({ content: [{ type: 'text', text }] });
const textOf = answer => answer.content.map(item => item.text).join('\n');
const call = (tool, args, credentials = {}) => runWithRequestContext(credentials, () => dispatchTool(tool, args));

/** Replaces the network for one test; `requests` collects what was asked. */
function stub(t, answer) {
  const realFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => { requests.push({ url: String(url), init }); return answer(String(url), init); };
  t.after(() => { globalThis.fetch = realFetch; });
  return requests;
}

const HEADLINES = ['某公司获取药品注册批件失败，股价跌停', '投资者查询账户余额失败，券商致歉', '错误信息：某平台误发公告', '❌ 今日跌停榜'];

test('the wording of a result never turns it into a failure', () => {
  for (const headline of HEADLINES) {
    const original = result(`# 7x24 热点\n\n央行公告\n---\n${headline}\n---\n沪指收涨`);
    assert.equal(fromBuiltinResult(original).original, original);
  }
  // One of several sections failed; the rest is still an answer.
  const partial = result('# 基金基本信息\n沪深300ETF\n\n# 基金经理\n❌ 查询失败: 没有权限');
  assert.equal(fromBuiltinResult(partial).original, partial);
  assert.equal(fromBuiltinResult(result('暂无数据')).kind, 'text');
});

test('failed() always marks a result, also when the cause is unknown', () => {
  const unknown = failed(new Error('something new'), result('看起来正常的文字'));
  assert.deepEqual(failureOf(unknown), { kind: 'unavailable' });
  assert.throws(() => fromBuiltinResult(unknown), error => (
    error instanceof ProviderError && error.kind === 'unavailable' && error.reason === undefined && !/something new/.test(error.message)
  ));
  assert.throws(() => fromBuiltinResult({ ...result('x'), isError: true }), ProviderError);
  assert.equal(JSON.stringify(unknown), JSON.stringify(result('看起来正常的文字')), 'the marker is not serialized');
});

test('invalidInput() reaches the router as invalid_input with its message', () => {
  const marked = failed(invalidInput('freq 应为 1min、5min、15min、30min 或 60min'), result('x'));
  assert.throws(() => fromBuiltinResult(marked), error => (
    error.kind === 'invalid_input' && error.message === 'freq 应为 1min、5min、15min、30min 或 60min'
  ));
});

test('a news feed survives a headline that sounds like an error', async t => {
  stub(t, () => new Response(JSON.stringify({ code: 0, msg: '', data: {
    fields: ['datetime', 'content', 'title', 'channels'],
    items: [['2026-12-26 10:00:00', '央行开展逆回购操作', '央行开展逆回购操作', ''], ['2026-12-26 10:01:00', HEADLINES[0], HEADLINES[0], '']],
  } })));
  const feed = await call('hot_news_7x24', {}, { tushareToken: 'offline' });
  assert.ok(!feed.isError, textOf(feed));
  assert.match(textOf(feed), /获取药品注册批件失败/);
});

test('wrong arguments are named to the caller, and nothing is sent', async t => {
  const requests = stub(t, () => new Response('[]'));
  for (const [args, message] of [
    [{ start_date: '2026-12-01' }, /^参数 start_date 应为有效的日期，格式 YYYYMMDD/],
    [{ end_date: '20260230' }, /^参数 end_date 应为有效的日期/],
    [{ indicators: 'rsi(14); drop' }, /^参数 indicators 应写成 macd\(12,26,9\)/],
  ]) {
    const refused = await call('stock_data', { code: 'BTCUSDT', market_type: 'crypto', ...args });
    assert.equal(refused.isError, true);
    assert.match(textOf(refused), message);
    assert.doesNotMatch(textOf(refused), /没有可用的数据源|2026-12-01|drop/, 'no outage wording and no echo of the refused value');
  }
  const news = await call('finance_news', {});
  assert.equal(news.isError, true);
  assert.match(textOf(news), /请填写 query/);
  assert.deepEqual(requests, []);
});
