import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { shanghaiToday } from '../build/providers/tushare/dates.js';
import { cashDividendsByYear, reportsKnownBy } from '../build/providers/tushare/tools/csiIndexConstituents.js';
import { normalizeIssueSize } from '../build/providers/tushare/units.js';
import { ask, cells, INTERFACES, RATE_LIMITED, refusal, upstream } from './helpers/tushare.mjs';

/** Figures come from the samples in the Tushare documentation (doc_id in the comment) unless a comment says otherwise. */

// ── macro_econ ───────────────────────────────────────────────────────────────

const macro = (indicator, start_date, end_date) => ask('macro_econ', { indicator, start_date, end_date });

test('GDP is labelled as the year-to-date figure it is', async t => {
  // doc 227. Its rates are year-to-date as well: the bureau published 6.2% for three quarters and 6.0% for the third.
  const requests = upstream(t, { cn_gdp: [
    { quarter: '2019Q3', gdp: 712845.4, gdp_yoy: 6.2, pi: 43005, pi_yoy: 2.9, si: 276912.5, si_yoy: 5.6, ti: 392927.9, ti_yoy: 7 },
    { quarter: '2019Q2', gdp: 460636.7, gdp_yoy: 6.3, pi: 23207, pi_yoy: 3, si: 179122.1, si_yoy: 5.8, ti: 258307.5, ti_yoy: 7 },
  ] });
  const { text } = await macro('gdp', '20190401', '20190930');
  assert.deepEqual([requests[0].params.start_q, requests[0].params.end_q], ['2019Q2', '2019Q3']);
  assert.match(text, /2019Q3（年初至本季度累计）\nGDP累计: 712845\.4亿元 {2}累计同比: 6\.2%/);
  assert.match(text, /第三产业累计: 392927\.9亿元/);
  assert.match(text, /不是单个季度的数值。单季金额 = 本季累计 − 上季累计/);
  assert.doesNotMatch(text, /GDP总值|当季/);
});

test('interbank rates show every documented tenor, and a missing one as N/A', async t => {
  const requests = upstream(t, {
    hibor: [{ date: '20181130', on: 1.525, '1w': 1.10125, '2w': 1.08, '1m': 1.20286, '2m': 1.8303, '3m': 2.03786, '6m': 2.32821, '12m': 2.65929 }], // doc 153
    libor: [{ date: '20181122', curr_type: 'USD', on: null, '1w': 2.22213, '1m': 2.31488, '2m': 2.48013, '3m': 2.68925, '6m': 2.88725, '12m': 3.1 }], // doc 152
    shibor_lpr: [{ date: '20181130', '1y': 4.31, '5y': null }], // doc 151, before the 5-year rate existed
    shibor_quote: [{ date: '20181101', bank: '民生银行', on_b: 2.54, on_a: 2.54, '1w_b': 2.65, '1w_a': 2.65, '2w_b': 2.67, '2w_a': 2.68, '1m_b': 2.68, '1m_a': 2.68, '3m_b': 2.9, '3m_a': 2.9, '6m_b': 3.2, '6m_a': 3.2, '9m_b': 3.41, '9m_a': 3.42, '1y_b': 3.5, '1y_a': 3.5 }], // doc 150
  });
  const documented = {
    hibor: ['date', 'on', '1w', '2w', '1m', '2m', '3m', '6m', '12m'],
    libor: ['date', 'curr_type', 'on', '1w', '1m', '2m', '3m', '6m', '12m'],
  };
  const hibor = await macro('hibor', '20181130', '20181130');
  assert.match(hibor.text, /6月: 2\.32821% {2}12月: 2\.65929%/);
  const libor = await macro('libor', '20181122', '20181122');
  assert.match(libor.text, /2018年11月22日 \(USD\)\n隔夜: N\/A {2}1周: 2\.22213%/);
  assert.match(libor.text, /LIBOR 已于 2024-09-30 全部停止发布/);
  assert.equal(requests[1].params.curr_type, 'USD');
  for (const request of requests) assert.deepEqual(request.fields.split(','), documented[request.api_name]);

  assert.match((await macro('lpr', '20181130', '20181130')).text, /1年: 4\.31% {2}5年: N\/A/);
  assert.match((await macro('shibor_quote', '20181101', '20181101')).text, /2周: 买价2\.67% 卖价2\.68%[^]*9月: 买价3\.41% 卖价3\.42%/);
});

