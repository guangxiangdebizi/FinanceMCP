import assert from 'node:assert/strict';
import test from 'node:test';
import { runWithRequestContext } from '../../build/config.js';
import { getAvailableToolList, dispatchTool, toolList } from '../../build/dispatch.js';
import { listProviders } from '../../build/providers/registry.js';
import { hasCredentials } from '../../build/providers/credentials.js';
import { CatalogSearchIndex } from '../../build/providers/catalogSearch.js';
import { startServer } from '../helpers/http-server.mjs';

const g = { gildataToken: 'offline' };
const t = { tushareToken: 'offline' };
const q = { qverisApiKey: 'offline' };
const list = credentials => runWithRequestContext(credentials, async () => getAvailableToolList());
const schema = (tools, name) => tools.find(tool => tool.name === name).inputSchema;
const props = (tools, name) => schema(tools, name).properties;
const call = (credentials, name, args) => runWithRequestContext(credentials, () => dispatchTool(name, args));

test('lean common tools keep the same surface and do not leak restricted choices across requests', async () => {
  const before = await list({ ...g, toolProfile: 'full' });
  const after = await list(g);
  assert.deepEqual(before.map(t => t.name), after.map(t => t.name));
  assert.ok(JSON.stringify(after).length < JSON.stringify(before).length);
  const company = props(after, 'company_performance');
  assert.deepEqual(company.data_type.enum, ['company_basic','balance_basic','cashflow_basic','income_basic']);
  assert.ok(schema(after, 'company_performance').required.includes('ts_code'));
  assert.doesNotMatch(JSON.stringify(company), /ipo|income_all|forecast/);
  assert.deepEqual(props(after, 'index_data').data_type.enum, ['daily','weekly','monthly']);
  assert.equal(props(after, 'macro_econ').indicator.enum.length, 6);
  const stock = props(after, 'stock_data');
  assert.deepEqual(stock.market_type.enum, ['cn','us','hk','crypto']);
  assert.deepEqual(stock.timeframe.enum, ['daily','weekly','monthly']);
  assert.match(stock.indicators.description, /macd/);
  const restricted = props(await list({ ...g, disabled: 'binance' }), 'stock_data');
  assert.deepEqual(restricted.market_type.enum, ['cn','us','hk']);
  assert.match(restricted.indicators.description, /macd/);
  assert.doesNotMatch(JSON.stringify(restricted), /crypto|BTCUSDT/);
  const mixed = await list({ ...t, ...g });
  assert.equal(props(mixed, 'company_performance').data_type.enum.length, 25);
  assert.ok(!schema(mixed, 'company_performance').required.includes('ts_code'));
  assert.deepEqual(props(mixed, 'stock_data').timeframe.enum, ['daily','weekly','monthly']);
  assert.deepEqual(await list(g), after);
  assert.deepEqual(await list({ ...g, toolProfile: 'full' }), before);
});

test('each advertised enum has a route and each routable enum stays visible across credential scopes', async () => {
  const codes = { cn:'600570.SH', us:'AAPL', hk:'00700.HK', crypto:'BTCUSDT', fx:'USDCNH.FXCM',
    repo:'204001.SH', futures:'CU2501.SHF', fund:'159919.SZ', convertible_bond:'113008.SH', options:'10001313.SH' };
  // Without a profile this has to hold for every caller, not only next to the source that prefers short schemas.
  for (const config of [{}, q, t, {...q,...t}, g, {...g,disabled:'binance'}, {...g,...q}, {...g,...t}, {...q,toolProfile:'lean'}, {toolProfile:'lean'}]) {
    await runWithRequestContext(config, async () => {
      const current = getAvailableToolList();
      for (const tool of ['stock_data','company_performance','macro_econ','index_data']) {
        if (!current.some(t => t.name === tool)) continue;
        const providers = listProviders().filter(p => p.tools.includes(tool) && hasCredentials(p) && p.id !== config.disabled);
        for (const [field, def] of Object.entries(props(toolList,tool))) {
          if (!def.enum || field === 'view') continue;
          const feasible = def.enum.filter(value => Object.entries(codes).some(([market_type,code]) => {
            const args = { ts_code:'600570.SH', code:tool==='index_data'?'000300.SH':code, market_type, [field]:value };
            if (field==='market_type') args.code = codes[value];
            return providers.some(p => p.supports({tool,args}));
          }));
          if (field === 'adjust' && !props(current,tool)[field]) assert.deepEqual(feasible, ['none']);
          else assert.deepEqual(props(current,tool)[field].enum,feasible,tool+'.'+field);
        }
      }
    });
  }
});

