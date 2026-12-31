import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { createGildataProvider } from '../../build/providers/gildata/index.js';
import { REQUIRED_PARAMS, TOOL_MAPPINGS } from '../../build/providers/gildata/mappings.js';
import { ProviderError } from '../../build/providers/types.js';
import { context, empty, responses, schemas, startUpstream, toolResult } from '../helpers/gildata.mjs';

const NOW = () => Date.parse('2030-01-31T18:00:00Z');
const A_SHARE = { tool: 'stock_data', args: { code: '699999.SH', market_type: 'cn', start_date: '20300101', end_date: '20300103' } };
const HK = { tool: 'stock_data', args: { code: '08999.HK', market_type: 'hk' } };
const US = { tool: 'stock_data', args: { code: 'ZVZZT', market_type: 'us' } };

const candidate = (code, refCode, caption, keywords = '') => ({
  ...responses.ParamCandidateRecall.candidates[0], code, ref_code: refCode, caption, keywords, description: caption,
});
const recalled = (call, candidates) => toolResult(...call.args.recall_list.map(item => ({
  api_name: item.api_name, param_name: item.param_name, keyword: item.keyword, candidates,
})));

async function setup(t, answer) {
  const upstream = await startUpstream(t, (body, call, count) => answer(call, count));
  const provider = createGildataProvider({ endpoint: upstream.endpoint, now: NOW, retryBaseMs: 1 });
  return { provider, calls: upstream.calls };
}

async function kindOf(promise) {
  const error = await promise.then(() => assert.fail('expected a ProviderError'), reason => reason);
  assert(error instanceof ProviderError, String(error?.stack));
  return error;
}

const cell = (result, key) => result.tables[0].rows[0][key];
const unit = (result, key) => result.tables[0].columns.find(column => column.key === key)?.unit;

// Case 1 of #47: bad input is answered with an empty table and isError false.
test('an empty upstream table becomes ProviderError empty, never a result', async t => {
  const { provider } = await setup(t, empty);
  for (const request of [
    A_SHARE,
    { tool: 'index_data', args: { code: '000999.CSI' } },
    { tool: 'company_performance', args: { ts_code: '699999.SH', data_type: 'company_basic' } },
    { tool: 'macro_econ', args: { indicator: 'cpi', start_date: '20290101', end_date: '20300131' } },
    { tool: 'finance_news', args: { query: '虚构科技' } },
  ]) {
    assert.equal((await kindOf(provider.execute(request, context()))).kind, 'empty', request.tool);
  }
});

test('missing or malformed input is refused locally, with no request sent', async t => {
  const { provider, calls } = await setup(t, empty);
  const cases = [
    ['invalid_input', { tool: 'stock_data', args: { market_type: 'cn' } }],
    ['invalid_input', { tool: 'stock_data', args: { market_type: 'cn', code: '  ' } }],
    ['invalid_input', { tool: 'finance_news', args: {} }],
    ['invalid_input', { tool: 'finance_news', args: { query: '""' } }],
    ['invalid_input', { ...A_SHARE, args: { ...A_SHARE.args, start_date: '2030-01-01' } }],
    ['invalid_input', { ...A_SHARE, args: { ...A_SHARE.args, start_date: '20300105' } }],
    ['unsupported', { tool: 'stock_data', args: { market_type: 'cn', code: 'abc' } }],
    ['unsupported', { tool: 'stock_data', args: { market_type: 'crypto', code: 'BTCUSDT' } }],
  ];
  for (const [kind, request] of cases) {
    assert.equal((await kindOf(provider.execute(request, context()))).kind, kind, JSON.stringify(request));
  }
  assert.equal(calls.length, 0);
});

test('every mapping sends only declared parameters and all required ones', () => {
  const byName = new Map(schemas.map(schema => [schema.name, schema]));
  for (const mapping of TOOL_MAPPINGS) {
    const { properties, required = [] } = byName.get(mapping.api).inputSchema;
    const sent = [...Object.keys(mapping.params), 'pageNo', 'pageSize'];
    assert.deepEqual(sent.filter(name => !(name in properties)), [], mapping.title);
    assert.deepEqual(required.filter(name => !sent.includes(name)), [], mapping.title);
    assert.deepEqual(required.filter(name => !REQUIRED_PARAMS[mapping.api].includes(name)), [], mapping.title);
  }
});

