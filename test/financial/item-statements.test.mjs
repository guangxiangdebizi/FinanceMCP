import assert from 'node:assert/strict';
import test from 'node:test';

import { BALANCE_SHEET, CASH_FLOW } from '../../build/tools/companyPerformanceDetail/itemLayouts.js';
import { ask, itemRows, linesOf, official, rowsOf, statements, tablesOf } from '../helpers/tushare-upstream.mjs';

const RANGE = { start_date: '20230101', end_date: '20251231' };
const API = { income: 'income', balance: 'balancesheet', cashflow: 'cashflow', indicator: 'fina_indicator' };
const hk = async (data_type, rows, args) => (await ask('company_performance_hk', { ts_code: '00700.HK', data_type, ...RANGE, ...args }, { [`hk_${API[data_type]}`]: rows })).text;
const us = async (data_type, rows, args) => (await ask('company_performance_us', { ts_code: 'NVDA', data_type, ...RANGE, ...args }, { [`us_${API[data_type]}`]: rows })).text;
const figure = (text, title) => linesOf(text, new RegExp(`^- \\*\\*${title.replace(/[()]/g, '\\$&')}\\*\\*`)).map(line => line.split('**: ')[1]).join();
/** The row of the comparison table, which is the last table of the answer. */
const compared = (text, name) => tablesOf(text).at(-1).find(row => Object.values(row)[0] === `**${name}**`);

test('every line of the official samples is shown', async () => {
  const jobs = [[hk, 'income', official.hk_income], [hk, 'balance', official.hk_balancesheet], [hk, 'cashflow', official.hk_cashflow], [us, 'balance', official.us_balancesheet]];
  for (const [market, type, { items, ...extra }] of jobs) {
    const shown = tablesOf(await market(type, itemRows(items, extra))).flat().map(row => row['科目']);
    assert.deepEqual(shown.toSorted(), Object.keys(items).map(name => `**${name}**`).sort(), `${extra.name} ${type}`);
  }
});

test('the items of a section add up to its total, for industry, banks and insurance alike', () => {
  const isTotal = /合计$|^总|^净资产$|^归属于母公司股东权益$|^股东权益$|净额$/;
  const add = (layout, items, section) => Object.entries(items).reduce((sum, [name, value]) => sum + (layout.sectionOf(name) === section && !isTotal.test(name) ? value ?? 0 : 0), 0);
  const balances = { '00700.HK': official.hk_balancesheet.items, ...Object.fromEntries(Object.entries(statements).filter(([key]) => key.includes('balance'))) };
  for (const [issuer, items] of Object.entries(balances)) {
    const equity = items['总权益'] ?? items['股东权益合计'];
    [items['总资产'], items['总负债'], equity].forEach((total, section) => {
      // The sources round to a million
      assert.ok(Math.abs(add(BALANCE_SHEET, items, section) - total) <= 3e6, `${issuer}, section ${section}: ${add(BALANCE_SHEET, items, section)} instead of ${total}`);
    });
  }
  const { 其他投资活动产生的现金流量净额: investing, 其他筹资活动产生的现金流量净额: financing, ...cash } = statements['NVDA cashflow 20250126'];
  assert.equal(add(CASH_FLOW, cash, 0), cash['经营活动产生的现金流量净额']);
  assert.equal(add(CASH_FLOW, cash, 1) + investing, cash['投资活动产生的现金流量净额']);
  assert.equal(add(CASH_FLOW, cash, 2) + financing, cash['筹资活动产生的现金流量净额']);
});

test('Hong Kong cash flow lines go to the activity they belong to', () => {
  const sections = { 投资业务现金净额: 1, 投资支付现金: 1, 发行股份: 2, 赎回债券: 2, '购买子公司少数股权而支付的现金': 2, '减:出售资产之溢利': 0, 融资前现金净额: 3 };
  for (const [name, section] of Object.entries(sections)) assert.equal(CASH_FLOW.sectionOf(name), section, name);
});

test('Hong Kong margins use the revenue that gross profit is derived from', async () => {
  const { items, ...extra } = official.hk_income;
  assert.equal(items['营运收入'] - items['营运支出'], items['毛利']);
  const text = await hk('income', itemRows(items, extra));
  assert.deepEqual(['营运收入', '毛利率', '净利率', '每股基本盈利'].map(title => figure(text, title)), ['6602.57亿', '52.90%', '29.39%', '20.9400 人民币']);
});

test('free cash flow subtracts every line of capital expenditure, whatever its sign', async () => {
  // 09618.HK 2024: 580.95 − 53.53 − 84.66 = 442.76 (亿元)
  const free = async (fixed, other) => figure(await hk('cashflow', itemRows({ 经营业务现金净额: 58095e6, 购建固定资产: fixed, 购建无形资产及其他资产: other })), '自由现金流');
  assert.equal(await free(5353e6, 8466e6), '442.76亿');
  assert.equal(await free(-5353e6, -8466e6), '442.76亿');
  assert.equal(figure(await us('cashflow', itemRows(statements['NVDA cashflow 20250126'])), '自由现金流'), '$60.85十亿');
});

