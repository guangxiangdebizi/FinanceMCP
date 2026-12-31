import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { beforeEach } from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { executeCatalogTool } from '../../build/providers/catalogTools.js';
import { createGildataProvider } from '../../build/providers/gildata/index.js';
import { clearOpenCache, parseCsv } from '../../build/providers/openHttp.js';
import { listProviders } from '../../build/providers/registry.js';
import { catalogTools, context, searchCases as gildataCases, startUpstream } from '../helpers/gildata.mjs';

const load = name => JSON.parse(readFileSync(new URL(`../fixtures/open-sources/${name}.json`, import.meta.url), 'utf8'));
const responses = load('responses'); // recorded on 2026-12-23, shortened
const cases = load('search-cases');
const open = listProviders().filter(provider => provider.credentials.length === 0 && provider.catalog);
const realFetch = globalThis.fetch;

/** Answers from the recorded responses; `requests` collects what was asked. */
function stub(t, override) {
  const requests = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, init);
    requests.push({ url: decodeURIComponent(String(url).replace(/\+/g, ' ')), headers: init?.headers });
    if (override) return override(String(url));
    const { url: asked } = requests.at(-1);
    const key = Object.keys(responses).filter(prefix => asked.startsWith(prefix)).sort((a, b) => b.length - a.length)[0];
    assert.ok(key, `no recorded response for ${asked}`);
    if (responses[key] === null) return new Response('', { status: 404 }); // recorded as "not found"
    const body = key.includes('home.treasury.gov') ? responses[key].join('\n') : JSON.stringify(responses[key]);
    return new Response(body, { status: 200 });
  };
  t.after(() => { globalThis.fetch = realFetch; });
  return requests;
}

const invoke = (tool, args, credentials = {}) => runWithRequestContext(credentials, () => dispatchTool(tool, args));
const call = (name, args = {}) => invoke('data_api_call', { name, arguments: args, view: 'full' });
const rowsOf = async (name, args) => {
  const result = await call(name, args);
  assert.ok(!result.isError, result.content[0].text);
  const [table] = result.structuredContent.tables;
  return table.rows.map(row => ({ ...table.common, ...row }));
};

beforeEach(clearOpenCache);

test('every free source is reachable without a credential and names its interfaces after itself', () => {
  assert.ok(open.length >= 9);
  for (const provider of open) {
    for (const { entry } of provider.catalog.documents) assert.ok(entry.name.startsWith(`${provider.id}.`), entry.name);
  }
});

test('figures arrive with the right unit, scale and date', async t => {
  stub(t);
  const source = responses['https://gamma-api.polymarket.com/events?slug=fed-decision'][0].markets[0];
  const market = (await rowsOf('polymarket.event', { slug: 'fed-decision' })).find(row => row.slug === source.slug);
  const share = JSON.parse(source.outcomePrices)[0];
  assert.match(market.odds, new RegExp(`^Yes ${String(Number((share * 100).toFixed(6))).replace('.', '\\.')}% / No `));

  const history = await rowsOf('polymarket.price_history', { slug: 'x', limit: 3 });
  assert.deepEqual(history[0], { time: '2026-12-16 07:20', probability: 0.54 }); // 1797405600 s, price 0.0054
  assert.equal(history.length, 3);

  const [fear] = await rowsOf('alternativeme.fear_greed');
  assert.deepEqual(fear, { date: '2026-12-23', value: 10, label: '极度恐惧' });

  const [debt] = await rowsOf('ustreasury.national_debt', { limit: 2 });
  assert.deepEqual(debt, { date: '2026-12-21', total: 40866811799353.39, held: 33078249092256.75, intragov: 7788562707096.64 });
  assert.ok(Math.abs(debt.held + debt.intragov - debt.total) < 0.01);

  const [curve] = await rowsOf('ustreasury.yield_curve', { year: 2026 });
  assert.equal(curve.date, '2026-12-22');
  assert.deepEqual([curve['10 Yr'], curve['2 Yr'], curve.spread], [5.02, 4.85, 0.17]);

  const [rate] = await rowsOf('nyfed.reference_rates', { limit: 5 });
  assert.deepEqual([rate.date, rate.rate, rate.from, rate.to, rate.volume], ['2026-12-21', 4.14, 4, 4.25, 84]);

  const [gold] = await rowsOf('cftc.positions', { market: 'gold' });
  assert.equal(gold.net, 217323 - 48766);

  const growth = await rowsOf('worldbank.indicator', { countries: ['CHN', 'USA'], indicator: 'gdp_growth' });
  assert.deepEqual([growth[0].country, growth[0].year, growth[0].value], ['China', '2025', 4.95995]);

  const fx = await rowsOf('frankfurter.rates', { symbols: ['CNY', 'EUR'], start_date: '2026-12-15' });
  assert.deepEqual(fx[0], { date: '2026-12-22', CNY: 6.7065, EUR: 0.93545 });

  const [btc] = await rowsOf('binance.ticker_24h', { symbols: ['BTC-USDT', 'ETHUSDT'] });
  assert.deepEqual([btc.symbol, btc.last, btc.change], ['BTCUSDT', 47088.01, 4.935]);
});

