import assert from 'node:assert/strict';
import test from 'node:test';

import { shanghaiToday, shiftDate } from '../../build/providers/tushare/dates.js';
import { withoutRepeats } from '../../build/providers/tushare/tools/hotNews.js';
import { ask, cells, NO_PERMISSION, RATE_LIMITED, refusal, upstream } from '../helpers/tushare.mjs';

/** Figures come from the samples in the Tushare documentation (doc_id in the comment) unless a comment says otherwise. */

// ── money_flow ───────────────────────────────────────────────────────────────

// doc 47, 2018. The 2026 row equals "Northbound Total Turnover" in HKEX's daily file for 17 September 2026.
const HSGT = [
  { trade_date: '20260917', ggt_ss: 2502, ggt_sz: 861, hgt: 120233.94, sgt: 139631.89, north_money: 259865.83, south_money: 3363 },
  { trade_date: '20240819', ggt_ss: 1, ggt_sz: 1, hgt: 50000, sgt: 50000, north_money: 100000, south_money: 2 },
  { trade_date: '20240816', ggt_ss: 1, ggt_sz: 1, hgt: -3000, sgt: -3775, north_money: -6775, south_money: 2 },
  { trade_date: '20180808', ggt_ss: -476, ggt_sz: -188, hgt: 962.68, sgt: 799.94, north_money: 1762.62, south_money: -664 },
];

test('northbound turnover is never shown as net buying', async t => {
  upstream(t, { moneyflow_hsgt: HSGT });
  const { text } = await ask('money_flow', { query_type: 'hsgt_flow', start_date: '20180101', end_date: '20261231' });
  const [header, , ...rows] = cells(text);
  assert.deepEqual(header, ['日期', '港股通沪(亿)', '港股通深(亿)', '沪股通净买入(亿)', '深股通净买入(亿)', '北向净买入(亿)', '南向资金(亿)', '沪股通成交额(亿)', '深股通成交额(亿)', '北向成交额(亿)']);
  assert.deepEqual(rows[0], ['20260917', '25.02', '8.61', 'N/A', 'N/A', 'N/A', '33.63', '1,202.34', '1,396.32', '2,598.66']);
  assert.deepEqual(rows[1].slice(3), ['N/A', 'N/A', 'N/A', '0.02', '500', '500', '1,000'], 'the first day without net figures');
  assert.deepEqual(rows[2].slice(3), ['-30', '-37.75', '-67.75', '0.02', 'N/A', 'N/A', 'N/A'], 'the last day with net figures');
  assert.deepEqual(rows[3], ['20180808', '-4.76', '-1.88', '9.63', '8', '17.63', '-6.64', 'N/A', 'N/A', 'N/A']);
  assert.match(text, /2024-08-19 起，交易所只公布北向（沪股通、深股通）的成交总额/);

  const old = await ask('money_flow', { query_type: 'hsgt_flow', start_date: '20180101', end_date: '20181231' });
  assert.equal(cells(old.text)[0].length, 7);
  assert.doesNotMatch(old.text, /成交额|2024-08-19/);
});

test('the ten most traded stocks lose their net figures on the same day', async t => {
  // doc 48; the second row is the same stock after the change, with zeros where nothing is published.
  const row = { ts_code: '600519.SH', name: '贵州茅台', close: 743.81, change: -0.2133, rank: 2 };
  upstream(t, { hsgt_top10: [
    { ...row, trade_date: '20180725', market_type: 1, amount: 240958518, net_amount: 31199144, buy: 136078831, sell: 104879687 },
    { ...row, trade_date: '20260917', market_type: 3, amount: 240958518, net_amount: 0, buy: 0, sell: 0 },
  ] });
  const ask10 = trade_date => ask('money_flow', { query_type: 'northbound', trade_date });
  const before = await ask10('20180725');
  assert.deepEqual(cells(before.text)[2].slice(5), ['沪市', '24,095.85', '3,119.91', '13,607.88', '10,487.97']);
  assert.doesNotMatch(before.text, /2024-08-19/);
  const after = await ask10('20260917');
  assert.deepEqual(cells(after.text)[2].slice(5), ['深市', '24,095.85', 'N/A', 'N/A', 'N/A']);
  assert.match(after.text, /2024-08-19/);
});