test('LIBOR after its end is answered with the reason, without a request', async t => {
  const requests = upstream(t, { libor: [] });
  const { isError, text } = await macro('libor', '20250101', '20250131');
  assert.equal(isError, false);
  assert.match(text, /暂无数据：LIBOR 已于 2024-09-30 全部停止发布/);
  assert.deepEqual(requests, []);
});

test('social financing uses the documented interface, and the older name only if that one is unknown', async t => {
  const row = { month: '202307', inc_month: 5282, inc_cumval: 220800, stk_endval: 365.77 }; // doc 310
  const names = requests => requests.map(request => request.api_name);
  const documented = upstream(t, { sf_month: [row] });
  assert.match((await macro('cn_sf', '20230701', '20230731')).text, /当月增量: 5282亿元 {2}累计增量: 220800亿元\n存量期末值: 365\.77万亿元/);
  assert.deepEqual(names(documented), ['sf_month']);

  const renamed = upstream(t, { cn_sf: [row] });
  assert.match((await macro('cn_sf', '20230701', '20230731')).text, /5282亿元/);
  assert.deepEqual(names(renamed), ['sf_month', 'cn_sf']);

  for (const reply of [() => refusal('您的token不对，请确认。', 40101), () => refusal(RATE_LIMITED)]) {
    const refused = upstream(t, { sf_month: { reply }, cn_sf: [row] });
    assert.equal((await macro('cn_sf', '20230701', '20230731')).isError, true);
    assert.deepEqual(names(refused), ['sf_month'], 'another name does not cure a refusal');
  }
});

test('a period without records is reported as empty, not as an outage', async t => {
  upstream(t, { cn_cpi: [] });
  const none = await macro('cpi', '20300101', '20300131');
  assert.equal(none.isError, true, 'the search goes on to the next source');
  assert.match(none.text, /Tushare（无匹配数据）/);
});

test('a long macro series is fetched completely', async t => {
  const rows = Array.from({ length: 2870 }, (_, index) => ({ date: String(20251231 - index), on: 1 }));
  upstream(t, { shibor: { rows, limit: 2000 } }); // doc 149: 单次最大2000
  const { text } = await macro('shibor', '20150101', '20251231');
  assert.match(text, /数据条数: 2870条记录/);
  assert.doesNotMatch(text, /数据不完整/);
});

// ── convertible_bond ─────────────────────────────────────────────────────────

const bond = args => ask('convertible_bond', args);
const ISSUE = { ts_code: '110072.SH', ann_date: '20200814', plan_issue_size: 33.7, issue_size: 33.7 }; // doc 186
const BASIC = { ts_code: '110072.SH', bond_short_name: '广汇转债', par: 100, issue_size: 3.37e9, remain_size: 0, list_date: '20200910' };

test("a bond's own issue is found whatever its year", async t => {
  const requests = upstream(t, { cb_issue: [ISSUE] });
  const { text } = await bond({ data_type: 'issue', ts_code: '110072.SH' });
  assert.deepEqual(requests[0].params, { ts_code: '110072.SH' });
  assert.match(text, /计划发行总额: 33\.7亿元\n💰 实际发行总额: 33\.7亿元/);
  assert.doesNotMatch(text, /已废弃/, 'the advice about data_type=info belongs to info');

  await bond({ data_type: 'issue', end_date: '20201231' });
  assert.deepEqual(requests[1].params, { start_date: '20190101', end_date: '20201231' }, 'the default start lies before the end');
  const year = Number(shanghaiToday().slice(0, 4));
  const recent = await bond({ data_type: 'issue' });
  assert.deepEqual(requests[2].params, { start_date: `${year - 1}0101`, end_date: `${year}1231` });
  assert.match(recent.text, new RegExp(`公告日期范围: ${year - 1}0101 至 ${year}1231[^]*没有找到记录`));
});

test('the size of an issue is always in 亿元', () => {
  assert.deepEqual([33.7, '5.95', 3.37e9, 0, null].map(normalizeIssueSize), [33.7, 5.95, 33.7, 0, undefined]);
});

test('small winning rates keep their digits', async t => {
  // Published rates of 润禾转02, 特宝转债 and 圣泉转债; doc 186 gives the unit as %.
  for (const [rate, shown] of [[0.0008, '0.0008%'], [0.001, '0.001%'], [0.0061, '0.0061%'], [0.012345678, '0.01235%'], [1.5, '1.5%'], [0, '0%']]) {
    upstream(t, { cb_issue: [{ ...ISSUE, onl_code: '370285', onl_name: 'X', onl_winning_rate: rate }] });
    assert.ok((await bond({ data_type: 'issue', ts_code: '110072.SH' })).text.includes(`- 中签率: ${shown}\n`), shown);
  }
});

