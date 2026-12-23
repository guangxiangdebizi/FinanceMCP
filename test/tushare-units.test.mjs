import assert from 'node:assert/strict';
import test from 'node:test';

import { runWithRequestContext } from '../build/config.js';
import { dispatchTool } from '../build/dispatch.js';
import { cashDividendsByYear, compoundReturn } from '../build/providers/tushare/tools/csiIndexConstituents.js';
import { totalsByListing } from '../build/providers/tushare/tools/dragonTigerInst.js';
import { normalizeStockBar } from '../build/providers/tushare/units.js';
import { formatExpress } from '../build/tools/companyPerformanceDetail/forecastExpressFormatters.js';
import { formatIndicators } from '../build/tools/companyPerformanceDetail/indicatorsFormatters.js';
import { formatPledgeDetail, formatPledgeStat } from '../build/tools/companyPerformanceDetail/pledgeFormatters.js';
import { formatRepurchase } from '../build/tools/companyPerformanceDetail/repurchaseFormatters.js';
import { formatShareFloat } from '../build/tools/companyPerformanceDetail/shareFloatFormatters.js';
import { formatHkBalanceData } from '../build/tools/companyPerformanceDetail_hk/hkBalanceFormatters.js';
import { formatHkCashflowData } from '../build/tools/companyPerformanceDetail_hk/hkCashflowFormatters.js';
import { formatUsBalanceData } from '../build/tools/companyPerformanceDetail_us/usBalanceFormatters.js';
import { formatUsIndicatorData } from '../build/tools/companyPerformanceDetail_us/usIndicatorFormatters.js';

/** Runs a tool against invented rows. Units follow the Tushare interface documentation. */
async function run(t, tool, args, rows) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const fields = [...new Set(rows.flatMap(Object.keys))];
  globalThis.fetch = async () => new Response(JSON.stringify({ code: 0, data: { fields, items: rows.map(row => fields.map(field => row[field] ?? null)) } }));
  return (await runWithRequestContext({ tushareToken: 'test' }, () => dispatchTool(tool, args))).content[0].text;
}

test('weekly bars: the average price decides between 手/千元 and 股/元', () => {
  // First row: sample in the Tushare documentation (doc_id=144). Second: the same bar in the other units.
  const bar = { low: 10.71, high: 11.46 };
  const expected = { shares: 906250014, amountWan: 1002282 };
  assert.deepEqual(normalizeStockBar({ ...bar, vol: 9062500.14, amount: 1.002282e7 }), expected);
  assert.deepEqual(normalizeStockBar({ ...bar, vol: 906250014, amount: 1.002282e10 }), expected);
  assert.deepEqual(normalizeStockBar({ ...bar, vol: 906250014, amount: 1.002282e8 }), {}); // neither reading is possible
  assert.deepEqual(normalizeStockBar({ ...bar, vol: null, amount: 1 }), {});
  assert.deepEqual(normalizeStockBar({ ...bar, vol: 0, amount: 0 }), { shares: 0, amountWan: 0 });
});

test('money flows are converted from the documented units', async t => {
  const hsgt = await run(t, 'money_flow', { query_type: 'hsgt_flow', trade_date: '20180725' }, [
    { trade_date: '20180725', ggt_ss: -476, ggt_sz: -188, hgt: 962.28, sgt: 799.94, north_money: 1762.22, south_money: -664 },
  ]);
  assert.match(hsgt, /\| 20180725 \| -4\.76 \| -1\.88 \| 9\.62 \| 8 \| 17\.62 \| -6\.64 \|/);

  const top10 = await run(t, 'money_flow', { query_type: 'northbound', trade_date: '20180725' }, [
    { trade_date: '20180725', ts_code: '600519.SH', name: 'X', close: 743, change: -0.2, rank: 1, market_type: 1, amount: 612345678, net_amount: -12340000, buy: 300002839, sell: 312342839 },
  ]);
  assert.match(top10, /成交额\(万元\)[^]*\| 61,234\.57 \| -1,234 \| 30,000\.28 \| 31,234\.28 \|/);

  const concept = await run(t, 'money_flow', { query_type: 'concept_ths', trade_date: '20250320' }, [
    { trade_date: '20250320', ts_code: '885748.TI', name: 'X', lead_stock: 'Y', close_price: 7.99, pct_change: 4.76, company_num: 12, pct_change_stock: 19.97, net_buy_amount: 22, net_sell_amount: 21, net_amount: 1 },
  ]);
  assert.match(concept, /领涨股涨跌幅% \| 流入资金\(亿元\)/);
});

