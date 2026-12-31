import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { stubFetch } from '../helpers/open-sources.mjs';

async function invoke(tool, args, credentials = {}) {
  const result = await runWithRequestContext(credentials, () => dispatchTool(tool, args));
  return { isError: result.isError === true, text: result.content[0].text };
}

const quote = {
  fields: ['ts_code', 'trade_date', 'open', 'high', 'low', 'close', 'pre_close', 'change', 'pct_chg', 'vol', 'amount'],
  items: [['02800.HK', '20261224', 25, 25.4, 24.9, 25.2, 25, 0.2, 0.8, 1000, 25200]],
};
/** Upstream recall for 02800.HK offers only a neighbour. */
const recall = (keywords, candidates) => ({ code: 0, results: keywords.map(({ keyword }) => ({ keyword, candidates })) });

test('a code one source does not know is asked for in the next one', async t => {
  let quotes = quote;
  stubFetch(t, (url, _count, init) => {
    const body = JSON.parse(init.body);
    if (!url.includes('gildata')) return { code: 0, msg: '', data: quotes };
    const candidates = [{ code: '3', ref_code: '02801.HK', caption: '安硕中国', keywords: '02801' }];
    return { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(recall(body.params.arguments.recall_list, candidates)) }] } };
  });
  const args = { code: '02800.HK', market_type: 'hk', start_date: '20261201', end_date: '20261224' };
  const credentials = { gildataToken: 'g', tushareToken: 't', sourcePriority: ['gildata', 'tushare'] };

  const found = await invoke('stock_data', args, credentials);
  assert.equal(found.isError, false, found.text);
  assert.match(found.text, /恒生聚源（代码 02800\.HK 没有完全匹配的标的，候选：安硕中国（02801\.HK，内码 3）） → Tushare（成功）/);

  // Nobody has it: the caller still sees the candidates, and both sources.
  quotes = { fields: quote.fields, items: [] };
  const missing = await invoke('stock_data', args, credentials);
  assert.match(missing.text, /候选：安硕中国/);
  assert.match(missing.text, /Tushare/);
});

test("Baidu's captcha page is a failed search, not an absence of news", async t => {
  let page = readFileSync(new URL('../fixtures/open-sources/baidu-captcha.html', import.meta.url), 'utf8');
  stubFetch(t, () => new Response(page, { headers: { 'Content-Type': 'text/html' } }));
  const blocked = await invoke('finance_news', { query: '宁德时代' });
  assert.ok(blocked.isError);
  assert.match(blocked.text, /公开新闻源（百度要求人机验证，这次没有搜成，不代表没有相关新闻）/);

  page = '<html><title>百度资讯搜索_宁德时代</title><body>没有结果</body></html>';
  const none = await invoke('finance_news', { query: '宁德时代' });
  assert.equal(none.isError, false);
  assert.match(none.text, /未找到相关财经新闻/);
});

test('an unreachable news site is a failure too', async t => {
  for (const [answer, reason] of [
    [() => new Response('', { status: 503 }), /上游返回 HTTP 503/],
    [() => { throw new TypeError('fetch failed'); }, /网络连接失败/],
    [() => { throw new DOMException('late', 'TimeoutError'); }, /请求超时/],
  ]) {
    stubFetch(t, answer);
    const { isError, text } = await invoke('finance_news', { query: '宁德时代' });
    assert.ok(isError);
    assert.match(text, reason);
  }
});
