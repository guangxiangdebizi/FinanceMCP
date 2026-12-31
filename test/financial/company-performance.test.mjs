import assert from 'node:assert/strict';
import test from 'node:test';

import { CASHFLOW_SECTIONS } from '../../build/tools/companyPerformanceDetail/statementFields.js';
import { companyPerformance } from '../../build/tools/companyPerformance.js';
import { ask, linesOf, official, paged, refused, rowsOf, tablesOf } from '../helpers/tushare-upstream.mjs';

// Rows without a source are invented; official rows come from fixtures/tushare/official-samples.json.
const cn = (data_type, args, upstream) => ask('company_performance', { ts_code: '600519.SH', data_type, ...args }, upstream);
const report = (end_date, ann_date, figures = {}) => ({
  ts_code: '600519.SH', ann_date, f_ann_date: ann_date, end_date, report_type: '1', comp_type: '1', update_flag: '1', ...figures,
});
const DATA_TYPES = companyPerformance.parameters.properties.data_type.enum;

test('a date range means announcement dates for statements, and answer and schema say so', async () => {
  const reports = [report('20231231', '20240403', { revenue: 1 }), report('20221231', '20230331', { revenue: 2 })];
  const income = ({ start_date, end_date, period }) => reports.filter(row => (period ? row.end_date === period : row.ann_date >= start_date && row.ann_date <= end_date));
  const range = await cn('income_basic', { start_date: '20230101', end_date: '20231231' }, { income });
  assert.match(range.text, /日期范围按公告日期筛选（20230101 至 20231231）；查某一期请用 period/);
  assert.deepEqual(tablesOf(range.text)[0].map(row => [row['报告期'], row['公告日期']]), [['20221231', '20230331']]);
  const period = await cn('income_basic', { period: '20231231', start_date: '20230101' }, { income });
  assert.deepEqual(period.requests[0].params, { ts_code: '600519.SH', period: '20231231' });
  assert.doesNotMatch(period.text, /日期范围/);
  assert.doesNotMatch(companyPerformance.parameters.properties.start_date.description, /其他类型按报告期范围查询/);
});

test('a missing date bound is open', async () => {
  const dividend = [['20231231', '20240403', 30.876], ['20221231', '20230331', 25.911]].map(([end_date, ann_date, cash_div_tax]) => ({ ts_code: '600519.SH', end_date, ann_date, cash_div_tax }));
  const paid = async args => linesOf((await cn('dividend', args, { dividend })).text, /税前/).map(line => /[\d.]+/.exec(line)[0]);
  assert.deepEqual(await paid({}), ['30.876', '25.911']);
  assert.deepEqual(await paid({ start_date: '20240101' }), ['30.876']);
  assert.deepEqual(await paid({ end_date: '20231231' }), ['25.911']);
  assert.deepEqual(await paid({ period: '20221231' }), ['25.911']);
});

test('pledge statistics filter a range here, because upstream takes one exact day', async () => {
  const rows = rowsOf(official.pledge_stat);
  const pledge_stat = ({ end_date }) => rows.filter(row => !end_date || row.end_date === end_date);
  const one = await cn('pledge_stat', { ts_code: '000014.SZ', start_date: '20180901', end_date: '20180930' }, { pledge_stat });
  assert.deepEqual(one.requests[0].params, { ts_code: '000014.SZ' });
  assert.match(one.text, /质押趋势分析（4 个统计日）/);
  assert.match((await cn('pledge_stat', { ts_code: '000014.SZ' }, { pledge_stat })).text, /（5 个统计日）/);
  const market = await cn('pledge_stat', { ts_code: undefined, end_date: '20180928' }, { pledge_stat });
  assert.deepEqual(market.requests[0].params, { end_date: '20180928' });
});

test('repurchases of other companies are left out', async () => {
  const repurchase = rowsOf(official.repurchase);
  const day = { start_date: '20181010', end_date: '20181010' };
  const none = await cn('repurchase', day, { repurchase });
  assert.equal(none.requests[0].params.ts_code, undefined);
  assert.match(none.text, /没有符合条件的记录/);
  const own = await cn('repurchase', { ...day, ts_code: '300451.SZ' }, { repurchase });
  assert.deepEqual(tablesOf(own.text)[0].map(row => row['代码']), ['300451.SZ', '300451.SZ']);
});