test('one failed half of info leaves the other half standing and gives the reason', async t => {
  upstream(t, { cb_basic: [BASIC], cb_issue: { reply: () => refusal(RATE_LIMITED) } });
  const partial = await bond({ data_type: 'info', ts_code: '110072.SH' });
  assert.equal(partial.isError, false);
  assert.match(partial.text, /广汇转债/);
  assert.match(partial.text, /可转债发行数据\n\n这一部分没有取到：访问频次超限，请稍后再试。/);
  assert.match(partial.text, /发行规模: 33\.7亿元\n📦 存续规模: 0亿元/, 'nothing outstanding is a figure, not a gap');
  assert.match(partial.text, /data_type=info 已废弃/);

  upstream(t, { cb_basic: [BASIC], cb_issue: [] });
  assert.match((await bond({ data_type: 'info', ts_code: '110072.SH' })).text, /可转债发行数据\n\n没有找到记录。/);

  upstream(t, { cb_basic: { reply: () => refusal(RATE_LIMITED) }, cb_issue: { reply: () => refusal(RATE_LIMITED) } });
  const failed = await bond({ data_type: 'info', ts_code: '110072.SH' });
  assert.equal(failed.isError, true);
  assert.match(failed.text, /Tushare（访问频次超限，请稍后再试）/);
});

test('no record of a bond is an answer, a missing code is explained', async t => {
  const requests = upstream(t, { cb_call: [], cb_share: [], cb_rate: [], cb_rating: [], top10_cb_holders: [] });
  for (const [data_type, subject] of [['call', '强赎数据'], ['conversion', '转股数据'], ['rate', '票面利率数据'], ['rating', '评级数据'], ['holders', '十大持有人数据']]) {
    const none = await bond({ data_type, ts_code: '110072.sh' });
    assert.equal(none.isError, false);
    assert.match(none.text, new RegExp(`${subject} — 110072\\.SH\\n\\n暂无数据`));
    const asked = requests.length;
    const missing = await bond({ data_type });
    assert.equal(missing.isError, true);
    assert.match(missing.text, new RegExp(`data_type=${data_type} 需要填写 ts_code（可转债代码），如 110072\\.SH`));
    assert.equal(requests.length, asked);
  }
});

// ── csi_index_constituents ───────────────────────────────────────────────────

const INDEX = '000300.SH';
const [MOUTAI, PING_AN] = ['600519.SH', '601318.SH'];
const quote = (ts_code, trade_date, close, pct_chg) => ({ ts_code, trade_date, open: close, high: close, low: close, close, pct_chg });
const report = (ts_code, ann_date, end_date, roe, eps) => ({
  ts_code, ann_date, end_date, eps, roe, roa: 1, netprofit_margin: 1, ocfps: 1, debt_to_assets: 1, or_yoy: 1, assets_turn: 1, grossprofit_margin: 1, saleexp_to_gr: 1, adminexp_of_gr: 1, finaexp_of_gr: 1,
});
/** Invented figures: both companies earn 34% a year, but only one has published its first quarter. */
const csi = extra => ({
  index_daily: [quote(INDEX, '20240424', 3500, 1)],
  // Oldest first, as in the sample of doc 96.
  index_weight: ['20240229', '20240329'].flatMap(trade_date => [[MOUTAI, trade_date === '20240329' ? 5 : 9], [PING_AN, 3]].map(([con_code, weight]) => ({ index_code: INDEX, con_code, trade_date, weight }))),
  daily: [quote(MOUTAI, '20240424', 1700, 1), quote(PING_AN, '20240424', 40, 1)],
  daily_basic: [{ ts_code: MOUTAI, trade_date: '20240419', pe_ttm: 28, pb: 9, dv_ratio: 1.8 }, { ts_code: PING_AN, trade_date: '20240419', pe_ttm: 8, pb: 0.8, dv_ratio: 6 }],
  // doc 79: start_date and end_date filter by report period
  fina_indicator: { date: 'end_date', rows: [
    report(MOUTAI, '20240423', '20240331', 8.5, 15), report(MOUTAI, '20240403', '20231231', 34, 59), report(MOUTAI, '20231021', '20230930', 25, 42),
    report(PING_AN, '20240322', '20231231', 34, 4.8), report(PING_AN, '20231028', '20230930', 20, 3),
  ] },
  dividend: { date: 'any', rows: [
    { ts_code: MOUTAI, end_date: '20231231', ann_date: '20240403', div_proc: '预案', cash_div_tax: 29.5 }, { ts_code: MOUTAI, end_date: '20221231', ann_date: '20230331', div_proc: '实施', cash_div_tax: 25 },
    { ts_code: PING_AN, end_date: '20231231', ann_date: '20240322', div_proc: '预案', cash_div_tax: 0 },
  ] },
  stock_basic: [],
  ...extra,
});
const constituents = async (start_date, end_date) => {
  const { isError, text } = await ask('csi_index_constituents', { index_code: INDEX, start_date, end_date });
  const [header, , ...rows] = cells(text);
  const cell = (code, title) => rows.find(row => row[0] === code)?.[header.indexOf(title)];
  return { isError, text, rows, cell };
};

