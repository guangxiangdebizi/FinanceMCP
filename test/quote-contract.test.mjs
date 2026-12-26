import assert from 'node:assert/strict';
import test from 'node:test';
import { runWithRequestContext } from '../build/config.js';
import { dispatchTool } from '../build/dispatch.js';
import { responses, toolResult } from './helpers/gildata.mjs';

// Replay the BYD price example from quotes.test.mjs in both adapters' wire formats.
// These are controlled unit/adjustment checks, not live cross-provider observations.
const code = '002594.SZ';
const days = ['20250725', '20250728', '20250729'];
const closes = [337.93, 337, 111.42];
const previous = [342.72, 337.93, 111.01];
const credentials = { tushareToken: 'offline', gildataToken: 'offline', qverisApiKey: 'offline' };
const request = (priority, adjust, end_date = days[2]) => runWithRequestContext({
  ...credentials, sourcePriority: priority,
}, () => dispatchTool('stock_data', { code, market_type: 'cn', start_date: days[0], end_date, adjust, view: 'compact' }));

function replay(t, { missing = [], failFactors = false } = {}) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body);
    const api = body.api_name ?? body.params?.name;
    calls.push(api);
    if (api === 'StockDailyQuote') {
      const sample = responses.StockDailyQuote;
      const rows = days.map((date, i) => ({
        ...sample.rows[0], tradingday: date.replace(/(....)(..)(..)/, '$1-$2-$3'), stockcode: '002594', gilcode: code,
        closeprice: closes[i], prevcloseprice: missing.includes('gildata') ? null : previous[i],
      })).filter(row => row.tradingday <= body.params.arguments.endDate);
      return Response.json({ jsonrpc: '2.0', id: body.id, ...toolResult({ ...sample, rows, returned: rows.length }) });
    }
    const reply = (fields, items) => Response.json({ code: 0, data: { fields, items } });
    if (api === 'daily') return reply(['ts_code', 'trade_date', 'close', 'pre_close', 'vol', 'amount'],
      days.map((day, i) => [code, day, closes[i], missing.includes('tushare') ? null : previous[i], 100, 5000])
        .filter(row => row[1] <= body.params.end_date));
    if (api === 'adj_factor') {
      if (failFactors) throw Error('unavailable');
      return reply(['trade_date', 'adj_factor'], []);
    }
    if (api === 'stock_basic') return reply(['ts_code', 'name'], []);
    throw Error('unexpected endpoint');
  });
  return calls;
}

test('both source orders give the same daily basis and closing prices on either side of the ex-date', async t => {
  const calls = replay(t);
  for (const end of days.slice(1)) {
    for (const adjust of ['qfq', 'none', 'hfq']) {
      const outputs = [];
      for (const order of [['gildata', 'tushare'], ['tushare', 'gildata']]) {
        const result = await request(['qveris', ...order], adjust, end);
        assert.equal(result.structuredContent.source, order[0], result.content[0].text);
        const { series, basis } = result._meta['finance-mcp/dailyQuote'];
        assert.deepEqual(basis, result.structuredContent.basis);
        assert.equal(basis.adjust, adjust);
        assert.equal(basis.baseDate, adjust === 'none' ? null : adjust === 'qfq' ? end : days[0]);
        assert.deepEqual(series.map(row => row.date), days.filter(day => day <= end));
        if (adjust === 'qfq' && end === days[2]) assert.ok(Math.abs(series[1].close - 111.01) < 1e-9);
        if (adjust === 'none' || end === days[1]) assert.deepEqual(series.map(row => row.close), closes.slice(0, series.length));
        if (order[0] === 'tushare') {
          assert.equal(series[0].volume, 10000);
          assert.equal(series[0].amount, 5000000);
        }
        outputs.push({ basis, prices: series.map(row => row.close) });
      }
      assert.deepEqual(outputs[0], outputs[1]);
    }
  }
  assert.ok(calls.every(name => ['daily', 'adj_factor', 'stock_basic', 'StockDailyQuote'].includes(name)));
});

test('explicit qfq skips a source with a broken factor chain; implicit adjustment preserves legacy output', async t => {
  replay(t, { missing: ['tushare'] });
  const priority = ['tushare', 'qveris', 'gildata'];
  const adjusted = await request(priority, 'qfq');
  assert.equal(adjusted.structuredContent.source, 'gildata');
  assert.match(adjusted.content[0].text, /复权因子不全/);
  assert.equal(adjusted.structuredContent.basis.adjust, 'qfq');
  const legacy = await request(priority);
  assert.equal(legacy.structuredContent.source, 'tushare');
  assert.equal(legacy.structuredContent.basis.adjust, 'none');
  assert.match(legacy.content[0].text, /价格未复权/);
});

test('no compatible adjustment returns the failed route, never unadjusted figures', async t => {
  replay(t, { missing: ['tushare', 'gildata'], failFactors: true });
  const result = await request(['gildata', 'tushare', 'qveris'], 'qfq');
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /缺少除权昨收价/);
  assert.match(result.content[0].text, /复权因子请求失败/);
  assert.equal(result.structuredContent.source, null);
  assert.equal(result._meta, undefined);
});