test('without a key only what the public sources serve is offered, and the text says nothing else', async () => {
  const stock = (await list({})).find(tool => tool.name === 'stock_data');
  assert.deepEqual(stock.inputSchema.properties.market_type.enum, ['crypto']);
  assert.doesNotMatch(JSON.stringify(stock), /AAPL|600570|港股/);
  assert.deepEqual(props(await list({ toolProfile: 'full' }), 'stock_data').market_type.enum, ['crypto']);
  assert.deepEqual(props(await list({}), 'stock_data_minutes').market_type.enum, ['crypto']);
});

test('every tool is marked read-only', async () => {
  for (const config of [{}, g, { ...t, ...q }]) {
    for (const tool of await list(config)) assert.deepEqual(tool.annotations, { readOnlyHint: true }, tool.name);
  }
});

test('impossible combinations fail before network I/O with a correction hint', async t => {
  let requests=0;
  t.mock.method(globalThis,'fetch',async () => { requests++; throw new Error('unexpected'); });
  for (const [market_type,code] of [['us','AAPL'],['crypto','BTCUSDT']]) {
    for (const adjust of ['qfq','hfq']) {
      const result=await call(g,'stock_data',{market_type,code,adjust});
      assert.equal(result.isError,true);
      assert.match(result.content[0].text,/adjust/);
    }
  }
  const indicators=await call(g,'stock_data',{market_type:'cn',code:'600570.SH',indicators:'ma(0)'});
  assert.match(indicators.content[0].text,/ma/i);
  const missing=await call(g,'company_performance',{data_type:'income_basic'});
  assert.match(missing.content[0].text,/ts_code/);
  const unknown=await call(g,'company_performance',{ts_code:'600570.SH',data_type:'ipo'});
  assert.match(unknown.content[0].text,/company_basic/);
  assert.equal(requests,0);
});

test('market exclusions spare ambiguous, multi-market and cross-border questions', () => {
  const docs = ['美股公司公告', '港股公司公告', 'A股公司公告', '港股通公司公告', '公司公告'];
  const index = new CatalogSearchIndex(docs.map(title=>({entry:{name:title,title,summary:title}})));
  const find = query => index.search(query,{limit:docs.length}).map(e=>e.name);
  assert.ok(!find('港股公告').includes(docs[0]));
  assert.ok(!find('A股公司公告').includes(docs[1]));
  assert.ok(find('A股公告').includes(docs[3]));
  assert.ok(find('港股公告').includes(docs[4]));
  assert.equal(find('美股和港股公告').length,docs.length);
});

test('HTTP lean profile and schema discovery avoid an extra describe without modifying tools/list', async t => {
  const server=await startServer();
  t.after(()=>server.stop());
  const headers={'X-Finance-Tool-Profile':'lean'};
  const before=await server.listText({headers});
  const tools=JSON.parse(before).result.tools;
  assert.deepEqual(props(tools,'stock_data').market_type.enum,['crypto']);
  const query='美股公司公告列表';
  const result=(await server.call('data_api_search',{query,detail:'schema',limit:3},{headers})).result;
  const text=result.content[0].text;
  const first=JSON.parse(text.slice(text.indexOf('{')));
  assert.equal(first.name,'secedgar.filings');
  assert.equal(first.source,'secedgar');
  assert.ok(first.alternatives.every(entry=>!entry.inputSchema));
  const described=await server.call('data_api_describe',{name:first.name},{headers});
  assert.ok(described.result.content[0].text.includes(JSON.stringify(first.inputSchema)));
  assert.equal(await server.listText({headers}),before);
  const rejected=await server.call('data_api_search',{query,source:'secedgar',detail:'schema'},
    {headers:{...headers,'X-Finance-Disabled':'secedgar'}});
  assert.equal(rejected.result.isError,true);
});