// doc 344
const SECTORS = [
  { trade_date: '20240927', content_type: '行业', ts_code: 'BK0447.DC', name: '互联网服务', pct_change: 6.28, close: 16883.55, net_amount: 3056382208, net_amount_rate: 3.93, rank: 1 },
  { trade_date: '20240927', content_type: '行业', ts_code: 'BK0475.DC', name: '银行', pct_change: -0.33, close: 3401.83, net_amount: -2340180224, net_amount_rate: -6.41, rank: 86 },
  { trade_date: '20240926', content_type: '行业', ts_code: 'BK0475.DC', name: '银行', pct_change: 1, close: 3413, net_amount: 1e8, net_amount_rate: 1, rank: 3 },
];

test('every sector is listed with its class, code and name', async t => {
  upstream(t, { moneyflow_ind_dc: SECTORS });
  const { text } = await ask('money_flow', { query_type: 'sector', trade_date: '20240927' });
  const [header, , first, second] = cells(text);
  assert.deepEqual(header.slice(0, 4), ['交易日期', '类型', '板块代码', '板块名称']);
  assert.deepEqual([first.slice(1, 7), first.at(-1)], [['行业', 'BK0447.DC', '互联网服务', '+6.28%', '16,883.55', '🟢 30.56亿'], '1']);
  assert.deepEqual([second.slice(1, 4), second.at(-1)], [['行业', 'BK0475.DC', '银行'], '86']);
});

test('a list of all stocks names each stock', async t => {
  const amounts = { buy_sm_amount: 1, sell_sm_amount: 2, buy_md_amount: 1, sell_md_amount: 1, buy_lg_amount: 5, sell_lg_amount: 2, buy_elg_amount: 4, sell_elg_amount: 1, net_mf_amount: 3 };
  upstream(t, { moneyflow: ['000779.SZ', '000933.SZ'].map(ts_code => ({ ts_code, trade_date: '20190315', ...amounts })) });
  const { text } = await ask('money_flow', { query_type: 'stock', trade_date: '20190315' });
  assert.match(text, /全部个股资金流向数据/);
  const [header, , ...rows] = cells(text);
  assert.deepEqual([header, ...rows].map(row => row[1]), ['股票代码', '000779.SZ', '000933.SZ']);
  assert.doesNotMatch(text, /undefined/);
});

test('without dates a query covers a recent period and says which', async t => {
  const today = shanghaiToday();
  const requests = upstream(t, { moneyflow: [], moneyflow_mkt_dc: [], hk_hold: [], });
  await ask('money_flow', { ts_code: '600519.SH' });
  await ask('money_flow', {});
  await ask('money_flow', { query_type: 'northbound', ts_code: '00700.HK' });
  const month = { start_date: shiftDate(today, { months: -1 }), end_date: today };
  assert.deepEqual(requests.map(request => request.params), [
    { ts_code: '600519.SH', ...month }, month, { ts_code: '00700.HK', start_date: shiftDate(today, { months: -12 }), end_date: today },
  ]);

  const recent = SECTORS.map(row => ({ ...row, trade_date: row.trade_date === '20240927' ? today : shiftDate(today, { days: -1 }) }));
  upstream(t, { moneyflow_ind_dc: { rows: recent, limit: 3 } });
  const { text } = await ask('money_flow', { query_type: 'sector' });
  assert.match(text, new RegExp(`未指定日期，本结果为最近一个交易日（${today}）`));
  assert.equal(cells(text).length, 4, 'two sectors of the newest day, not the whole month');

  // An end date alone counts back from that end.
  const bounded = upstream(t, { moneyflow: [] });
  await ask('money_flow', { ts_code: '600519.SH', end_date: '20240131' });
  assert.deepEqual(bounded[0].params, { ts_code: '600519.SH', start_date: '20231231', end_date: '20240131' });
});

