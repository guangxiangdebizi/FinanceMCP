import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';

const { close, high, low } = JSON.parse(readFileSync(new URL('../fixtures/indicators.json', import.meta.url), 'utf8'));
const day = index => new Date(Date.UTC(2026, 11, 21) - (close.length - 1 - index) * 86400000).toISOString().slice(0, 10).replace(/-/g, '');
const FIELDS = ['ts_code', 'trade_date', 'open', 'high', 'low', 'close', 'pre_close', 'change', 'pct_chg', 'vol', 'amount'];

/** `daily` answers oldest first on purpose; the tool must not depend on the order. */
function stub(t, { factor = () => 1, extra = {} } = {}) {
  const asked = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (_url, init) => {
    const { api_name: api, params } = JSON.parse(init.body);
    asked.push({ api, params });
    const answer = (fields, items) => new Response(JSON.stringify({ code: 0, data: { fields, items } }));
    const inRange = close.map((_, index) => index).filter(index => day(index) >= params.start_date && day(index) <= params.end_date);
    if (api === 'adj_factor') return answer(['trade_date', 'adj_factor', 'ts_code'], inRange.map(index => [day(index), factor(index), params.ts_code]).filter(([, value]) => value));
    if (extra[api]) return answer(...extra[api]);
    if (['daily', 'weekly'].includes(api)) {
      return answer(FIELDS, inRange.map(index => [params.ts_code, day(index), close[index], high[index], low[index], close[index], close[index], 0, 0, 100, 5000]));
    }
    return answer(['ts_code', 'name'], []);
  };
  return asked;
}

const run = async args => (await runWithRequestContext({ tushareToken: 'test' }, () => dispatchTool('stock_data', { code: '600519.SH', market_type: 'cn', ...args }))).content[0].text;
const table = text => {
  const lines = text.split('\n').filter(line => line.startsWith('|')).map(line => line.slice(1, -1).split('|').map(cell => cell.trim()));
  return lines.slice(2).map(cells => Object.fromEntries(lines[0].map((name, index) => [name, cells[index]])));
};
const LAST_DAYS = { start_date: day(close.length - 3), end_date: day(close.length - 1) };

test('indicators match the reference whatever order Tushare answers in', async t => {
  stub(t);
  const text = await run({ ...LAST_DAYS, indicators: 'macd(12, 26, 9) rsi(14)' });
  const rows = table(text);
  assert.deepEqual(rows.map(row => row['交易日期']), [day(close.length - 1), day(close.length - 2), day(close.length - 3)]);
  assert.equal(rows[0]['RSI'], '33.79');
  assert.ok(Math.abs(Number(rows[0]['MACD']) - 1362.7144) < 0.05, rows[0]['MACD']);
  assert.equal(rows[0]['成交额(万元)'], '500.00'); // 5000 千元
  assert.match(text, /（前复权）/);
});

test('forward adjustment uses ex-rights previous close when a factor is missing', async t => {
  const half = close.length - 2;
  stub(t, { factor: index => (index < half ? 1 : 2) });
  const rows = table(await run(LAST_DAYS));
  assert.equal(Number(rows[0]['收盘']), close.at(-1));
  assert.ok(Math.abs(Number(rows[2]['收盘']) - close.at(-3) / 2) < 1e-4);

  stub(t, { factor: index => (index === half ? 0 : 2) });
  const legacy = await run(LAST_DAYS);
  assert.match(legacy, /复权因子不全，价格未复权/);
  assert.equal(Number(table(legacy)[2]['收盘']), close.at(-3));
  const text = await run({ ...LAST_DAYS, adjust: 'qfq' });
  assert.match(text, /除权昨收价推算/);
  assert.ok(Math.abs(Number(table(text)[2]['收盘']) - close.at(-1)) < 1e-4);
});

test('zero is shown as zero and only missing values as N/A', async t => {
  stub(t, { extra: { cb_daily: [[...FIELDS, 'cb_over_rate'], [['X', LAST_DAYS.end_date, 100, 101, 99, 100, 100, 0, 0, 0, 12.5, null]]] } });
  const [row] = table(await run({ ...LAST_DAYS, code: '113008.SH', market_type: 'convertible_bond' }));
  assert.deepEqual([row['涨跌'], row['涨跌幅(%)'], row['成交量(手)'], row['成交金额(万元)'], row['转股溢价率(%)']], ['0', '0', '0', '12.50', 'N/A']);
});

test('weekly bars request enough weeks for the indicator to settle', async t => {
  const asked = stub(t);
  await run({ start_date: '20261201', end_date: '20261221', timeframe: 'weekly', indicators: 'macd(12,26,9)' });
  const { params } = asked.find(item => item.api === 'daily');
  assert.ok(params.start_date < '20240801', params.start_date);
});