// Case 2 of #47: code formats differ by market.
test('A shares and indices are queried by exchange code; Hong Kong and US stocks by internal code', async t => {
  const { provider, calls } = await setup(t, call => {
    if (call.tool !== 'ParamCandidateRecall') return toolResult(responses[call.tool]);
    return recalled(call, call.args.recall_list[0].api_name === 'HKStockDailyQuotes'
      ? [candidate('900002', '08999.HK', '虚构控股', '08999，08999.HK'), candidate('900009', '08998.HK', '另一控股')]
      : [candidate('900003', 'ZVZZT.O', '虚构公司')]);
  });

  await provider.execute(A_SHARE, context());
  assert.deepEqual(calls.at(-1).args, {
    stockObject: ['699999.SH'], restorationStatus: '3', beginDate: '2030-01-01', endDate: '2030-01-03', pageNo: 1, pageSize: 5000,
  });
  await provider.execute({ tool: 'index_data', args: { code: '000999.csi' } }, context());
  assert.deepEqual(calls.at(-1).args.indexObject, ['000999.CSI']);
  assert.equal(calls.at(-1).args.endDate, '2030-02-01', 'the default end date is today in China, not in UTC');

  await provider.execute(HK, context());
  assert.equal(calls.at(-2).tool, 'ParamCandidateRecall');
  assert.deepEqual(calls.at(-1).args.stockObject, ['900002']);
  await provider.execute(US, context());
  assert.deepEqual(calls.at(-1).args.stockObject, ['900003']);

  const before = calls.length;
  await provider.execute({ ...HK, args: { ...HK.args, code: '8999' } }, context());
  await provider.execute(HK, context());
  assert.equal(calls.length - before, 3, 'a known code is not looked up again');
  await provider.execute(HK, context('another-token'));
  assert.equal(calls.length - before, 5, 'another credential does its own lookup');
});

test('an ambiguous or inexact candidate list is an error that names the candidates', async t => {
  let candidates;
  const { provider, calls } = await setup(t, call => recalled(call, candidates));

  candidates = [candidate('1', '08999.HK', '虚构控股'), candidate('2', '08999.HK', '虚构控股优先股')];
  const several = await kindOf(provider.execute(HK, context()));
  assert.equal(several.kind, 'unsupported', 'another source may still know the code');
  assert.match(several.message, /虚构控股（08999\.HK，内码 1）；虚构控股优先股（08999\.HK，内码 2）/);

  candidates = [candidate('3', '08998.HK', '相近控股')];
  const inexact = await kindOf(provider.execute(HK, context()));
  assert.equal(inexact.kind, 'unsupported', 'a single near miss is still not the requested stock');
  assert.match(inexact.message, /没有完全匹配.*相近控股/);
  assert.match(inexact.reason, /^代码 08999\.HK 没有完全匹配的标的，候选：相近控股（08998\.HK，内码 3）$/, 'the route line shows the candidates');

  candidates = [];
  assert.equal((await kindOf(provider.execute(HK, context()))).kind, 'empty');
  assert(calls.every(call => call.tool === 'ParamCandidateRecall'), 'no quote request with a guessed code');
});

test('a US share class is not confused with its base ticker', async t => {
  const { provider, calls } = await setup(t, call => (call.tool === 'ParamCandidateRecall'
    ? recalled(call, [candidate('1', 'ZVZ.A.N', '虚构 A'), candidate('2', 'ZVZ.B.N', '虚构 B')])
    : toolResult(responses.USStockDailyQuotes)));
  await provider.execute({ tool: 'stock_data', args: { code: 'ZVZ.B', market_type: 'us' } }, context());
  assert.deepEqual(calls.at(-1).args.stockObject, ['2']);
  assert.equal((await kindOf(provider.execute({ tool: 'stock_data', args: { code: 'ZVZ', market_type: 'us' } }, context()))).kind, 'unsupported');
});