test('connect holdings follow the requested range and explain quarterly gaps', async t => {
  // doc 188
  const holding = { code: '90000', ts_code: '600000.SH', name: '浦发银行', vol: 443245164, ratio: 1.57, exchange: 'SH' };
  const requests = upstream(t, { hk_hold: ['20260630', '20190625', '20190624', '20190101'].map(trade_date => ({ ...holding, trade_date })) });
  const range = { query_type: 'northbound', ts_code: '600000.SH' };
  const { text } = await ask('money_flow', { ...range, start_date: '20190601', end_date: '20190630' });
  assert.deepEqual(requests[0].params, { ts_code: '600000.SH', start_date: '20190601', end_date: '20190630' });
  assert.deepEqual(cells(text).slice(2).map(row => row[0]), ['20190625', '20190624']);
  assert.doesNotMatch(text, /按季度披露/);

  assert.match((await ask('money_flow', { ...range, start_date: '20260601', end_date: '20260731' })).text, /自 2024-08-20 起由交易所按季度披露/);
  const between = await ask('money_flow', { ...range, trade_date: '20260715' });
  assert.equal(between.isError, false);
  assert.match(between.text, /暂无数据：20260715 没有记录。沪深股通（A 股）持股自 2024-08-20 起由交易所按季度披露/);
});

test('market totals take no code and say which type does', async t => {
  const requests = upstream(t, { moneyflow_mkt_dc: [], moneyflow_hsgt: HSGT });
  for (const query_type of ['market', 'hsgt_flow']) {
    const refused = await ask('money_flow', { query_type, ts_code: '600519.SH' });
    assert.equal(refused.isError, true);
    assert.match(refused.text, new RegExp(`query_type=${query_type} 是汇总数据，不区分代码`));
    assert.match(refused.text, /个股请用 stock，板块请用 sector，单只股票的沪深港通持股请用 northbound/);
  }
  assert.deepEqual(requests, []);
});

test('the five-day THS figure is named as main-force only', async t => {
  upstream(t, { moneyflow_ths: [{ trade_date: '20250320', ts_code: '000001.SZ', name: 'X', pct_change: 1, latest: 10, net_amount: 5, net_d5_amount: 7, buy_lg_amount: 1, buy_lg_amount_rate: 1, buy_md_amount: 1, buy_sm_amount: 1 }] });
  const [header, , row] = cells((await ask('money_flow', { query_type: 'stock_ths', trade_date: '20250320' })).text);
  assert.equal(row[header.indexOf('5日主力净额(万)')], '7');
  assert.equal(row[header.indexOf('当日净额(万)')], '5');
});

test('a missing permission is not reported as a rate limit', async t => {
  upstream(t, { moneyflow_mkt_dc: { reply: () => refusal(NO_PERMISSION) }, moneyflow_ind_dc: { reply: () => refusal(RATE_LIMITED) } });
  assert.match((await ask('money_flow', { query_type: 'market', trade_date: '20260105' })).text, /Tushare（账号积分或权限不足）/);
  assert.match((await ask('money_flow', { query_type: 'sector', trade_date: '20260105' })).text, /Tushare（访问频次超限，请稍后再试）/);
});

// ── margin_trade ─────────────────────────────────────────────────────────────

test('margin securities are counted on the newest day, not once per day', async t => {
  // Three securities on five days, newest first; doc 326.
  const day = trade_date => [['510050.SH', '50ETF', 'SSE'], ['688981.SH', '中芯国际', 'SSE'], ['000001.SZ', '平安银行', 'SZSE']]
    .map(([ts_code, name, exchange]) => ({ trade_date, ts_code, name, exchange }));
  const rows = ['20260605', '20260604', '20260603', '20260602', '20260601'].flatMap(day);
  const requests = upstream(t, { margin_secs: { rows, limit: 5 } });
  const { text } = await ask('margin_trade', { data_type: 'margin_secs', start_date: '20260601', end_date: '20260605' });
  assert.match(text, /标的数量: 3只（20260605 当日）/);
  assert.match(text, /上交所 \| 2只 \| 66\.67%/);
  assert.match(text, /详细标的列表 \(前3条\)/);
  assert.equal(requests.length, 1, 'older pages are not needed');
  assert.doesNotMatch(text, /数据不完整/);

  const one = await ask('margin_trade', { data_type: 'margin_secs', ts_code: '000001.SZ', start_date: '20260601' });
  assert.equal(cells(one.text).filter(row => row[0] === '000001.SZ').length, 5, 'one security lists every day');
  assert.match(one.text, /查询期间: 20260601 ~ 最新/);
});