test('missing money flow stays missing and is not counted as an outflow day', async t => {
  const amounts = { buy_sm_amount: 1, sell_sm_amount: 2, buy_md_amount: 1, sell_md_amount: 1, buy_lg_amount: 5, sell_lg_amount: 2, buy_elg_amount: 4, sell_elg_amount: 1 };
  const text = await run(t, 'money_flow', { query_type: 'stock', ts_code: '830799.BJ', start_date: '20260101', end_date: '20260110' }, [
    { trade_date: '20260105', ...amounts },
    { trade_date: '20260106', ...amounts, buy_lg_amount: null },
  ]);
  assert.match(text, /交易天数: 2 天，其中 1 天没有主力净流入数据/);
  assert.match(text, /净流出天数: 0 天/);
  assert.match(text, /累计净流入: 6\.00万/);
  assert.match(text, /\| 20260105 \| N\/A \| N\/A \| 🟢 6\.00万 \| N\/A \| N\/A \| 3\.00万 \| 3\.00万 \| 0\.00万 \| -1\.00万 \|/);
  assert.doesNotMatch(text, /0\.00%/);
});

test('overlapping sectors are listed, never added up', async t => {
  const row = { trade_date: '20260105', pct_change: 1, close: 10, net_amount: 5e8, net_amount_rate: 1 };
  const text = await run(t, 'money_flow', { query_type: 'sector', trade_date: '20260105' }, [{ ...row, ts_code: 'BK1.DC', name: 'A' }, { ...row, ts_code: 'BK2.DC', name: 'B' }]);
  assert.match(text, /各板块资金流向/);
  assert.doesNotMatch(text, /累计净流入|交易天数/);
});

test('margin totals add the exchanges of one day before averaging over days', async t => {
  const rows = ['20260105', '20260106'].flatMap(trade_date => ['SSE', 'SZSE', 'BSE'].map((exchange_id, index) => ({
    trade_date, exchange_id, rzye: 1e12 * (index + 1), rzmre: 1e10, rzche: 1e10, rqye: 1e9, rqmcl: 1e6, rqyl: 1e6, rzrqye: 1e12,
  })));
  const text = await run(t, 'margin_trade', { data_type: 'margin', start_date: '20260105', end_date: '20260106' }, rows);
  assert.match(text, /融资余额 \| 60000亿元/);
  assert.match(text, /融资买入额 \| 600亿元 \| 300亿元/);
  assert.match(text, /最近2个交易日/);

  const lending = await run(t, 'margin_trade', { data_type: 'slb_len_mm', start_date: '20260105', end_date: '20260106' }, [
    { trade_date: '20260105', ts_code: 'X', name: 'X', ope_inv: 100, lent_qnt: 10, cls_inv: 110, end_bal: 2000 },
    { trade_date: '20260106', ts_code: 'X', name: 'X', ope_inv: 110, lent_qnt: 5, cls_inv: 115, end_bal: 2100 },
  ]);
  assert.match(lending, /期初余量（20260105） \| 100万股/);
  assert.match(lending, /期间融出数量 \| 15万股/);
  assert.match(lending, /期末余额（20260106） \| 2100万元/);
});

test('PMI names follow the documentation and CPI accumulates against last year = 100', async t => {
  const pmi = (await run(t, 'macro_econ', { indicator: 'cn_pmi' }, [{ month: '202601', pmi010000: 50.1, pmi010100: 51, pmi010400: 52, pmi010500: 53, pmi011700: 54 }])).split('\n').filter(line => line.startsWith('|'));
  const [names, , values] = pmi.map(line => line.split('|').map(cell => cell.trim()));
  const value = name => values[names.indexOf(name)];
  assert.deepEqual(['大型企业PMI', '生产指数', '新订单指数', '装备制造业PMI'].map(value), ['51', '52', '53', '54']);
  const cpi = await run(t, 'macro_econ', { indicator: 'cpi' }, [{ month: '201903', nt_val: 102.3, nt_yoy: 2.3, nt_mom: -0.4, nt_accu: 101.8 }]);
  assert.match(cpi, /累计\(上年同期=100\): 101\.8\n/);
});

test('an index return starts from the close before the first day', async t => {
  const row = { ts_code: '000300.SH', open: 100, high: 111, low: 99, change: 10, pct_chg: 10, vol: 1, amount: 1 };
  const one = await run(t, 'index_data', { code: '000300.SH', start_date: '20260105', end_date: '20260105' }, [{ ...row, trade_date: '20260105', close: 110, pre_close: 100 }]);
  assert.match(one, /期间走势: 上涨 10\.00%/);
});

test('constituent returns ignore ex-rights gaps, dividends match the fiscal year', () => {
  assert.ok(Math.abs(compoundReturn([{ pct_chg: 10 }, { pct_chg: -10 }]) + 0.01) < 1e-12);
  assert.equal(compoundReturn([{ pct_chg: 1 }, { pct_chg: null }]), null);
  const byYear = cashDividendsByYear([
    { end_date: '20251231', ann_date: '20260401', div_proc: '预案', cash_div_tax: 2 },
    { end_date: '20251231', ann_date: '20260601', div_proc: '实施', cash_div_tax: 2.1 },
    { end_date: '20250630', ann_date: '20250901', div_proc: '实施', cash_div_tax: 1 },
    { end_date: '20241231', ann_date: '20250601', div_proc: '实施', cash_div_tax: 5 },
  ]);
  assert.deepEqual([...byYear].sort(), [['2024', 5], ['2025', 3.1]]);
});