test('constituents show which report, weight and valuation date they are from', async t => {
  const requests = upstream(t, csi());
  const { text, cell } = await constituents('20240401', '20240424');
  assert.deepEqual([cell(MOUTAI, '报告期'), cell(MOUTAI, 'ROE(%)')], ['20240331', '8.5']);
  assert.deepEqual([cell(PING_AN, '报告期'), cell(PING_AN, 'ROE(%)')], ['20231231', '34']);
  assert.match(text, /权重日期: 20240329，共 2 只，权重合计 8%/);
  assert.match(text, /估值日期: 20240419/);
  assert.match(text, /报告期可能不同/);
  assert.deepEqual([cell(MOUTAI, '权重(%)'), cell(MOUTAI, '现金分红率(%)'), cell(MOUTAI, '分红年度')], ['5', '50', '2023']);
  assert.equal(cell(PING_AN, '现金分红率(%)'), '0', 'no dividend is a result, not a gap');
  assert.doesNotMatch(text, /部分数据没有取到|数据不完整/);
  assert.deepEqual(requests.filter(request => request.api_name === 'index_weight').map(request => request.params), [{ index_code: INDEX, start_date: '20231226', end_date: '20240424' }]);
});

test('a past date uses only what was published by then', async t => {
  upstream(t, csi({ index_weight: [{ index_code: INDEX, con_code: MOUTAI, trade_date: '20231229', weight: null }], daily: [quote(MOUTAI, '20240110', 1600, 1)] }));
  const { cell } = await constituents('20240102', '20240110');
  assert.deepEqual([cell(MOUTAI, '报告期'), cell(MOUTAI, 'ROE(%)')], ['20230930', '25'], 'the annual report came out on 20240403');
  assert.equal(cell(MOUTAI, '权重(%)'), 'N/A', 'a missing weight is not 0');

  // doc 79: 600000.SH published its annual and first-quarter reports on the same day.
  const sameDay = [{ ann_date: '20180428', end_date: '20171231' }, { ann_date: '20180428', end_date: '20180331' }];
  for (const rows of [sameDay, [...sameDay].reverse()]) assert.equal(reportsKnownBy(rows, '20180501')[0].end_date, '20180331');
  assert.deepEqual(reportsKnownBy(sameDay, '20180427'), []);
});

test('constituents that could not be fetched are counted, with the reason', async t => {
  const codes = Array.from({ length: 300 }, (_, index) => `${600000 + index}.SH`);
  // 200 calls a minute for 2000 points: https://tushare.pro/document/1?doc_id=290
  const limited = { reply: (_body, count) => (count > 200 ? refusal(RATE_LIMITED) : undefined) };
  let open = 0;
  let most = 0;
  const requests = upstream(t, csi({
    index_weight: codes.map(con_code => ({ index_code: INDEX, con_code, trade_date: '20240424', weight: 1 / 3 })),
    daily: { rows: codes.map(code => quote(code, '20240424', 10, 1)), ...limited },
    fina_indicator: { date: 'end_date', rows: codes.map(code => report(code, '20240401', '20231231', 10, 1)), ...limited },
    dividend: { rows: [], ...limited },
  }));
  const answer = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    most = Math.max(most, ++open);
    await new Promise(resolve => setImmediate(resolve));
    return answer(...args).finally(() => { open -= 1; });
  };
  const { isError, text, rows, cell } = await constituents('20240424', '20240424');
  assert.equal(isError, false);
  assert.equal(rows.length, 300);
  for (const what of ['行情', '财务指标', '分红']) assert.ok(text.includes(`${what} 100 项（访问频次超限，请稍后再试）`), what);
  assert.equal(rows.filter(row => cell(row[0], 'ROE(%)') === 'N/A').length, 100);
  assert.ok(most <= 61, `${most} requests at a time`);
  assert.equal(requests.filter(request => request.api_name === 'daily').length, 300);
});

