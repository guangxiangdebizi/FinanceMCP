import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createOpenCatalog } from '../../build/providers/openCatalog.js';
import { listProviders } from '../../build/providers/registry.js';
import { invalidInput } from '../../build/utils/failure.js';
import { callOpen, freezeDate, stubFetch } from '../helpers/open-sources.mjs';

/** Recorded on 2026-12-26, shortened. */
const recorded = JSON.parse(readFileSync(new URL('../fixtures/open-sources/details.json', import.meta.url), 'utf8'));
const notFound = () => new Response('', { status: 404 });

test('a settled outcome is a result, not a 100% forecast, and comes after the open markets', async t => {
  stubFetch(t, () => [recorded.bitcoinEvent]);
  const { rows, notes } = await callOpen('polymarket.event', { slug: recorded.bitcoinEvent.slug });
  assert.deepEqual(rows.map(row => [row.odds, row.status]), [
    ['Yes 12.3% / No 87.7%', '进行中'], ['Yes 0.05% / No 99.95%', '进行中'], ['Yes 100% / No 0%', '已结算'],
  ]);
  assert.match(notes.join('\n'), /1 个市场已结算，它们的 100% 或 0% 是最终结果/);
});

test('placeholders without a price are counted instead of listed', async t => {
  stubFetch(t, () => [recorded.frenchEvent]);
  const { rows, notes } = await callOpen('polymarket.event', { slug: recorded.frenchEvent.slug });
  assert.deepEqual(rows.map(row => row.question), [
    'Will Marine Le Pen win the 2027 French presidential election?', 'Will Xavier Bertrand win the 2027 French presidential election?',
  ]);
  assert.match(notes.join('\n'), /另有 2 个市场还没有价格，没有列出/);
});

test('deadlines are New York days: 23:59 and 24:00 belong to the day the question names', async t => {
  stubFetch(t, () => recorded.deadlines);
  const { rows } = await callOpen('polymarket.top_markets');
  assert.deepEqual(rows.map(row => [row.question, row.endDate]), [
    ['Will Satoshi move any Bitcoin in 2026?', '2026-12-31'], // 04:59Z
    ['Will Bitcoin reach $95,000 by December 31, 2026?', '2026-12-31'], // 05:00Z
    ['Will John McEntee win the 2028 Republican presidential nomination?', '2028-11-07'], // a plain date
  ]);
});

test('a search says when it read only part of the matches', async t => {
  let pagination = { hasMore: true, totalResults: 833 };
  stubFetch(t, () => ({ events: [recorded.bitcoinEvent], pagination }));
  assert.match((await callOpen('polymarket.search', { keyword: 'bitcoin' })).notes.join('\n'), /最相关的 20 个事件，匹配的事件共有 833 个/);
  pagination = { hasMore: false, totalResults: 1 };
  assert.doesNotMatch((await callOpen('polymarket.search', { keyword: 'bitcoin 2026' })).notes.join('\n'), /匹配的事件/);
  stubFetch(t, () => ({ pagination: { hasMore: false, totalResults: 0 } })); // as sent when nothing matches
  assert.match((await callOpen('polymarket.search', { keyword: 'zzqqxxyy' })).text, /没有符合条件的数据/);
});

test('everyday names reach the benchmark contract, and the exchange is on display', async t => {
  const requests = stubFetch(t, url => (url.includes("cftc_contract_market_code = '067651'") ? recorded.crudeOil.slice(0, 1) : recorded.henryHub));
  for (const market of ['CRUDE OIL', 'wti', '原油', '原油期货', 'Crude Oil Futures', '067651']) {
    const { rows, text } = await callOpen('cftc.positions', { market }, 'auto');
    assert.equal(rows[0].net, 30039, market);
    assert.match(text, /WTI-PHYSICAL - NEW YORK MERCANTILE EXCHANGE/);
  }
  assert.equal(new Set(requests).size, 1);
  for (const [market, code] of [['NATURAL GAS', '023651'], ['US DOLLAR INDEX', '098662'], ['美元指数', '098662'], ['GOLD', '088691'], ['标普500', '13874A'], ['E-MINI S&P 500', '13874A'], ['JAPANESE YEN', '097741'], ['Bitcoin', '133741']]) {
    await callOpen('cftc.positions', { market });
    assert.match(requests.at(-1), new RegExp(`cftc_contract_market_code = '${code}'`), market);
  }
});