test('a seat on both top-five lists counts once, reasons stay apart', () => {
  const seat = { ts_code: 'X', reason: '日涨幅偏离', exalter: 'A', buy: 10, sell: 4 };
  assert.deepEqual(totalsByListing([{ ...seat, side: 0 }, { ...seat, side: 1 }, { ...seat, exalter: 'B', buy: 1, sell: 0 }, { ...seat, reason: '连续三日' }]), [
    { code: 'X', reason: '日涨幅偏离', buy: 11, sell: 4 },
    { code: 'X', reason: '连续三日', buy: 10, sell: 4 },
  ]);
});

const items = (values, extra = {}) => Object.entries(values).map(([ind_name, ind_value]) => ({ ts_code: 'X', name: 'X', end_date: '20241231', ind_name, ind_value, ...extra }));

test('statement items are found by exact name', () => {
  // Order and figures from the samples in the Tushare documentation (doc_id=390, 391, 395).
  const balance = formatHkBalanceData(items({ 总资产: 1.780995e12, 总权益及总负债: 1.780995e12, 总负债: 7.27099e11, 少数股东权益: 8.0348e10, 股东权益: 9.73548e11 }), '00700.HK', 'balance').content[0].text;
  assert.match(balance, /\*\*资产负债率\*\*: 40\.83%/);
  assert.match(balance, /- \*\*股东权益\*\*: [^\n]*9[,.]?73/);
  assert.match(balance, /货币单位\*\*: 人民币/);

  const cash = formatHkCashflowData(items({ 营运资金变动前经营溢利: 2.82824e11, 经营业务现金净额: 2.58521e11, 购建无形资产及其他资产: 3.3121e10 }), '00700.HK', 'cashflow').content[0].text;
  const [operating, free] = ['经营活动现金流净额', '自由现金流'].map(name => new RegExp(`\\*\\*${name}\\*\\*: ([^\\n]+)`).exec(cash)[1]);
  assert.match(operating, /^\D*2[,.]?58/);
  assert.match(free, /^\D*2[,.]?25/);

  const us = formatUsBalanceData(items({ 负债及股东权益合计: 1.25254e11, 股东权益合计: 8.3843e10 }), 'NVDA', 'balance').content[0].text;
  assert.match(us, /\*\*股东权益\*\*: \D*83\.84/);
});

test('ratios and amounts keep their own unit', () => {
  const us = formatUsIndicatorData([{ ts_code: 'NVDA', end_date: '20250427', currency: 'USD', current_ratio: 3.39, debt_asset_ratio: 33.1, gross_profit_ratio: 60.5 }], 'NVDA', 'indicator').content[0].text;
  assert.match(us, /流动比率\*\* \| 3\.39倍/);
  assert.match(us, /资产负债率\*\* \| 33\.10%/);
  assert.match(us, /毛利率\*\* \| 60\.50%/);

  const express = formatExpress([{ end_date: '20251231', ann_date: '20260301', yoy_net_profit: 123450000, yoy_dedu_np: 8.5 }]);
  assert.match(express, /归母净利润同比增长: 8\.5%/);
  assert.match(express, /去年同期修正后净利润: 12,345 万元/);

  const indicators = formatIndicators([{ end_date: '20251231', gross_margin: 5000000, grossprofit_margin: 91.2 }]);
  assert.match(indicators, /5,000,000 /);
  assert.match(indicators, /91\.20%/);
});

test('plans, releases and averages do not leak into totals', () => {
  const repurchase = formatRepurchase([{ proc: '股东大会通过', vol: null, amount: 5e7 }, { proc: '完成', vol: 51900, amount: 449850 }]);
  assert.match(repurchase, /已执行回购金额\*\*: 44\.9[89]/);
  assert.match(formatShareFloat([{ float_date: '20260101', float_share: 10, float_ratio: 1.5 }, { float_date: '20260101', float_share: 10, float_ratio: 2.5 }]), /合计占总股本: 4\.0000%/);

  const pledges = formatPledgeDetail([
    { ann_date: '20260201', holder_name: 'A', pledge_amount: 50, holding_amount: 100, pledged_amount: 60, is_release: '0' },
    { ann_date: '20250201', holder_name: 'A', pledge_amount: 70, holding_amount: 100, pledged_amount: 80, is_release: 'Y' },
  ]);
  assert.match(pledges, /\| A \| 2 \| 1 \| 60\.00万 股 \| 100\.00万 股 \| 60\.00 \|/);

  const unknown = formatPledgeStat([{ end_date: '20260101', pledge_ratio: null, unrest_pledge: null, rest_pledge: null, total_share: 100 }]);
  assert.match(unknown, /质押比例\*\*: N\/A/);
  assert.doesNotMatch(unknown, /风险等级/);
});