// doc 58. The Friday row is invented: 深交所 and 北交所 publish Friday's figures on Monday morning.
const MARGIN = [
  { trade_date: '20180803', exchange_id: 'SSE', rzye: 5.3e11, rzmre: 9e10, rzche: 9e10, rqye: 6e9, rqmcl: 8e7, rqyl: 1e8, rzrqye: 5.36e11 },
  { trade_date: '20180802', exchange_id: 'SZSE', rzye: 3.495054e11, rzmre: 1.347549e10, rzche: 1.463921e10, rqye: 1.08338e9, rqmcl: 24418046, rqyl: 1e8, rzrqye: 3.505888e11 },
  { trade_date: '20180802', exchange_id: 'SSE', rzye: 5.311746e11, rzmre: 1.484584e10, rzche: 1.573947e10, rqye: 6.029618e9, rqmcl: 83721012, rqyl: 1e8, rzrqye: 5.372042e11 },
];

test('a day that not every exchange has reported is neither the latest nor part of the average', async t => {
  upstream(t, { margin: MARGIN });
  const { text } = await ask('margin_trade', { data_type: 'margin', start_date: '20180801', end_date: '20180805' });
  assert.match(text, /20180803 只有上交所的数据，缺深交所（通常是尚未公布），未计入最新概览和期间统计/);
  assert.match(text, /最新数据概览 \(20180802\)/);
  assert.match(text, /融资融券余额 \| 8877\.93亿元/);
  assert.match(text, /期间统计汇总（1 个交易日）/);
  assert.match(text, /融资买入额 \| 283\.21亿元 \| 283\.21亿元/);
  assert.match(text, /\| 20180803 \| 上交所（缺深交所） \|/);

  const friday = await ask('margin_trade', { data_type: 'margin', start_date: '20180803', end_date: '20180805' });
  assert.match(friday.text, /20180803 只有上交所的数据，缺深交所（通常是尚未公布），以下不是全市场合计/);
  assert.doesNotMatch(friday.text, /期间统计汇总/);

  // Two such days in a row: the second must not take the first as its measure.
  upstream(t, { margin: [{ ...MARGIN[0], trade_date: '20180806' }, ...MARGIN] });
  const both = await ask('margin_trade', { data_type: 'margin', start_date: '20180801', end_date: '20180806' });
  assert.match(both.text, /最新数据概览 \(20180802\)/);
  for (const date of ['20180806', '20180803']) assert.match(both.text, new RegExp(`${date} 只有上交所的数据，缺深交所`));

  const one = await ask('margin_trade', { data_type: 'margin', exchange: 'SSE', start_date: '20180801', end_date: '20180805' });
  assert.match(one.text, /最新数据概览 \(20180803\)/);
  assert.doesNotMatch(one.text, /通常是尚未公布/);
});

test('a missing figure of one exchange leaves the total missing', async t => {
  upstream(t, { margin: MARGIN.slice(1).map((row, index) => (index ? row : { ...row, rzche: null })) });
  const { text } = await ask('margin_trade', { data_type: 'margin', start_date: '20180802', end_date: '20180802' });
  assert.match(text, /融资偿还额 \| N\/A \| N\/A/);
  assert.match(text, /融资买入额 \| 283\.21亿元/);
});

test('market totals refuse a stock code and point to the right data type', async t => {
  const requests = upstream(t, { margin: MARGIN });
  const refused = await ask('margin_trade', { data_type: 'margin', ts_code: '600519.SH', start_date: '20180802' });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /data_type=margin 是交易所汇总.*data_type=margin_detail/);
  assert.match((await ask('margin_trade', { data_type: 'margin_detail', start_date: '20180802' })).text, /需要填写 ts_code/);
  assert.match((await ask('margin_trade', { data_type: 'other', start_date: '20180802' })).text, /margin_secs、margin、margin_detail、slb_len_mm/);
  assert.deepEqual(requests, []);

  upstream(t, { slb_len_mm: [] });
  const stopped = await ask('margin_trade', { data_type: 'slb_len_mm', start_date: '20260101' });
  assert.equal(stopped.isError, false);
  assert.match(stopped.text, /暂无数据：20260101 ~ 最新 没有记录。该接口已停止更新/);
});

// ── block_trade ──────────────────────────────────────────────────────────────