test('other contract names match anywhere, and several hits are disclosed', async t => {
  let answer = recorded.henryHub;
  const requests = stubFetch(t, () => answer);
  const { rows, notes } = await callOpen('cftc.positions', { market: 'henry hub' });
  assert.match(requests[0], /contains\(upper\(contract_market_name\), 'HENRY HUB'\)/);
  assert.deepEqual(rows.map(row => row.code), ['03565B', '023A55']);
  assert.match(notes.join('\n'), /这里出现了 2 个.*只看其中一个请填合约代码/);
  assert.match(notes.join('\n'), /每周两个统计日/);

  answer = [];
  assert.match((await callOpen('cftc.positions', { market: 'UNOBTAINIUM' })).text, /没有名称或代码为 UNOBTAINIUM 的合约，常用品种：黄金/);
  const before = requests.length;
  assert.match((await callOpen('cftc.positions', { market: '螺纹钢' })).text, /没有这个常用品种，可用：黄金/);
  assert.equal(requests.length, before);
});

test('a halted pair is named instead of quoted at its last trade', async t => {
  // Binance leaves pairs that are not trading out of the answer.
  let answer = recorded.ticker;
  const requests = stubFetch(t, () => answer);
  const { rows, notes } = await callOpen('binance.ticker_24h', { symbols: ['XMRUSDT', 'BTCUSDT'] });
  assert.match(requests[0], /symbolStatus=TRADING/);
  assert.deepEqual(rows.map(row => row.symbol), ['BTCUSDT']);
  assert.match(notes.join('\n'), /XMRUSDT 已在 Binance 停止交易，没有列出/);

  answer = [];
  const halted = await callOpen('binance.ticker_24h', { symbols: ['XMRUSDT'] });
  assert.ok(halted.isError);
  assert.match(halted.text, /XMRUSDT 已在 Binance 停止交易/);
  answer = { lastUpdateId: 1, bids: [], asks: [] };
  assert.match((await callOpen('binance.order_book', { symbol: 'XMRUSDT' })).text, /没有挂单，这个交易对可能已在 Binance 停止交易/);
});

test('one World Bank page holds every country, and a second one would be disclosed', async t => {
  const item = { indicator: { value: 'GDP (current US$)' }, country: { value: 'China' }, countryiso3code: 'CHN', date: '2025', value: 19498039104201.3 };
  let header = { pages: 1, per_page: 20000, total: 2926 };
  const requests = stubFetch(t, () => [header, [item]]);
  const world = { countries: ['ALL'], indicator: 'gdp', start_year: 2015, end_year: 2025 };
  assert.doesNotMatch((await callOpen('worldbank.indicator', world)).notes.join('\n'), /不完整/);
  assert.match(requests[0], /per_page=20000/);
  header = { pages: 3, per_page: 1000, total: 2926 };
  assert.match((await callOpen('worldbank.indicator', { ...world, start_year: 2014 })).notes.join('\n'), /结果不完整：世界银行共有 2926 条，这里只取了前 1000 条/);
});

const yields = (...dates) => ['Date,"2 Yr","10 Yr"', ...dates.map(date => `${date},4.85,5.02`)].join('\n');