test('an index without weights goes on to the next source, wrong arguments do not', async t => {
  upstream(t, csi({ index_weight: [] }));
  const none = await constituents('20240401', '20240424');
  assert.equal(none.isError, true);
  assert.match(none.text, /Tushare（无匹配数据）/);
  const requests = upstream(t, csi());
  for (const [args, message] of [
    [{}, /请填写 index_code/],
    [{ index_code: INDEX }, /请填写 start_date/],
    [{ index_code: INDEX, start_date: '20240401', end_date: '2024/04/24' }, /参数 end_date 应为有效的日期/],
  ]) assert.match((await ask('csi_index_constituents', args)).text, message);
  assert.deepEqual(requests, []);
  assert.equal((await ask('csi_index_constituents', { index_code: 'sh000300', start_date: '2024-04-01', end_date: '2024-04-24' })).isError, false);
});

test('a dividend of 0 counts only when nothing else was announced for the period', () => {
  const row = (end_date, ann_date, cash_div_tax) => ({ end_date, ann_date, cash_div_tax });
  assert.deepEqual([...cashDividendsByYear([row('20231231', '20240401', 0), row('20221231', '20230401', 2), row('20221231', '20230601', 0), row('20211231', '20220401', null)])].sort(), [['2022', 2], ['2023', 0]]);
});

// ── names, arguments, structure ──────────────────────────────────────────────

test('Beijing and delisted stocks are named too', async t => {
  const trade = { trade_date: '20260105', price: 10, vol: 1, amount: 10, buyer: 'A', seller: 'B' };
  const listed = [{ ts_code: '600519.SH', name: '贵州茅台', fullname: '贵州茅台酒股份有限公司', list_status: 'L' }, { ts_code: '920799.BJ', name: '艾融软件', fullname: '上海艾融软件股份有限公司', list_status: 'L' }];
  const apis = codes => ({ block_trade: codes.map(ts_code => ({ ts_code, ...trade })), stock_basic: [...listed, { ts_code: '000024.SZ', name: '招商地产(退)', fullname: '招商局地产控股股份有限公司', list_status: 'D' }] });
  const ask5 = () => ask('block_trade', { start_date: '20260105', end_date: '20260105' });
  let requests = upstream(t, apis(['920799.BJ', '600519.SH', '510050.SH']));
  assert.match((await ask5()).text, /- \*\*600519\.SH\*\*: 贵州茅台酒股份有限公司\n- \*\*920799\.BJ\*\*: 上海艾融软件股份有限公司/);
  assert.equal(requests.filter(request => request.api_name === 'stock_basic').length, 1, 'one list for all codes');
  requests = upstream(t, apis(['000024.SZ']));
  assert.match((await ask5()).text, /- \*\*000024\.SZ\*\*: 招商局地产控股股份有限公司/);
  assert.deepEqual(requests.filter(request => request.api_name === 'stock_basic').map(request => request.params.list_status), ['L', 'D']);
});

test('a wrong or missing argument is explained and never sent', async t => {
  const requests = upstream(t, {});
  for (const [tool, args, message] of [
    ['block_trade', { code: '600519.SH' }, /请填写 start_date 和 end_date/],
    ['margin_trade', { data_type: 'margin' }, /请填写 start_date/],
    ['margin_trade', { start_date: '20260101' }, /参数 data_type 应为/],
    ['futures_data', { symbol: 'IF' }, /请填写 trade_date/],
    ['dragon_tiger_inst', { ts_code: '600519.SH' }, /请填写 trade_date/],
    ['dragon_tiger_inst', { trade_date: '2026-01-05' }, /参数 trade_date 应为有效的日期/],
    ['money_flow', { query_type: 'northbound', start_date: '20260101', end_date: '20260131' }, /不带 ts_code 时，请填写 trade_date/],
    ['money_flow', { query_type: 'fund' }, /参数 query_type 应为 stock、market、sector/],
    ['money_flow', { start_date: '20260230' }, /参数 start_date 应为有效的日期/],
    ['macro_econ', { indicator: 'gdp', start_date: '2024-01-01' }, /参数 start_date 应为有效的日期/],
    ['convertible_bond', { data_type: 'quote' }, /参数 data_type 应为 issue、info、call/],
  ]) {
    const refused = await ask(tool, args);
    assert.equal(refused.isError, true, tool);
    assert.match(refused.text, message);
    assert.doesNotMatch(refused.text, /undefined|没有可用的数据源/);
  }
  assert.deepEqual(requests, []);
});