test('progress notices hold running totals, which are never added up', async () => {
  // The four notices of 000813.SZ about one plan
  const notices = [
    ['20181010', '20180930', '实施', 15450767, 124300981.86], ['20181101', '20181031', '实施', 16520228, 132657438.49],
    ['20181116', '20181113', '实施', 23011028, 194419923.05], ['20190107', '20190104', '完成', 23612228, 199999764.80],
  ].map(([ann_date, end_date, proc, vol, amount]) => ({ ts_code: '000813.SZ', ann_date, end_date, proc, vol, amount }));
  const total = async rows => linesOf((await cn('repurchase', { ts_code: '000813.SZ' }, { repurchase: rows })).text, /已执行回购/).map(line => line.split(': ')[1]);
  assert.deepEqual(await total(notices), ['2361.22万 股', '2.00亿 元']);
  assert.deepEqual(await total(notices.slice(0, 3)), ['2301.10万 股', '1.94亿 元']);
  const next = { ...notices[0], ann_date: '20200110', end_date: '20200109', vol: 1000000, amount: 10000000 };
  assert.deepEqual(await total([...notices, next]), ['2461.22万 股', '2.10亿 元']);
});

test('only the current version of a report is shown', async () => {
  const versions = [
    report('20231231', '20240430', { revenue: 1e10, n_income: 1e9, update_flag: '0' }),
    report('20231231', '20240830', { revenue: 7e9, n_income: 4e8, update_flag: '1' }),
    report('20230930', '20231030', { revenue: 5e9, update_flag: '0' }),
  ];
  for (const type of ['income_basic', 'income_all']) {
    const [table] = tablesOf((await cn(type, {}, { income: versions })).text);
    assert.deepEqual(table.map(row => [row['报告期'], row['营业收入']]), [['20231231', '700,000'], ['20230930', '500,000']], type);
  }
  const indicators = await cn('indicators', {}, { fina_indicator: [{ end_date: '20231231', roe: 30, update_flag: '0' }, { end_date: '20231231', roe: 34.19, update_flag: '1' }] });
  assert.match(indicators.requests[0].fields, /\bupdate_flag\b/);
  assert.match(indicators.text, /报告期数量：1/);
  assert.match(indicators.text, /34\.19%/);
});

test('rows that are equally current but different are all kept', async () => {
  const line = { ts_code: '600519.SH', end_date: '20231231', bz_item: '其他', curr_type: 'CNY', update_flag: '1' };
  const rows = [{ ...line, bz_sales: 1e8 }, { ...line, bz_sales: 1e8 }, { ...line, bz_sales: 2e8 }, { ...line, bz_sales: 9e8, update_flag: '0' }];
  const { text } = await cn('mainbz', {}, { fina_mainbz: ({ type }) => (type === 'P' ? rows : []) });
  assert.deepEqual(tablesOf(text)[0].map(row => row['主营收入(万元)']), ['10,000', '20,000']);
});

test('equity with and without minority interest keep apart', async () => {
  // 100 assets − 60 liabilities = 25 of the parent + 15 of minority holders (亿元)
  const balancesheet = [report('20231231', '20240329', { total_assets: 100e8, total_liab: 60e8, total_hldr_eqy_exc_min_int: 25e8, total_hldr_eqy_inc_min_int: 40e8, minority_int: 15e8 })];
  for (const type of ['balance_basic', 'balance_all']) {
    const row = Object.assign({}, ...tablesOf((await cn(type, {}, { balancesheet })).text).map(([first]) => first));
    assert.equal(row['股东权益合计(含少数股东)'], '400,000', type);
    assert.equal(row['归母股东权益(不含少数股东)'], '250,000', type);
  }
});

test('cash flow titles say what the official field list says', () => {
  const titles = Object.assign({}, ...Object.values(CASHFLOW_SECTIONS));
  const official = {
    ifc_cash_incr: /利息和手续费/, n_incr_disp_faas: /可供出售/, n_incr_loans_oth_bank: /拆入资金/, n_cap_incr_repur: /回购业务/,
    net_dism_capital_add: /拆出资金/, net_cash_rece_sec: /代理买卖证券/, c_pay_dist_dpcp_int_exp: /利息/,
  };
  for (const [field, meaning] of Object.entries(official)) assert.match(titles[field], meaning, field);
});

