import assert from 'node:assert/strict';
import test from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { executeCatalogTool } from '../../build/providers/catalogTools.js';
import { createGildataProvider } from '../../build/providers/gildata/index.js';
import { listProviders } from '../../build/providers/registry.js';
import { catalogTools, context, startUpstream } from '../helpers/gildata.mjs';

const WEAK = /没有完全对应的接口，以下只有部分字词相符/;
const open = listProviders().filter(provider => provider.credentials.length === 0 && provider.catalog);

/** What a caller without any key gets. */
async function free(query) {
  const result = await runWithRequestContext({}, () => dispatchTool('data_api_search', { query }));
  const [table] = result.structuredContent?.tables ?? [];
  return { names: table?.rows.map(row => row.name ?? table.common.name) ?? [], notes: result.structuredContent?.notes.join('\n') ?? '', text: result.content[0].text };
}

test('every currency on offer is found by its everyday name', async () => {
  for (const query of ['澳元汇率', '加元汇率', '韩元汇率', '泰铢汇率', '瑞士法郎汇率', '新加坡元汇率', '卢比汇率', '墨西哥比索汇率', '欧元兑英镑']) {
    const { names, notes } = await free(query);
    assert.equal(names[0], 'frankfurter.rates', query);
    assert.doesNotMatch(notes, WEAK, query);
  }
});

test('when only a word or two match, the nearest interfaces are offered as such', async () => {
  for (const [query, first] of [['特斯拉营收', 'secedgar.financial_concept'], ['英伟达财报', 'secedgar.financial_concept'], ['特朗普胜选概率', 'polymarket.search']]) {
    const { names, notes } = await free(query);
    assert.equal(names[0], first, query);
    assert.match(notes, WEAK, query);
    assert.ok(names.length <= 3);
  }
  assert.match((await free('央行黄金储备的运输路线')).text, /没有匹配的接口|只有部分字词相符/);
});

test('weak suggestions do not supply a ready-to-call schema for an unrelated rate', async () => {
  for (const query of ['银行存款利率', 'USDT 存款利率']) {
    const result = await runWithRequestContext({}, () => dispatchTool('data_api_search', { query, detail: 'schema' }));
    assert.doesNotMatch(result.content[0].text, /inputSchema|bitpont\.aave_usdc/, query);
    if (!result.isError) assert.match(result.content[0].text, WEAK, query);
  }
});

test('an interface for one market is not offered for another one', async () => {
  for (const query of ['中国10年期国债收益率', '日本国债收益率', '德国国债收益率', 'LPR利率', 'Shibor利率', 'VIX恐慌指数', 'A股恐慌情绪']) {
    const { names, text } = await free(query);
    assert.deepEqual(names, [], query);
    assert.match(text, /没有匹配的接口/);
  }
  assert.equal((await free('美国和日本国债收益率对比')).names[0], 'ustreasury.yield_curve', 'its own market is named as well');
  assert.equal((await free('国债收益率曲线')).names[0], 'ustreasury.yield_curve', 'no market named, no other source');
  assert.equal((await free('比特币现在多少钱')).names[0], 'binance.ticker_24h');
});

test('explicit source selection never makes another market a callable answer', async () => {
  for (const [source, query] of [
    ['ustreasury', '中国10年期国债收益率'], ['binance', '港股价格'], ['secedgar', 'A股公司的现金流量表'],
  ]) {
    const result = await runWithRequestContext({}, () => dispatchTool('data_api_search', { source, query, detail: 'schema' }));
    assert.equal(result.isError, true);
    assert.doesNotMatch(result.content[0].text, /inputSchema/);
  }
});

test('next to a keyed catalog, a free interface needs its market named to go first', async t => {
  const { endpoint } = await startUpstream(t, () => ({ result: { tools: catalogTools } }));
  const sources = [createGildataProvider({ endpoint }), ...open];
  const search = async query => (await executeCatalogTool({ tool: 'data_api_search', args: { query } }, sources, () => context()))
    .result.tables[0].rows.map(row => [row.name, row.access]);

  for (const [query, right] of [
    ['人民币中间价', 'ForeignExchangeRate'], ['中国10年期国债收益率', 'YieldCurve'], ['LPR利率', 'LoanPrimeRate'], ['Shibor利率', 'InterbankRate'],
  ]) {
    const found = await search(query);
    assert.equal(found[0][0], right, query);
    assert.ok(found.every(([, access]) => access !== '免费'), query);
  }
  for (const [query, right, second] of [['国债收益率曲线', 'YieldCurve', 'ustreasury.yield_curve'], ['螺纹钢期货持仓', 'FuturesPosition', 'cftc.positions']]) {
    assert.deepEqual((await search(query)).slice(0, 2).map(([name]) => name), [right, second], query);
  }
  assert.equal((await search('美国国债收益率曲线'))[0][0], 'ustreasury.yield_curve');
  assert.equal((await search('美股财报'))[0][0], 'secedgar.financial_concept');
});