test('every kind of query uses documented interfaces, parameters and fields', async t => {
  // The stand-in fails the test on any undocumented name. The rest of csi_index_constituents is covered above.
  const requests = upstream(t, Object.fromEntries(INTERFACES.map(name => [name, []])));
  const code = '600519.SH';
  const queries = {
    macro_econ: ['shibor', 'lpr', 'gdp', 'cpi', 'ppi', 'cn_m', 'cn_pmi', 'cn_sf', 'shibor_quote', 'libor', 'hibor'].map(indicator => ({ indicator })),
    margin_trade: [{ data_type: 'margin', exchange: 'SSE' }, { data_type: 'margin_secs', ts_code: code, exchange: 'SSE' }, { data_type: 'margin_detail', ts_code: code }, { data_type: 'slb_len_mm', ts_code: code }],
    convertible_bond: ['issue', 'info', 'call', 'conversion', 'rate', 'rating', 'holders'].map(data_type => ({ data_type, ts_code: '110072.SH' })),
    money_flow: [{ query_type: 'market' }, { query_type: 'hsgt_flow' }, { query_type: 'northbound', trade_date: '20240105' }, { query_type: 'sector', ts_code: 'BK0447.DC', content_type: '行业' },
      ...['stock', 'northbound', 'stock_ths', 'concept_ths'].map(query_type => ({ query_type, ts_code: code }))],
    block_trade: [{ code }],
    dragon_tiger_inst: [{ trade_date: '20240105', ts_code: code }],
    futures_data: [{ trade_date: '20240105', symbol: 'IF', broker: 'X' }],
    hot_news_7x24: [{ limit: 5 }],
    csi_index_constituents: [{ index_code: INDEX }],
  };
  for (const [tool, list] of Object.entries(queries)) {
    for (const args of list) await ask(tool, { start_date: '20240101', end_date: '20240131', ...args });
  }
  assert.deepEqual([...new Set(requests.map(request => request.api_name))].sort(), [
    'block_trade', 'cb_basic', 'cb_call', 'cb_issue', 'cb_rate', 'cb_rating', 'cb_share', 'cn_cpi', 'cn_gdp', 'cn_m', 'cn_pmi', 'cn_ppi', 'fut_holding', 'hibor', 'hk_hold', 'hsgt_top10',
    'index_daily', 'index_weight', 'libor', 'margin', 'margin_detail', 'margin_secs', 'moneyflow', 'moneyflow_cnt_ths', 'moneyflow_hsgt', 'moneyflow_ind_dc', 'moneyflow_mkt_dc', 'moneyflow_ths',
    'news', 'sf_month', 'shibor', 'shibor_lpr', 'shibor_quote', 'slb_len_mm', 'top10_cb_holders', 'top_inst',
  ]);
});

test('only client.ts talks to Tushare', () => {
  // Files that still use the address themselves. This list may only get shorter.
  const legacy = new Set(['companyPerformance', 'companyPerformance_hk', 'companyPerformance_us', 'fundData', 'fundManagerByName', 'indexData', 'stockData', 'stockDataMinutes'].map(name => `tools/${name}.ts`));
  const root = new URL('../src/providers/tushare/', import.meta.url);
  const files = readdirSync(root, { recursive: true }).map(name => String(name).replaceAll('\\', '/')).filter(name => name.endsWith('.ts'));
  const senders = files.filter(name => /\bAPI_URL\b|\bapi\.(?:tushare\.pro|waditu\.com)\b/.test(readFileSync(new URL(name, root), 'utf8')));
  assert.ok(senders.includes('client.ts') && senders.includes('config.ts'));
  assert.deepEqual(senders.filter(name => name !== 'client.ts' && name !== 'config.ts' && !legacy.has(name)), []);
});
