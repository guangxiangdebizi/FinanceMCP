import assert from 'node:assert/strict';
import test from 'node:test';

import { fundData } from '../../build/tools/fundData.js';
import { ask, linesOf, official, paged, refused, rowsOf, tablesOf } from '../helpers/tushare-upstream.mjs';

// Rows without a source are invented; official rows come from fixtures/tushare/official-samples.json.
const fund = (data_type, args, upstream) => ask('fund_data', { ts_code: '510300.SH', data_type, ...args }, upstream);
const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()).slice(0, 4));

test('holdings of one period are one list, although they are announced in two parts', async () => {
  const rows = rowsOf(official.fund_portfolio);
  assert.equal(new Set(rows.map(row => row.ann_date)).size, 2);
  const corrected = { ...rows.at(-1), ann_date: '20180901', stk_mkv_ratio: 1.23 };
  const { text, requests } = await fund('portfolio', { ts_code: '001753.OF', period: '20180630' }, { fund_portfolio: [...rows, corrected] });
  assert.deepEqual(requests[0].params, { ts_code: '001753.OF', period: '20180630' });
  const tables = tablesOf(text);
  assert.equal(tables.length, 1);
  assert.match(text, /持仓股票数量: 11只/);
  assert.equal(tables[0][0]['股票代码'], '300208.SZ');
  assert.equal(tables[0].find(row => row['股票代码'] === corrected.symbol)['占股票市值比(%)'], '1.23');
});

test('fund shares are in 万份 without a second 万, and zero is a figure', async () => {
  // fd_share: official sample of doc_id=207
  const fund_nav = [{ nav_date: '20200214', unit_nav: 1.022 }, { nav_date: '20200213', unit_nav: 1.02 }];
  const fund_share = [{ trade_date: '20200214', fd_share: 206733.2898 }, { trade_date: '20200213', fd_share: 0 }];
  const { text } = await fund('nav', { ts_code: '150018.SZ', start_date: '20200101' }, { fund_nav, fund_share });
  assert.deepEqual(tablesOf(text)[0].map(row => row['基金份额(万份)']), ['206,733.29', '0']);
});

test('net values stay when the share count is refused, and the gap is named', async () => {
  const { text, isError } = await fund('nav', {}, { fund_nav: [{ nav_date: '20250110', unit_nav: 4.5 }], fund_share: refused });
  assert.equal(isError, false);
  assert.match(text, /\| 20250110 \| 4\.5000/);
  assert.match(text, /基金份额未取得：账号积分或权限不足/);
  assert.doesNotMatch(text, /secret-detail/);
});

test('fund prices and MACD keep their decimals', async () => {
  const { text } = await fund('factor', { start_date: '20241231' }, { fund_factor_pro: [{ trade_date: '20241231', close: 1.104, vol: 9786543, ma_bfq_5: 1.1252, macd_bfq: -0.0048 }] });
  const [row] = tablesOf(text)[0];
  assert.deepEqual([row['收盘'], row.MA5, row.MACD, row['成交量(手)']], ['1.1040', '1.1252', '-0.0048', '9,786,543']);
});

test('the default start is named and counts from the end that is asked for', async () => {
  const none = await fund('nav', {}, { fund_nav: [{ nav_date: `${year}0110`, unit_nav: 4 }] });
  assert.deepEqual(none.requests[0].params, { ts_code: '510300.SH', start_date: `${year - 1}0101` });
  assert.match(none.text, new RegExp(`未指定起始日期，基金净值默认从 ${year - 1}0101 起`));
  const past = await fund('nav', { end_date: '20201231' }, {});
  assert.deepEqual(past.requests[0].params, { ts_code: '510300.SH', start_date: '20190101', end_date: '20201231' });
  const explicit = await fund('nav', { start_date: '20150101' }, {});
  assert.doesNotMatch(explicit.text, /默认/);
});

test('all fund dividends are shown unless a range is given', async () => {
  const fund_div = ['20190110', '20230110', '20260110'].map(ann_date => ({ ann_date, div_cash: 0.074 }));
  assert.match((await fund('dividend', {}, { fund_div })).text, /数据条数: 3/);
  assert.match((await fund('dividend', { end_date: '20231231' }, { fund_div })).text, /数据条数: 2/);
});