// Case 3 of #47: units differ by market.
test('volume and turnover are converted to shares and the currency of the data', async t => {
  const { provider } = await setup(t, call => (call.tool === 'ParamCandidateRecall'
    ? recalled(call, [candidate('900002', '08999.HK', '虚构控股'), candidate('900003', 'ZVZZT.O', '虚构公司')])
    : toolResult(responses[call.tool])));

  const expected = [
    [A_SHARE, 12_345_678, 124_074_064, 'CNY'],
    [HK, 12_345_678, 124_074_064, 'HKD'],
    [US, 12_345_678, 124_074_064, 'USD'],
    [{ tool: 'index_data', args: { code: '000999.CSI' } }, 20_000_005_000, 32_150_000_000, 'CNY'],
  ];
  for (const [request, volume, amount, currency] of expected) {
    const result = await provider.execute(request, context());
    assert.equal(cell(result, 'volume'), volume);
    assert.equal(cell(result, 'amount'), amount);
    assert.equal(unit(result, 'volume'), 'share');
    assert.equal(unit(result, 'amount'), currency);
  }

  const company = await provider.execute({ tool: 'company_performance', args: { ts_code: '699999.SH', data_type: 'company_basic' } }, context());
  assert.equal(cell(company, 'registered_capital'), 50_005_000);
  assert.equal(cell(company, 'legalconsultant1'), null);
});

test('currency comes from the currency column even though labels say 元, and is never assumed abroad', async t => {
  const quotes = structuredClone(responses.USStockDailyQuotes);
  assert.match(quotes.columns.close, /元/);
  const { provider } = await setup(t, call => (call.tool === 'ParamCandidateRecall'
    ? recalled(call, [candidate('900003', 'ZVZZT.O', '虚构公司')])
    : toolResult(quotes)));
  assert.equal(unit(await provider.execute(US, context()), 'close'), 'USD');

  delete quotes.columns.currency;
  delete quotes.rows[0].currency;
  const unknown = await provider.execute(US, context());
  assert.equal(unit(unknown, 'close'), undefined);
  assert.match(unknown.notes.join(), /未标注币种/);

  delete quotes.columns.turnovervalue;
  delete quotes.rows[0].turnovervalue;
  const changed = await kindOf(provider.execute(US, context()));
  assert.equal(changed.kind, 'invalid_response');
  assert.match(changed.message, /turnovervalue/);
});

// Case 4 of #47: calls take 1.0 to 4.3 seconds.
test('a slow upstream ends in a timeout instead of hanging, and a cancelled request stops', async t => {
  const upstream = await startUpstream(t, () => new Promise(() => {}));
  const provider = createGildataProvider({ endpoint: upstream.endpoint, timeoutMs: 50 });
  assert.equal((await kindOf(provider.execute(A_SHARE, context()))).kind, 'timeout');

  const waiting = createGildataProvider({ endpoint: upstream.endpoint });
  assert.equal((await kindOf(waiting.execute(A_SHARE, context('test-token', AbortSignal.timeout(50))))).kind, 'unavailable');
});

test('quote pages continue past the old five-page cutoff until the total is covered', async t => {
  const row = responses.StockDailyQuote.rows[0];
  const page = (pageNo, total) => toolResult({
    ...responses.StockDailyQuote,
    requested: total,
    rows: Array.from({ length: 200 }, (_, index) => ({ ...row, turnoverdeals: pageNo * 1000 + index })),
  });
  let total = 400;
  const { provider, calls } = await setup(t, call => page(call.args.pageNo, total));
  const complete = await provider.execute(A_SHARE, context());
  assert.equal(complete.tables[0].rows.length, 400);
  assert.equal(calls.length, 2);

  total = 5000;
  const all = await provider.execute(A_SHARE, context());
  assert.equal(all.tables[0].rows.length, 5000);
  assert.equal(calls.length, 27);
});