test('the yield curve carries over the turn of the year', async t => {
  freezeDate(t, '2027-01-01T06:00:00Z');
  const files = { 2026: yields('12/31/2026', '12/30/2026', '12/29/2026') };
  stubFetch(t, url => { const text = files[/csv\/(\d+)\//.exec(url)[1]]; return text ? new Response(text) : notFound(); });
  const newYear = await callOpen('ustreasury.yield_curve', { limit: 2 });
  assert.deepEqual(newYear.rows.map(row => row.date), ['2026-12-31', '2026-12-30']);
  assert.match(newYear.notes.join('\n'), /2027 年还没有数据，以下是 2026 年的/);

  files[2027] = yields('01/05/2027', '01/04/2027');
  t.mock.timers.setTime(Date.parse('2027-01-06T06:00:00Z'));
  const firstWeek = await callOpen('ustreasury.yield_curve', { limit: 4 });
  assert.deepEqual(firstWeek.rows.map(row => row.date), ['2027-01-05', '2027-01-04', '2026-12-31', '2026-12-30']);
  assert.doesNotMatch(firstWeek.notes.join('\n'), /还没有数据/);
  assert.equal((await callOpen('ustreasury.yield_curve', { year: 2027 })).rows.length, 2);
  assert.ok((await callOpen('ustreasury.yield_curve', { year: 2028 })).isError);
});

test('an outage of the Treasury site does not fall back to last year in silence', async t => {
  freezeDate(t, '2026-07-01T06:00:00Z');
  stubFetch(t, url => new Response(url.includes('/2026/') ? '<html>maintenance</html>' : yields('12/31/2025')));
  const { isError, text } = await callOpen('ustreasury.yield_curve');
  assert.ok(isError);
  assert.match(text, /返回的不是收益率表/);
});

test('impossible days and reversed ranges are refused before anything is sent', async t => {
  freezeDate(t, '2026-12-26T08:00:00Z');
  const requests = stubFetch(t, notFound);
  for (const [args, message] of [
    [{ start_date: '2026-02-30' }, /日期 2026-02-30 不存在/],
    [{ start_date: '2026-13-01' }, /日期 2026-13-01 不存在/],
    [{ start_date: '2026-12-10', end_date: '2026-12-01' }, /起始日 2026-12-10 晚于结束日 2026-12-01/],
    [{ start_date: '2027-03-01' }, /起始日 2027-03-01 晚于结束日 2026-12-26（按 UTC 的今天）/],
  ]) {
    const { isError, text } = await callOpen('frankfurter.rates', args);
    assert.ok(isError);
    assert.match(text, message);
  }
  assert.deepEqual(requests, []);
});

test('"not now" is asked once more, a refusal or a timeout is not', async t => {
  const good = { data: [{ timestamp: '1797984000', value: '10', value_classification: 'Extreme Fear' }] };
  const busy = (status, headers) => () => new Response('', { status, headers });
  const timeout = () => { throw new DOMException('late', 'TimeoutError'); };
  for (const [first, attempts, message] of [
    [busy(502), 2], [busy(503), 2], [busy(429, { 'Retry-After': '0' }), 2],
    [busy(429, { 'Retry-After': '3600' }), 1, /达到免费接口的频率限制，请 3600 秒后再试/],
    [busy(418, { 'Retry-After': '120' }), 1, /暂时封禁了本机网络，请 120 秒后再试/],
    [busy(400), 1, /拒绝了请求参数/], [busy(422), 1, /拒绝了请求参数/], [timeout, 1, /请求超时/],
  ]) {
    const requests = stubFetch(t, (_url, attempt) => (attempt === 1 ? first() : good));
    const { isError, text, rows } = await callOpen('alternativeme.fear_greed');
    assert.equal(requests.length, attempts, text);
    if (message) assert.match(text, message);
    else assert.deepEqual([isError, rows[0].value], [false, 10]);
  }
  for (const status of [500, 503]) {
    const requests = stubFetch(t, busy(status, { 'Retry-After': '0' }));
    assert.match((await callOpen('alternativeme.fear_greed')).text, new RegExp(`服务暂时不可用（HTTP ${status}），请稍后再试`));
    assert.equal(requests.length, 2);
  }
});

test('a body of an unknown shape is reported as such, by every interface', async t => {
  const samples = {
    company: 'AAPL', concept: 'Assets', phrase: 'tariff', slug: 'x', keyword: 'x', market: 'GOLD', symbols: ['BTCUSDT'], symbol: 'BTCUSDT', countries: ['CN'], indicator: 'gdp',
  };
  const asked = new Set();
  for (const body of [{ message: 'Service under maintenance' }, null, []]) {
    for (const { catalog, credentials } of listProviders()) {
      if (credentials.length > 0 || !catalog) continue;
      for (const { entry } of catalog.documents) {
        const requests = stubFetch(t, () => body);
        const { inputSchema } = await catalog.describe(entry.name, {});
        const args = Object.fromEntries(inputSchema.required.map(name => [name, samples[name]]));
        if (entry.name === 'frankfurter.rates') args.symbols = ['CNY'];
        const { isError, text } = await callOpen(entry.name, args);
        if (requests.length === 0) continue; // answered without an upstream
        asked.add(entry.name);
        assert.ok(isError, `${entry.name} accepted ${JSON.stringify(body)}`);
        assert.doesNotMatch(text, /undefined|Cannot read|is not/, entry.name);
        // A notice in place of the data is not "nothing found" and not a wrong code.
        if (!Array.isArray(body)) assert.match(text, /请稍后再试/, `${entry.name}: ${text}`);
      }
    }
  }
  assert.ok(asked.size >= 18, `only ${asked.size} interfaces were checked`);
});

test('an endpoint may refuse arguments with either kind of error', async () => {
  const endpoint = (name, run) => ({ name, title: name, summary: '', category: 'x', aliases: '', properties: {}, run });
  const catalog = createOpenCatalog('demo', '演示源', [
    endpoint('own', async () => { throw invalidInput('start_date 要早于 end_date'); }),
    endpoint('sync', () => { throw new TypeError('bad shape'); }),
  ]);
  const errorOf = name => catalog.call(name, {}, {}).then(() => assert.fail('expected an error'), error => error);
  const refused = await errorOf('demo.own');
  assert.deepEqual([refused.kind, refused.message], ['invalid_input', 'start_date 要早于 end_date']);
  const broken = await errorOf('demo.sync');
  assert.deepEqual([broken.kind, broken.message, broken.cause.message], ['invalid_response', '演示源 返回的内容无法识别，请稍后再试', 'bad shape']);
});