test('SEC facts: tickers resolve exactly, restatements win, periods do not mix', async t => {
  stub(t);
  const annual = await rowsOf('secedgar.financial_concept', { company: 'aapl', concept: 'NetIncomeLoss' });
  assert.deepEqual([annual[0].end, annual[0].value], ['2026-09-26', 132175000000]);
  assert.equal(new Set(annual.map(row => row.end)).size, annual.length);
  const quarterly = await rowsOf('secedgar.financial_concept', { company: 'AAPL', concept: 'NetIncomeLoss', period: 'quarterly' });
  assert.ok(quarterly.length > 0 && quarterly.every(row => (Date.parse(row.end) - Date.parse(row.start)) / 86400000 < 105));

  const filings = await rowsOf('secedgar.filings', { company: 'AAPL', form: '10-k' });
  assert.ok(filings.length === 2 && filings.every(row => row.form === '10-K' && row.url.startsWith('https://www.sec.gov/Archives/edgar/data/320193/')));
  const unknown = await call('secedgar.filings', { company: 'PERMUTO' });
  assert.match(unknown.content[0].text, /没有代码为 PERMUTO 的公司/);
});

test('invalid arguments are refused before anything is sent', async t => {
  const requests = stub(t);
  for (const [name, args] of [
    ['cftc.positions', { market: "GOLD') OR 1=1 --" }],
    ['polymarket.event', { slug: '../../secret' }],
    ['secedgar.financial_concept', { company: 'AAPL', concept: '../x' }],
    ['worldbank.indicator', { countries: ['CN;x'], indicator: 'gdp' }],
    ['worldbank.indicator', { countries: ['CN'], indicator: 'happiness' }],
    ['frankfurter.rates', { symbols: ['CNY'], start_date: '2026/12/01' }],
    ['frankfurter.rates', { base: 'CNY', symbols: ['CNY'] }],
    ['binance.ticker_24h', { symbols: ['BTC-X'] }],
    ['binance.ticker_24h', { symbols: ['BTC-USDT"]&x=1'] }],
    ['binance.order_book', { symbol: '../ticker/price' }],
    ['binance.ticker_24h', { symbol: 'BTCUSDT' }],
    ['ustreasury.yield_curve', { limit: 0 }],
    ['nyfed.reference_rates', { rate: 'libor' }],
  ]) assert.equal((await call(name, args)).isError, true, `${name} ${JSON.stringify(args)}`);
  assert.deepEqual(requests, []);
});

test('upstream failures say what happened', async t => {
  let answer;
  stub(t, () => answer());
  for (const [response, message] of [
    [() => new Response('{}', { status: 451 }), /不向本机网络所在地区提供数据/],
    [() => new Response('{}', { status: 429 }), /频率限制/],
    [() => new Response('{}', { status: 410 }), /已下线/],
    [() => new Response('<html>', { status: 200 }), /不是 JSON/],
    [() => new Response('{"data":[]}', { status: 200 }), /没有符合条件的数据/],
    [() => new Response('x'.repeat(7 * 1024 * 1024), { status: 200 }), /返回内容过大/],
    [() => { throw new TypeError('fetch failed'); }, /连接失败/],
    [() => { throw new DOMException('late', 'TimeoutError'); }, /请求超时/],
  ]) {
    clearOpenCache();
    answer = response;
    const result = await call('alternativeme.fear_greed');
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, message);
  }
});