test('statements look up subject codes, request yuan, and disclose subjects that did not resolve', async t => {
  const { provider, calls } = await setup(t, call => {
    if (call.tool !== 'ParamCandidateRecall') {
      const [row] = responses.FinancialStatement.rows;
      const rows = [
        { ...row, finstatementcode: 'child', finstatementsubject: '管理费用' },
        { ...row, finstatementcode: '8', finstatementsubject: '净利润' },
        { ...row, finstatementcode: '2' },
      ];
      return toolResult({ ...responses.FinancialStatement, requested: rows.length, rows });
    }
    return toolResult(...call.args.recall_list.map((item, index) => ({
      keyword: item.keyword,
      candidates: item.keyword === '稀释每股收益'
        ? [candidate('a', '', item.keyword), candidate('b', '', item.keyword)]
        : [candidate(String(index + 1), '', item.keyword), candidate('99', '', `${item.keyword}（其他）`)],
    })));
  });
  const result = await provider.execute({ tool: 'company_performance', args: { ts_code: '699999.SH', data_type: 'income_basic', period: '20291231' } }, context());
  const sent = calls.at(-1).args;
  assert.equal(sent.code, 'RAGAPI.FinancialStatement');
  assert.equal(sent.unit, '1');
  assert.deepEqual([sent.beginDate, sent.endDate], ['2029-12-31', '2029-12-31']);
  assert.equal(sent.finStatementSubject.length, 10);
  assert.match(result.notes.join(), /稀释每股收益/);
  assert.deepEqual([cell(result, 'subject'), cell(result, 'value'), cell(result, 'unit')], ['营业收入', 123_456_789.12, '元']);
  assert.deepEqual(result.tables[0].rows.map(row => row.subject), ['营业收入', '净利润']);
  assert.equal(result.tables[0].total, 2);
});

test('macro data drills into the one headline series, and refuses to pick between several', async t => {
  const request = { tool: 'macro_econ', args: { indicator: 'cpi', start_date: '20290101', end_date: '20300131' } };
  const list = structuredClone(responses.MacroIndustryEDB);
  const { provider, calls } = await setup(t, call => toolResult(call.tool === 'ItemDetailQuery' ? responses.ItemDetailQuery : list));
  const result = await provider.execute(request, context());
  assert.deepEqual(calls.at(-1).args, { detailApiUrl: list.rows[1].detailApiUrl, detailApiParams: list.rows[1].detailApiParams });
  assert.deepEqual(result.tables[0].rows, [{ date: '2030-01-31', value: 101.2 }, { date: '2029-12-31', value: 101.5 }]);
  assert.match(result.notes[0], /国家统计局/);
  assert.equal(calls[0].args.keyWord, '中国:居民消费价格指数(CPI):上年同月=100:当期值:月');

  // The same series name from another publisher is not a second match.
  list.rows.push({ ...list.rows[1], indicId: '3', infoSource: '虚构统计来源' });
  assert.equal((await provider.execute(request, context())).tables.length, 1);

  list.rows.push({ ...list.rows[1], indicId: '4' });
  const several = await kindOf(provider.execute(request, context()));
  assert.equal(several.kind, 'unsupported');
  assert.match(several.message, /有多个/);
});

test('each money supply series is searched under its own name and returned as its own table', async t => {
  const { provider, calls } = await setup(t, call => toolResult(call.tool === 'ItemDetailQuery' ? responses.ItemDetailQuery : {
    ...responses.MacroIndustryEDB,
    rows: [
      { ...responses.MacroIndustryEDB.rows[1], indicName: call.args.keyWord, infoSource: '中国人民银行' },
      { ...responses.MacroIndustryEDB.rows[1], indicName: call.args.keyWord.replace('期末值', '初值:期末值'), infoSource: '中国人民银行' },
      { ...responses.MacroIndustryEDB.rows[1], indicName: call.args.keyWord, infoSource: '国家统计局' },
    ],
  }));
  const result = await provider.execute({ tool: 'macro_econ', args: { indicator: 'cn_m' } }, context());
  assert.deepEqual(result.tables.map(table => table.title), ['M2（期末值）', 'M1（期末值）', 'M0（期末值）']);
  assert.equal(calls.filter(call => call.tool === 'MacroIndustryEDB').length, 3);
});