test('block trade totals cover all pages, and a part is called a part', async t => {
  const days = Array.from({ length: 22 }, (_, index) => String(20260630 - index));
  const rows = days.flatMap(trade_date => Array.from({ length: 100 }, () => ({ ts_code: '601318.SH', trade_date, price: 50, vol: 10, amount: 500, buyer: 'A', seller: 'B' })));
  const requests = upstream(t, { block_trade: { rows, limit: 1000 }, stock_basic: [] }); // doc 161: 单次最大1000条
  const whole = await ask('block_trade', { start_date: '20260601', end_date: '20260630' });
  assert.deepEqual(requests.filter(request => request.api_name === 'block_trade').map(request => request.params.offset), [undefined, 1000, 2000]);
  assert.match(whole.text, /交易记录: 共 2200 条/);
  assert.match(whole.text, /累计成交量: 22,000 万股/);
  assert.match(whole.text, /交易天数: 22 天/);
  assert.doesNotMatch(whole.text, /数据不完整|只含已取得的部分/);

  upstream(t, { block_trade: { rows, limit: 1000, reply: (_body, count) => (count === 2 ? refusal(RATE_LIMITED) : undefined) }, stock_basic: [] });
  const part = await ask('block_trade', { start_date: '20260601', end_date: '20260630' });
  assert.match(part.text, /交易记录: 已取得 1000 条/);
  assert.match(part.text, /数据不完整：上游还有更多记录，本结果只含 1000 条（20260621 至 20260630）/);
  assert.match(part.text, /统计摘要（只含已取得的部分）/);
});

test('a block trade without volume does not distort the average price', async t => {
  const trade = { ts_code: '601318.SH', trade_date: '20181227', price: 10, amount: 1000, buyer: 'A', seller: 'B' };
  upstream(t, { block_trade: [{ ...trade, vol: 100 }, { ...trade, vol: null }], stock_basic: [] });
  const { text } = await ask('block_trade', { start_date: '20181227', end_date: '20181227' });
  assert.match(text, /平均成交价: 10\.00 元\/股/);
  assert.match(text, /缺少成交量或成交额: 1 笔，未计入平均成交价/);
  assert.match(text, /\| 601318\.SH \| 10\.00 \| N\/A \| 1,000 \|/);

  const none = await ask('block_trade', { code: '601318.SH', start_date: '20190101', end_date: '20190101' });
  assert.equal(none.isError, false);
  assert.match(none.text, /暂无大宗交易记录/);
});

// ── futures_data ─────────────────────────────────────────────────────────────

// doc 139: the documented request asks for C1905 and is answered with rows for C.
const HOLDINGS = [
  { broker: '东证期货', vol: 37161, vol_chg: -6435, long_hld: 15432, long_chg: 1837, short_hld: 14281, short_chg: -384 },
  { broker: '中信建投', vol: 12293, vol_chg: -1737 },
  { broker: '中粮期货', vol: 12331, vol_chg: -5430, long_hld: 45350, long_chg: 3705, short_hld: 70184, short_chg: -2658 },
].map(row => ({ trade_date: '20181113', symbol: 'C', ...row }));
const byProduct = { rows: HOLDINGS, reply: body => { delete body.params.symbol; } };