test('zero is a figure, only missing ones are left out', async () => {
  const balance = await cn('balance_all', {}, { balancesheet: [report('20231231', '20240403', { total_assets: 1e10, st_borr: 0, goodwill: null })] });
  assert.match(balance.text, /短期借款/);
  assert.doesNotMatch(balance.text, /商誉/);
  const income = await cn('income_basic', {}, { income: [report('20231231', '20240403', { basic_eps: 0, revenue: 0 })] });
  const [row] = tablesOf(income.text)[0];
  assert.deepEqual([row['基本每股收益(元)'], row['稀释每股收益(元)'], row['营业收入']], ['0.0000', 'N/A', '0']);
});

test('indicators carry % where the figure is a percentage, and name the unit of amounts', async () => {
  const { text } = await cn('indicators', {}, { fina_indicator: [{ end_date: '20231231', grossprofit_margin: 91.96, cogs_of_sales: 8.04, adminexp_of_gr: 6.46, roic: 33.9, current_ratio: 4.62, profit_dedt: 74752564425 }] });
  const row = Object.assign({}, ...tablesOf(text).map(([first]) => first));
  assert.equal(row['销售毛利率'], '91.96%');
  assert.equal(row['销售成本率'], '8.04%');
  assert.equal(row['管理费用/营业总收入'], '6.46%');
  assert.equal(row['投入资本回报率'], '33.90%');
  assert.equal(row['流动比率'], '4.62');
  assert.equal(row['扣非净利润'], '74,752,564,425');
  assert.match(text, /金额单位：元/);
});

test('a holder who sells tradable shares may keep locked ones', async () => {
  // Two executives and one company of the official sample, doc_id=175
  const trade = { ts_code: 'X', ann_date: '20190426', in_de: 'DE' };
  const { text } = await cn('holder_trade', {}, { stk_holdertrade: [
    { ...trade, holder_name: '刘燕', holder_type: 'G', change_vol: 498062, change_ratio: 0.1741, after_share: 0, after_ratio: null, total_share: 8892000 },
    { ...trade, holder_name: '邓铁山', holder_type: 'G', change_vol: 2358900, change_ratio: 0.8245, after_share: 25, after_ratio: 0, total_share: 7076800 },
    { ...trade, holder_name: '锦江', holder_type: 'C', change_vol: null, after_share: 0, total_share: 0 },
  ] });
  assert.deepEqual(tablesOf(text)[0].map(row => [row['变动后流通持股(万股)'], row['变动后占流通股(%)'], row['持股总数(万股)']]), [['0', 'N/A', '889.2'], ['0', '0.0000', '707.68'], ['0', 'N/A', '0']]);
  assert.match(text, /累计减持数量: 285\.7 万股（另有 1 条没有数值，未计入）/);
});

test('managers are counted as people, not as posts', async () => {
  const { text } = await cn('managers', {}, { stk_managers: rowsOf(official.stk_managers) });
  assert.match(text, /共 16 人、25 条任职记录/);
  assert.match(text, /在任: 13人/);
  assert.match(text, /统计样本: 16人/);
});

test('no change, a new holder and an undisclosed change are three things', async () => {
  const holder = (holder_name, hold_change) => ({ end_date: '20171231', holder_name, hold_amount: 1e8, hold_ratio: 1, hold_change });
  for (const [type, missing] of [['top10_floatholders', '新进'], ['top10_holders', '新进或未披露']]) {
    const { text } = await cn(type, {}, { [type]: [holder('a', 0), holder('b', null), holder('c', -2e8)] });
    assert.deepEqual(tablesOf(text)[0].map(row => row['持股变动']), ['无变动', missing, '-2.00亿 股'], type);
  }
});

test('missing share figures are N/A, and totals name what they leave out', async () => {
  const { text } = await cn('share_float', {}, { share_float: [
    { float_date: '20211221', float_share: 25076106, float_ratio: 1.9041, holder_name: '王义波' }, { float_date: '20211221', float_share: null, float_ratio: null, holder_name: '某基金' },
  ] });
  assert.deepEqual(tablesOf(text)[0].map(row => row['解禁股份(股)']), ['2507.61万', 'N/A']);
  assert.match(text, /合计占总股本: 1\.9041%（另有 1 条没有数值，未计入）/);
});