test('overseas quotes keep their own column names upstream and share the canonical keys here', async t => {
  const { provider } = await setup(t, call => (call.tool === 'ParamCandidateRecall'
    ? recalled(call, [candidate('900002', '08999.HK', '虚构控股'), candidate('900003', 'ZVZZT.O', '虚构公司')])
    : toolResult(responses[call.tool])));
  for (const [request, code] of [[HK, '08999'], [US, 'ZVZZT']]) {
    const result = await provider.execute(request, context());
    const keys = ['trade_date', 'open', 'high', 'low', 'close', 'pre_close', 'change', 'pct_chg', 'amplitude', 'turnover_rate', 'market_cap', 'code'];
    assert.deepEqual(keys.map(key => cell(result, key)), ['2030-01-02', 9.9, 10.4, 9.8, 10.2, 10, 0.2, 2, 6, 1.5, 500_000_000, code]);
  }
});

test('news needs a keyword, and its text is flattened', async t => {
  const { provider, calls } = await setup(t, () => toolResult(responses.NewsInfoList));
  const result = await provider.execute({ tool: 'finance_news', args: { query: '"虚构 科技"  出口' } }, context());
  assert.equal(calls[0].args.keyWord, '虚构 科技 出口');
  assert.equal(cell(result, 'summary'), '虚构摘要第一行 第二行');
  assert.equal(result.tables[0].total, 47);
  assert(!('detailApiUrl' in result.tables[0].rows[0]));
});

test('supports() accepts only combinations with a mapping', () => {
  const provider = createGildataProvider();
  const yes = (tool, args) => assert.equal(provider.supports({ tool, args }), true, JSON.stringify(args));
  const no = (tool, args) => assert.equal(provider.supports({ tool, args }), false, JSON.stringify(args));
  yes('stock_data', { code: '000001.sz', market_type: 'CN', timeframe: 'daily' });
  yes('stock_data', { code: '700', market_type: 'hk' });
  yes('stock_data', { code: 'BRK.B', market_type: 'us' });
  yes('stock_data', { code: '000001.SZ', market_type: 'cn', timeframe: 'weekly' });
  yes('stock_data', { code: '000001.SZ', market_type: 'cn', indicators: 'macd(12,26,9)' });
  no('stock_data', { code: 'BRK.B', market_type: 'us', adjust: 'qfq' });
  no('stock_data', { code: '900901.SH', market_type: 'cn' });
  no('stock_data', { code: '200002.SZ', market_type: 'cn' });
  no('stock_data', { code: 'BTCUSDT', market_type: 'crypto' });
  yes('index_data', { code: '000300.SH' });
  no('index_data', { code: '000300.SH', data_type: 'valuation' });
  no('index_data', { code: 'HSI.HK' });
  yes('company_performance', { ts_code: '600000.SH', data_type: 'balance_basic' });
  no('company_performance', { ts_code: '600000.SH', data_type: 'balance_all' });
  no('company_performance', { data_type: 'ipo' });
  yes('macro_econ', { indicator: 'ppi' });
  no('macro_econ', { indicator: 'libor' });
  no('stock_data_minutes', { code: '000001.SZ', market_type: 'cn' });
});

test('the provider stays inside its layer and holds no credential or upstream market data', () => {
  const folder = new URL('../../src/providers/gildata/', import.meta.url);
  const sources = readdirSync(folder).map(name => readFileSync(new URL(name, folder), 'utf8')).join('\n');
  const imports = [...sources.matchAll(/from '([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(imports.filter(path => !/^(node:|\.\/|\.\.\/types\.js|\.\.\/extension\.js|\.\.\/catalogSearch\.js|\.\.\/\.\.\/(utils|quotes|factors|tools\/stockDataDetail)\/)/.test(path)), []);
  assert(!/process\.env|console\./.test(sources));
});
