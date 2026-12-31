import assert from 'node:assert/strict';
import test from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { callTushare, incompleteNotice, newestDay, newestDayComplete, TushareApiError } from '../../build/providers/tushare/client.js';
import { TUSHARE_CONFIG } from '../../build/providers/tushare/config.js';
import { dateWindow, shanghaiToday, shiftDate } from '../../build/providers/tushare/dates.js';
import { shown, sumOf, totalOf } from '../../build/providers/tushare/figures.js';
import { describeFailure } from '../../build/utils/failure.js';

const FIELDS = ['ts_code', 'trade_date'];
const rows = Array.from({ length: 25 }, (_, index) => ({ ts_code: `S${index}`, trade_date: String(20260130 - Math.floor(index / 10)) }));

const real = { fetch: globalThis.fetch, log: console.log, warn: console.warn };

/**
 * Stands in for the upstream: `limit` rows per request, `offset` for the rest and
 * `has_more` as described in https://tushare.pro/document/1?doc_id=130.
 */
function upstream(t, { limit = 10, reply = {}, hasMoreInside = true } = {}) {
  t.after(() => { globalThis.fetch = real.fetch; console.log = real.log; console.warn = real.warn; });
  console.log = console.warn = () => {};
  const requests = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const special = reply[requests.length];
    if (special) return special(init);
    const offset = body.params.offset ?? 0;
    const page = rows.slice(offset, offset + limit);
    const more = { has_more: offset + limit < rows.length };
    return new Response(JSON.stringify({ code: 0, msg: '', ...(!hasMoreInside && more), data: { fields: FIELDS, items: page.map(row => FIELDS.map(field => row[field])), ...(hasMoreInside && more) } }));
  };
  return requests;
}
const call = (...args) => runWithRequestContext({ tushareToken: 'test' }, () => callTushare(...args));

test('all pages are fetched with offset, wherever has_more is placed', async t => {
  for (const hasMoreInside of [true, false]) {
    const requests = upstream(t, { hasMoreInside });
    const result = await call('daily', { ts_code: 'X' }, 'ts_code,trade_date');
    assert.deepEqual(result, { data: rows, fields: FIELDS, truncated: false });
    assert.deepEqual(requests.map(request => request.params), [{ ts_code: 'X' }, { ts_code: 'X', offset: 10 }, { ts_code: 'X', offset: 20 }]);
    assert.ok(requests.every(request => request.api_name === 'daily' && request.token === 'test' && request.fields === 'ts_code,trade_date'));
    assert.equal(incompleteNotice(result), '');
  }
});

test('one page without has_more is one request and complete', async t => {
  const requests = upstream(t, { limit: 100 });
  assert.equal((await call('daily', {})).truncated, false);
  assert.equal(requests.length, 1);
  assert.equal('fields' in requests[0], false);
});

test('rows that cannot be fetched are reported, never dropped silently', async t => {
  const error = message => () => new Response(JSON.stringify({ code: 40203, msg: message, data: null }));
  upstream(t, { reply: { 2: error('抱歉，您每分钟最多访问该接口200次') } });
  const limited = await call('block_trade', {});
  assert.equal(limited.data.length, 10);
  assert.equal(limited.truncated, true);
  assert.match(incompleteNotice(limited), /数据不完整：上游还有更多记录，本结果只含 10 条（20260130 至 20260130）/);

  // An interface that ignores offset repeats its first page; that must neither loop nor duplicate rows.
  const firstPage = () => new Response(JSON.stringify({ code: 0, data: { fields: FIELDS, items: [['A', '20260130'], ['B', '20260129']], has_more: true } }));
  const requests = upstream(t, { reply: { 1: firstPage, 2: firstPage } });
  const repeated = await call('stk_mins', {});
  assert.deepEqual([repeated.data.length, repeated.truncated, requests.length], [2, true, 2]);
});