test('futures holdings are grouped by the symbols that came back', async t => {
  const requests = upstream(t, { fut_holding: { ...byProduct, reply: body => { body.asked = body.params.symbol; delete body.params.symbol; } } });
  for (const symbol of ['C1905', 'c']) {
    const { text } = await ask('futures_data', { trade_date: '20181113', symbol });
    assert.match(text, /\n## C\n/);
    assert.match(text, /上榜会员多头合计: 60782 手 \| 上榜会员空头合计: 84465 手（只含排名内的会员，不是全市场持仓量）/);
    assert.deepEqual(cells(text).slice(2).map(row => row[0]), ['中粮期货', '东证期货', '中信建投'], 'largest long position first');
    assert.deepEqual(cells(text).at(-1), ['中信建投', 'N/A', 'N/A', 'N/A', 'N/A', '12293', '-1737']);
  }
  assert.deepEqual(requests.map(request => request.asked), ['C1905', 'C']);
});

test('the broker filter works on the rows, because the interface has no such parameter', async t => {
  const requests = upstream(t, { fut_holding: byProduct });
  for (const broker of ['中粮期货', '中粮期货有限公司', '中粮']) {
    const { text } = await ask('futures_data', { trade_date: '20181113', symbol: 'C', broker });
    assert.deepEqual(cells(text).slice(2), [['中粮期货', '45350', '+3705', '70184', '-2658', '12331', '-5430']], broker);
    assert.doesNotMatch(text, /合计/);
  }
  assert.match((await ask('futures_data', { trade_date: '20181113', broker: '某某期货' })).text, /“某某期货”没有进入当日的会员排名。榜上共有 3 家会员/);
  assert.ok(requests.every(request => !('broker' in request.params)));

  upstream(t, { fut_holding: [] });
  const none = await ask('futures_data', { trade_date: '20181111' });
  assert.equal(none.isError, false, 'the explanation has to reach the caller');
  assert.match(none.text, /非交易日或数据尚未更新/);
});

// ── dragon_tiger_inst ────────────────────────────────────────────────────────

test('a seat on both top-five lists shows which list each row is from', async t => {
  // doc 107, rows 0 and 8
  const seat = { trade_date: '20210524', ts_code: '000001.SZ', exalter: '机构专用', buy: 19627524.05, buy_rate: 1, sell: 25593683.67, sell_rate: 1, net_buy: -5966159.62, reason: '涨幅偏离值达7%的证券' };
  upstream(t, { top_inst: [{ ...seat, side: '0' }, { ...seat, side: '1' }], stock_basic: [] });
  const { text } = await ask('dragon_tiger_inst', { trade_date: '20210524' });
  const [header, , first, second] = cells(text);
  assert.deepEqual([first, second].map(row => row[header.indexOf('side')]), ['买入前五', '卖出前五']);
  assert.match(text, /\| 000001\.SZ \| 涨幅偏离值达7%的证券 \| 19,627,524\.05 \|/, 'the seat counts once in the totals');

  const quiet = await ask('dragon_tiger_inst', { trade_date: '20210525' });
  assert.equal(quiet.isError, false);
  assert.match(quiet.text, /暂无数据/);
});

// ── hot_news_7x24 ────────────────────────────────────────────────────────────

test('hot news returns the newest items, as many as asked for, each with its time', async t => {
  // Oldest first, because doc 143 does not state an order.
  const rows = Array.from({ length: 300 }, (_, index) => ({ datetime: `2026-12-26 ${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}:00`, title: `标题${index}号`, content: `内容${index}号`, channels: '' }));
  upstream(t, { news: { rows, date: 'any' } });
  const items = text => [...text.matchAll(/\[(2026-12-26 [\d:]{8})\] (标题\d+号)/g)].map(match => match[2]);
  const five = await ask('hot_news_7x24', { limit: 5 });
  assert.deepEqual(items(five.text), ['标题299号', '标题298号', '标题297号', '标题296号', '标题295号']);
  assert.match(five.text, /\[2026-12-26 04:59:00\] 标题299号/);
  assert.equal(items((await ask('hot_news_7x24', { limit: 250 })).text).length, 250);
  assert.equal(items((await ask('hot_news_7x24', {})).text).length, 100);
});

test('only an item that adds nothing is removed, and the answer says so', async t => {
  // Both pairs are from the public Sina feed. An earlier version dropped the second fact of each.
  const facts = ['易方达纳指ETF今日停牌，自当日10:30起复牌。', '汇添富纳指ETF今日停牌，自当日10:30起复牌。', '财政部将招标2026年记账式附息（八十三期）国债。', '财政部将招标2026年记账式附息（八十四期）国债。'];
  const item = summary => ({ title: '', summary });
  assert.equal(withoutRepeats(facts.map(item)).length, 4);
  assert.deepEqual(withoutRepeats([item(facts[0]), item(facts[0]), item('易方达纳指ETF今日停牌')]), [item(facts[0])]);

  const rows = [facts[0], facts[0], facts[1]].map(content => ({ datetime: '2026-12-26 10:00:00', title: '', content }));
  upstream(t, { news: { rows, date: 'any' } });
  assert.match((await ask('hot_news_7x24', {})).text, /共 2 条，已去掉 1 条重复内容/);
});

test('hot news without items is an answer, and an HTTP error keeps its status', async t => {
  upstream(t, { news: [] });
  const none = await ask('hot_news_7x24', {});
  assert.equal(none.isError, false);
  assert.match(none.text, /暂无数据：最近 24 小时没有快讯记录/);
  assert.doesNotMatch(none.text, /Token|频控|网络异常/);
  upstream(t, { news: { reply: () => new Response('busy', { status: 429 }) } });
  assert.match((await ask('hot_news_7x24', {})).text, /访问频次超限（HTTP 429）/);
});