test('releases are listed by release date, a release date counts as released, and cuts are disclosed', async () => {
  const pledge = (holder_name, ann_date, release_date) => ({ ann_date, holder_name, pledge_amount: 100, release_date, holding_amount: 1000, pledged_amount: 500, is_release: null });
  const { text } = await cn('pledge_detail', { start_date: '20200101' }, { pledge_detail: [
    pledge('早年', '20200105', '20261225'), ...Array.from({ length: 11 }, (_, index) => pledge(`股东${index}`, `202401${10 + index}`, `202402${10 + index}`)),
  ] });
  assert.match(text, /已解押记录: 12 条/);
  assert.match(text, /主要质押股东（共12位，仅显示10位）/);
  assert.match(text, /最近解押记录（共12条，仅显示5条）\n\n[^\n]*\n[^\n]*\n\| 2026-12-25 \| 早年/);
});

test('period reaches the interfaces that know it, and the others say that it does not apply', async () => {
  const sent = {};
  for (const type of DATA_TYPES) {
    const { requests, text } = await cn(type, { period: '20231231' }, {});
    sent[type] = requests[0].params.period ?? requests[0].params.enddate ?? (/period 不适用于本类型/.test(text) ? 'not applicable' : 'filtered here');
  }
  const not = Object.keys(sent).filter(type => sent[type] === 'not applicable');
  assert.deepEqual(not, ['holder_trade', 'managers', 'company_basic', 'share_float', 'repurchase', 'pledge_stat', 'pledge_detail', 'daily_basic', 'stk_basic', 'ipo']);
  assert.deepEqual(Object.keys(sent).filter(type => sent[type] === 'filtered here'), ['dividend']);
  const described = companyPerformance.parameters.properties.period.description;
  for (const type of not) assert.doesNotMatch(described, new RegExp(type), type);
});

test('every column that is requested is shown', async () => {
  // The code stands in the title, the other two decide which rows are shown and where
  const internal = new Set(['ts_code', 'update_flag', 'is_release']);
  const samples = field => (/date|birthday/.test(field) ? ['20240101', '20240202'] : field === 'in_de' ? ['IN', 'DE'] : [123456, 234567]);
  for (const type of DATA_TYPES) {
    const row = { ts_code: '600519.SH', end_date: '20231231', ann_date: '20231231' };
    const answer = values => cn(type, {}, new Proxy({}, { get: () => params => (params.type && params.type !== 'P' ? [] : [{ ...row, ...values }]) }));
    for (const field of (await answer({})).requests[0].fields.split(',').filter(name => !internal.has(name))) {
      const [one, other] = await Promise.all(samples(field).map(async value => (await answer({ [field]: value })).text));
      assert.notEqual(one, other, `${type}.${field}`);
    }
  }
});

test('one refused breakdown is named and does not void the others', async () => {
  const row = { ts_code: '600519.SH', end_date: '20231231', bz_item: '国内', bz_sales: 0, bz_profit: null };
  const { text, isError } = await cn('mainbz', {}, { fina_mainbz: ({ type }) => ({ P: refused, D: [row], I: [] })[type] });
  assert.equal(isError, false);
  assert.match(text, /按产品的构成未取得：账号积分或权限不足/);
  assert.match(text, /按行业的构成没有数据/);
  assert.match(text, /\| 国内 \| 0 \| N\/A \| N\/A \| N\/A \|/);
  assert.doesNotMatch(text, /secret-detail/);
});

test('rows beyond the first page are fetched, and a gap is disclosed', async () => {
  const rows = Array.from({ length: 240 }, (_, index) => ({ end_date: `${2024 - Math.floor(index / 12)}1231`, bz_item: `产品${index % 12}`, bz_sales: 1e9 }));
  const page = paged(rows, 100);
  const all = await cn('mainbz', {}, { fina_mainbz: params => (params.type === 'P' ? page(params) : []) });
  assert.match(all.text, /总计\*\*: 240 条/);
  const broken = await cn('mainbz', {}, { fina_mainbz: params => (params.type === 'P' && !params.offset ? page(params) : params.type === 'P' ? refused : []) });
  assert.match(broken.text, /按产品的构成没有取全/);
  assert.match(broken.text, /数据不完整：上游还有更多记录，本结果只含 100 条/);
});