test('all pages share one deadline', async t => {
  const timeout = TUSHARE_CONFIG.TIMEOUT;
  t.after(() => { TUSHARE_CONFIG.TIMEOUT = timeout; });
  TUSHARE_CONFIG.TIMEOUT = 50;
  const hang = init => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));

  upstream(t, { reply: { 2: hang } });
  const partial = await call('daily', {});
  assert.deepEqual([partial.data.length, partial.truncated], [10, true]);

  upstream(t, { reply: { 1: hang } });
  await assert.rejects(call('daily', {}), error => describeFailure(error).kind === 'timeout');
});

test('paging ends early once the newest day is complete', async t => {
  const requests = upstream(t, { limit: 15 });
  const latest = newestDay(await call('margin_secs', {}, undefined, { enough: newestDayComplete }));
  assert.equal(requests.length, 1);
  assert.deepEqual([latest.date, latest.data.length, latest.truncated], ['20260130', 10, false]);
  // Oldest first says nothing about the newest day, so paging has to go on.
  assert.equal(newestDayComplete([...rows].reverse()), false);
  assert.equal(newestDayComplete([]), false);
  // Nor does a list by security: the next security may have rows of the newest day.
  const byStock = ['20260130', '20260129', '20260130', '20260129'].map(trade_date => ({ trade_date }));
  assert.equal(newestDayComplete(byStock), false);
  assert.equal(newestDay({ data: byStock, fields: FIELDS, truncated: true }).truncated, true);
  assert.equal(newestDay({ data: rows.slice(0, 5), fields: FIELDS, truncated: true }).truncated, true);
});

test('the reason for a refusal comes from the upstream message, not from our own wording', async t => {
  for (const [message, kind] of [
    ['抱歉，您没有接口访问权限，权限的具体详情访问：https://tushare.pro/document/1?doc_id=108。', 'quota'],
    ['抱歉，您每分钟最多访问该接口200次，权限的具体详情访问：https://tushare.pro/document/1?doc_id=108。', 'rate_limit'],
    ['您的token不对，请确认。', 'auth'],
  ]) {
    upstream(t, { reply: { 1: () => new Response(JSON.stringify({ code: 40203, msg: message, data: null })) } });
    await assert.rejects(call('moneyflow_mkt_dc', {}), error => {
      assert.ok(error instanceof TushareApiError);
      assert.equal(error.code, 40203);
      assert.equal(describeFailure(error).kind, kind, message);
      return true;
    });
  }
  upstream(t, { reply: { 1: () => new Response('busy', { status: 429 }) } });
  await assert.rejects(call('news', {}), error => describeFailure(error).reason === '访问频次超限（HTTP 429）');
});

test('a default period counts back from the end that is used', () => {
  assert.deepEqual(dateWindow({ end_date: '20240131' }, { months: 1 }), { start_date: '20231231', end_date: '20240131' });
  assert.deepEqual(dateWindow({}, { days: 30 }, '20260110'), { start_date: '20251211', end_date: '20260110' });
  assert.deepEqual(dateWindow({ start_date: '20240101' }, { months: 1 }, '20240301'), { start_date: '20240101', end_date: '20240301' });
  assert.equal(shiftDate('20260331', { months: -1 }), '20260228');
  assert.equal(shiftDate('20240229', { months: -12 }), '20230228');
  // 01:00 on 1 January in Shanghai is still 31 December in UTC.
  assert.equal(shanghaiToday(new Date('2025-12-31T17:00:00Z')), '20260101');
});

test('missing figures stay missing in text and in sums', () => {
  assert.deepEqual([null, undefined, '', 0, 4.35].map(value => shown(value, '%')), ['N/A', 'N/A', 'N/A', '0%', '4.35%']);
  assert.equal(sumOf([1, null, '2.5']), 3.5);
  assert.equal(sumOf([null, undefined]), undefined);
  assert.equal(totalOf([1, null]), undefined);
  assert.equal(totalOf([1, 2]), 3);
});