test('identical requests share one upstream call, failures are not remembered', async t => {
  const requests = stub(t);
  await Promise.all([call('alternativeme.fear_greed'), call('alternativeme.fear_greed')]);
  await call('alternativeme.fear_greed');
  assert.equal(requests.length, 1);

  clearOpenCache();
  let broken = true;
  stub(t, () => new Response(broken ? '' : JSON.stringify(responses['https://api.alternative.me/fng/']), { status: broken ? 503 : 200 }));
  assert.equal((await call('alternativeme.fear_greed')).isError, true);
  broken = false;
  assert.ok(!(await call('alternativeme.fear_greed')).isError);
});

test('shared public reads respect cache-control even when the endpoint sets a TTL', async t => {
  let policy;
  const requests = stub(t, () => Response.json(responses['https://api.alternative.me/fng/'], {
    headers: { 'Cache-Control': policy },
  }));
  for (policy of ['public, max-age=60', 'no-cache', 'private', 'max-age=30, No-Store']) {
    clearOpenCache();
    const start = requests.length;
    await rowsOf('alternativeme.fear_greed');
    await rowsOf('alternativeme.fear_greed');
    assert.equal(requests.length - start, policy.startsWith('public') ? 1 : 2, policy);
  }
});

test('CSV fields may contain commas, quotes and line breaks', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, ""y""",1\r\n,2\n'), [{ a: 'x, "y"', b: '1' }, { a: '', b: '2' }]);
  assert.deepEqual(parseCsv('a,b\n1,"two\nlines"'), [{ a: '1', b: 'two\nlines' }]);
});

test('questions find the right free interface', async () => {
  const misses = [];
  let first = 0;
  for (const { query, expected } of cases) {
    const { structuredContent } = await invoke('data_api_search', { query, limit: 3 });
    const names = structuredContent?.tables[0].rows.map(row => row.name) ?? [structuredContent?.tables[0].common?.name];
    if (names[0] === expected) first++;
    if (!names.includes(expected)) misses.push({ query, expected, names });
  }
  assert.ok(misses.length <= cases.length * 0.1, JSON.stringify(misses, null, 1));
  assert.ok(first >= cases.length * 0.8, `${first}/${cases.length} ranked first`);
});

test('free sources come first without hiding a keyed catalog', async t => {
  const { endpoint } = await startUpstream(t, () => ({ result: { tools: catalogTools } }));
  const sources = [createGildataProvider({ endpoint }), ...open];
  const search = async query => (await executeCatalogTool({ tool: 'data_api_search', args: { query } }, sources, () => context())).result.tables[0].rows;

  const free = await search('美联储1月降息的概率有多大');
  assert.deepEqual([free[0].name, free[0].source, free[0].access], ['polymarket.search', 'polymarket', '免费']);
  const misses = [];
  for (const { query, expected } of gildataCases) {
    if (!(await search(query)).slice(0, 8).some(row => row.name === expected)) misses.push(query);
  }
  assert.ok(misses.length <= gildataCases.length * 0.1, `keyed interfaces crowded out: ${misses.join('、')}`);

  // Names decide the source, so callers need no extra argument.
  const describe = name => executeCatalogTool({ tool: 'data_api_describe', args: { name } }, sources, () => context());
  assert.equal((await describe('StockDailyQuote')).provider.label, '恒生聚源');
  assert.equal((await describe('nyfed.reference_rates')).provider.label, '纽约联储');
  await assert.rejects(describe('nyfed.nope'), /没有接口 nyfed\.nope/);
});

test('one failing catalog does not take the others down', async t => {
  const { endpoint } = await startUpstream(t, () => ({ status: 503, raw: 'down' }));
  const sources = [createGildataProvider({ endpoint }), ...open];
  const { result } = await executeCatalogTool({ tool: 'data_api_search', args: { query: '美元兑人民币汇率' } }, sources, () => context());
  assert.equal(result.tables[0].rows[0].name, 'frankfurter.rates');
  assert.match(result.notes.join(), /恒生聚源 的目录这次没有返回结果/);
});

test('the search tool lists what can be searched, for this caller only', async t => {
  const { getAvailableToolList } = await import('../../build/dispatch.js');
  const description = async credentials => (await runWithRequestContext(credentials, async () => getAvailableToolList()))
    .find(tool => tool.name === 'data_api_search').description;
  assert.match(await description({}), /免费公开数据：.*预测市场/);
  assert.doesNotMatch(await description({ tushareToken: 'x' }), /已配置凭证/);
  assert.match(await description({ gildataToken: 'x' }), /已配置凭证：恒生聚源/);
});