test('without a code one page of the market is taken, and the answer says so', async () => {
  const rows = Array.from({ length: 30 }, (_, index) => ({ ts_code: '600519.SH', trade_date: '20241231', close: index }));
  const market = await cn('daily_basic', { ts_code: undefined }, { daily_basic: paged(rows, 10) });
  assert.equal(market.requests.length, 1);
  assert.match(market.text, /# 📊 全市场/);
  assert.match(market.text, /数据不完整/);
  assert.equal((await cn('daily_basic', {}, { daily_basic: paged(rows, 10) })).requests.length, 3);
});

test('new shares are found by code, and the default period is named', async () => {
  const all = [['688981.SH', '中芯国际', '20200707'], ['301999.SZ', '乙科技', '20260801']].map(([ts_code, name, ipo_date]) => ({ ts_code, name, ipo_date }));
  const new_share = ({ start_date = '0', end_date = '9' }) => all.filter(row => row.ipo_date >= start_date && row.ipo_date <= end_date);
  const one = await cn('ipo', { ts_code: '688981.sh' }, { new_share });
  assert.deepEqual(one.requests[0].params, {});
  assert.deepEqual(tablesOf(one.text)[0].map(row => row['名称']), ['中芯国际']);
  const early = await cn('ipo', { ts_code: undefined, end_date: '20201231' }, { new_share });
  assert.deepEqual(early.requests[0].params, { start_date: '20191231', end_date: '20201231' });
  assert.match(early.text, /未指定起始日期，默认取截止日之前 12 个月/);
});

test('a delisted stock is found', async () => {
  const stock_basic = ({ list_status = 'L' }) => (list_status === 'D' ? [{ ts_code: '600087.SH', name: '退市长油', list_status: 'D', delist_date: '20140605' }] : []);
  const { text, requests } = await cn('stk_basic', { ts_code: '600087.SH' }, { stock_basic });
  assert.equal(requests.length, 2);
  assert.match(text, /退市长油[^\n]*退市 \| N\/A \| 20140605/);
});

test('a loss-making company has no price-earnings ratio, which is said', async () => {
  const { text } = await cn('daily_basic', {}, { daily_basic: [{ ts_code: '600519.SH', trade_date: '20241231', close: 1524, pe: null, total_mv: 191444544.72 }] });
  assert.match(text, /\| N\/A \|/);
  const [row] = tablesOf(text)[0];
  assert.equal(row['市盈率'], 'N/A');
  assert.equal(row['总市值(万元)'], '191,444,544.72');
});

test('no records is an answer, a missing code is a mistake of the caller', async () => {
  const empty = await cn('income_basic', { period: '20231231' }, {});
  assert.equal(empty.isError, false);
  assert.match(empty.text, /没有符合条件的记录/);
  const { text, isError, requests } = await cn('income_basic', { ts_code: undefined }, {});
  assert.equal(isError, true);
  assert.equal(requests.length, 0);
  assert.match(text, /需要 ts_code（股票代码），如 600519\.SH/);
  assert.match((await cn('income_basic', { period: '2023' }, {})).text, /period 应为有效的日期/);
});

test('nothing is invented for missing currencies and one-sided forecasts', async () => {
  const mainbz = await cn('mainbz', {}, { fina_mainbz: ({ type }) => (type === 'P' ? [{ end_date: '20231231', bz_item: '产品', bz_sales: 1e8, curr_type: null }] : []) });
  assert.match(mainbz.text, /\| 产品 \| 10,000 \| N\/A \| N\/A \| N\/A \|/);
  const forecast = await cn('forecast', {}, { forecast: [{ end_date: '20251231', ann_date: '20260130', type: '预增', p_change_min: 50, p_change_max: null, change_reason: '三期临床试验失败' }] });
  assert.match(forecast.text, /净利润变动幅度: ≥ 50%/);
  assert.match(forecast.text, /变动原因: 三期临床试验失败/);
});