test('one refused part of an overview leaves the others standing', async () => {
  const { text, isError } = await fund('all', {}, { fund_basic: [{ ts_code: '510300.SH', name: '300ETF' }], fund_portfolio: refused });
  assert.equal(isError, false);
  assert.match(text, /300ETF/);
  assert.match(text, /# 基金持仓\n⚠️ 本部分未取得：账号积分或权限不足/);
  assert.match(text, /# 基金分红\n没有符合条件的记录/);
  assert.equal((await fund('all', {}, { fund_basic: refused })).isError, true);
});

test('funds outside the exchange are looked up in their own market', async () => {
  const market = async ts_code => (await fund('basic', { ts_code }, {})).requests[0].params.market;
  assert.equal(await market('001753.of'), 'O');
  assert.equal(await market('510300.SH'), 'E');
});

test('every fund company can be found by name, and closed ones are marked', async () => {
  const fund_company = Array.from({ length: 203 }, (_, index) => ({ name: `基金公司${index + 1}`, reg_capital: 20000, end_date: index === 5 ? '20150630' : null }));
  const all = tablesOf((await fund('company', { ts_code: undefined }, { fund_company })).text)[0];
  assert.equal(all.length, 203);
  assert.deepEqual([all[5]['终止日期'], all[6]['终止日期']], ['20150630', '存续']);
  const one = tablesOf((await fund('company', { ts_code: undefined, name: '公司150' }, { fund_company })).text)[0];
  assert.deepEqual(one.map(row => row['管理人']), ['基金公司150']);
});

test('quarters are sent the way the source stores them, and all pages are fetched', async () => {
  const rows = Array.from({ length: 1200 }, (_, rank) => ({ year: 2021, quarter: 'Q1', inst_name: `机构${rank}`, rank }));
  const page = paged(rows, 500);
  const { text, requests } = await fund('sales_volume', { ts_code: undefined, year: '2021', quarter: '1' }, { fund_sales_vol: page });
  assert.deepEqual(requests[0].params, { year: '2021', quarter: 'Q1' });
  assert.match(text, /数据条数: 1200/);
  const wrong = await fund('sales_volume', { ts_code: undefined, quarter: '5' }, {});
  assert.match(wrong.text, /quarter 应为 1 到 4/);
});

test('a query that would match every fund is refused before it is sent', async () => {
  for (const [type, hint] of [['basic', /需要 ts_code/], ['dividend', /需要 ts_code/], ['nav', /需要 ts_code[^\n]*或 period/], ['portfolio', /需要 ts_code[^\n]*或 period/], ['all', /需要 ts_code/]]) {
    const { text, isError, requests } = await fund(type, { ts_code: undefined }, {});
    assert.equal(isError, true, type);
    assert.equal(requests.length, 0, type);
    assert.match(text, hint, type);
  }
  assert.equal((await fund('nav', { ts_code: undefined, period: '20250110' }, {})).requests[0].params.nav_date, '20250110');
});

test('the schema calls 30 September the third quarter', () => {
  const { period, start_date } = fundData.parameters.properties;
  assert.match(period.description, /'20220930'表示2022年三季报/);
  assert.doesNotMatch(start_date.description, /返回所有历史数据/);
});

test('every column that is requested is shown', async () => {
  const internal = new Set(['ts_code']);
  const isDate = field => /date|_anndate$/.test(field);
  for (const type of fundData.parameters.properties.data_type.enum.filter(name => name !== 'all')) {
    const answer = values => fund(type, {}, new Proxy({}, { get: (_target, api) => () => (api === 'fund_share' ? [] : [{ ts_code: '510300.SH', ...values }]) }));
    for (const field of (await answer({})).requests[0].fields.split(',').filter(name => !internal.has(name))) {
      const [one, other] = await Promise.all((isDate(field) ? ['20240101', '20240202'] : [123456, 234567]).map(async value => (await answer({ [field]: value })).text));
      assert.notEqual(one, other, `${type}.${field}`);
    }
  }
});