test('a report is named by its last day, not by the calendar quarter', async () => {
  // 09988.HK closes its year on 31 March, MSFT on 30 June
  const alibaba = await hk('income', ['20251231', '20260331'].flatMap(end_date => itemRows({ 营业额: 1e11 }, { end_date })));
  assert.deepEqual(linesOf(alibaba, /^## 📊 截/), ['## 📊 截至2025-12-31 利润表', '## 📊 截至2026-03-31 利润表']);
  const microsoft = await us('income', itemRows({ 营业收入: 1e11 }, { end_date: '20240630', ind_type: 'Q4', report_type: '年报' }));
  assert.match(microsoft, /## 📊 截至2024-06-30 年报 利润表/);
  assert.doesNotMatch(alibaba + microsoft, /一季报|中报/);
});

test('trends compare reports of equal length only', async () => {
  const revenue = [['20231231', 1e11], ['20241231', 1.3e11], ['20250331', 0.4e11]].flatMap(([end_date, value]) => itemRows({ 营业额: value }, { end_date }));
  assert.equal(compared(await hk('income', revenue.slice(0, 2)), '营业额')['变化趋势'], '📈 上升');
  assert.equal(compared(await hk('income', revenue.slice(1)), '营业额')['变化趋势'], '— 无同期可比');
  // Five reports of NVDA. The last quarter is compared with the quarter one year before, not with nine or twelve months
  const nvda = await us('indicator', rowsOf(official.us_fina_indicator));
  assert.equal(compared(nvda, '营业收入')['变化趋势'], '📈 上升');
  const yearly = rowsOf(official.us_fina_indicator).slice(0, 4);
  assert.equal(compared(await us('indicator', yearly), '营业收入')['变化趋势'], '— 无同期可比');
});

test('a growing loss is not a rise', async () => {
  const trend = async (first, last) => compared(await hk('income', [['20231231', first], ['20241231', last]].flatMap(([end_date, value]) => itemRows({ 股东应占溢利: value }, { end_date }))), '股东应占溢利')['变化趋势'];
  assert.equal(await trend(-100e8, -108e8), '📉 下降');
  assert.equal(await trend(-100e8, 5e8), '📈 上升');
  assert.equal(await trend(100e8, 104e8), '➡️ 平稳');
});

test('share counts are shares, per-share figures keep four decimals', async () => {
  const [table] = tablesOf(await us('income', itemRows(statements['NVDA income 20250126'], { report_type: '年报', ind_type: 'Q4' })));
  const cell = name => table.find(row => row['科目'] === `**${name}**`)['金额(美元)'];
  assert.equal(cell('摊薄加权平均股数-普通股'), '24.80十亿 股');
  assert.equal(cell('基本每股收益-普通股'), '$2.9700');
  assert.equal(cell('营业收入'), '$130.50十亿');
});

test('US key figures use the names the source sends', async () => {
  const income = await us('income', itemRows(statements['NVDA income 20250126']));
  assert.equal(figure(income, '每股基本收益'), '$2.9700');
  const cash = await us('cashflow', itemRows(statements['NVDA cashflow 20250126']));
  assert.equal(figure(cash, '现金净增加额'), '$1.31十亿');
  const balance = await us('balance', itemRows(statements['JPM balance 20241231']));
  assert.equal(figure(balance, '股东权益合计(含少数股东)'), '$344.76十亿');
});

test('banks and insurers have their own indicator names', async () => {
  // JPM 2025, public indicator feed
  const bank = { end_date: '20251231', ind_type: 'Q4', total_income: 182447e6, total_income_yoy: 2.75, net_interest_income: 95443e6, basic_eps_cs: 20.05, roe: 15.74, roe_yoy: -7.19, roa: 1.289, loan_assets: 0.3375, rol: 3.82 };
  const rows = tablesOf(await us('indicator', [bank])).flat();
  const cells = name => { const row = rows.find(item => item['指标'] === `**${name}**`); return [row['数值'], row['同比变化']]; };
  assert.deepEqual(cells('营业收入'), ['182.45十亿', '2.75%']);
  assert.deepEqual(cells('每股基本收益'), ['20.0500', 'N/A']);
  assert.deepEqual(cells('净资产收益率(ROE)'), ['15.74%', '-7.19%']);
  // The return on loans is a percentage: ROA ÷ (loans ÷ assets)
  assert.equal((bank.roa / bank.loan_assets).toFixed(2), '3.82');
  assert.deepEqual(cells('贷款回报率'), ['3.82%', 'N/A']);
});

test('nothing is stated that the source did not say', async () => {
  const text = await us('indicator', [{ end_date: '20250126', operate_income: 1, financial_date: '1-26', accounting_standards: null, currency: null }]);
  assert.match(text, /年结日\(月-日\): 1-26/);
  assert.match(text, /\*\*会计准则\*\*: 接口未提供/);
  assert.match(text, /\*\*货币单位\*\*: 接口未提供/);
  assert.doesNotMatch(text, /更新时间|财务日期/);
});

test('period replaces the range, and a missing date is named', async () => {
  const call = args => ask('company_performance_hk', { ts_code: '00700.HK', data_type: 'income', ...args }, { hk_income: itemRows({ 营业额: 1 }) });
  assert.deepEqual((await call({ period: '20241231', ind_name: '营业额' })).requests[0].params, { ts_code: '00700.HK', period: '20241231', ind_name: '营业额' });
  const { text, isError, requests } = await call({});
  assert.equal(isError, true);
  assert.equal(requests.length, 0);
  assert.match(text, /start_date 应为有效的日期/);
});
