import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { callOpen } from '../helpers/open-sources.mjs';
import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool, getAvailableToolList } from '../../build/dispatch.js';
import { methods } from '../../build/financial/methods.js';

// NVIDIA FY2025 10-K, income statement and operating section of the cash
// flow statement. The comparison column is the prior year as shown in THIS filing.
const ref = 'https://www.sec.gov/Archives/edgar/data/1045810/000104581025000023/nvda-20250126.htm';
const fields = [
  ['net_income', '净利润', 72880, 29760], ['stock_compensation', '基于股票的补偿费', 4737, 3549],
  ['depreciation_amortization', '折旧及摊销', 1864, 1508], ['deferred_tax', '递延所得税', -4477, -2489],
  ['investment_gains_losses', '投资损益', -1030, -238], ['other_reconciling', '经营业务调整其他项目', -502, -278],
  ['receivables', '应收账款及票据', -13063, -6172], ['inventories', '存货', -4781, -98],
  ['prepaids_other_assets', '预付款项及其他应收款', -395, -1522], ['payables', '应付账款及票据', 3357, 1531],
  ['accrued_liabilities', '预提费用及其他负债', 4278, 2025], ['other_liabilities', '经营业务其他项目', 1221, 514],
  ['operating_cash_flow', '经营活动产生的现金流量净额', 64089, 28090],
];
const common = {
  issuer: 'CIK1045810', source: 'annual', version: 'FY2025-10K', filed: '2025-02-26', standard: 'US-GAAP',
  currency: 'USD', unit: '百万元', state: 'reported', scope: 'consolidated', attribution: 'group',
};
const annual = prior => fields.map(([concept, field, current, before]) => ({
  ...common, concept, period: 'annual', start: prior ? '2023-01-30' : '2024-01-29',
  end: prior ? '2024-01-28' : '2025-01-26', raw: String(prior ? before : current),
  ref: ref + '#' + (concept === 'net_income' ? 'income:' : 'cashflow:') + field,
}));
const records = annual(false), previous = annual(true);
const options = { as_of: '2025-02-26', sector: 'nonfinancial', method_version: 'v1' };
const invoke = async (name, args, view) => {
  const r = await callOpen('fundamentals.' + name, { ...options, ...args }, view);
  assert.equal(r.isError, false, r.text);
  return r.rows[0];
};
const run = (args = {}, view) => invoke('cash_flow_bridge', { records, ...args }, view);

test('bridge matches the filing and repository fixture by line and by year, with references', async () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/tushare/public-statements.json', import.meta.url)));
  const row = await run({ previous });
  assert.equal(row.status, 'computed');
  assert.deepEqual(row, await run({ previous }, 'compact'));
  const { current, prior, delta } = row.result;
  assert.equal(row.method.version, 'v1');
  assert.equal(current.explained, '-8791000000');
  assert.equal(current.residual, '0');
  assert.equal(prior.residual, '0');
  assert.equal(delta.cash, '35999000000');
  assert.equal(delta.income, '43120000000');
  assert.equal(delta.explained, '-7121000000');
  assert.equal(delta.check, '0');
  assert.equal(delta.paired.find(item => item.concept === 'receivables').change, '-6891000000');
  for (const [concept, field] of fields) {
    const line = row.evidence.find(e => e.fact.concept === concept && e.fact.end === '2025-01-26');
    const statement = concept === 'net_income' ? 'income' : 'cashflow';
    assert.equal(line.normalized, String(fixture['NVDA ' + statement + ' 20250126'][field]));
    assert.equal(line.fact.ref, ref + '#' + statement + ':' + field);
  }
});

test('removed receivables are not imputed, totals are cross-checks and asymmetric detail is not zero', async () => {
  const rest = records.filter(r => r.concept !== 'receivables');
  const { current, delta } = (await run({ records: rest, previous })).result;
  assert.equal(current.residual, '-13063000000');
  assert.equal(current.explained, '4272000000');
  assert.deepEqual(delta.unmatched, ['receivables']);
  assert.equal(delta.residual, '-6891000000');
  assert.equal(delta.check, '0');
  const total = { ...records[0], concept: 'total_adjustments', raw: '-8791', ref: 'synthetic subtotal' };
  const complete = (await run({ records: [...records, total] })).result.current;
  assert.equal(complete.residual, '0');
  assert.equal(complete.total_difference, '0');
  assert.equal((await run({ records: [...records, { ...total, raw: '-8790' }] })).result.current.status, 'conflicting_total');
  assert.equal((await run({ records: [...records, records[1]] })).status, 'not_computable');
});

test('a single edition and period must be visible; zero, loss and missing have different meanings', async () => {
  const withIncome = edit => [{ ...records[0], ...edit }, ...records.slice(1)];
  for (const edit of [{ attribution: 'owners' }, { version: 'later' }, { currency: 'CNY' },
    { period: 'ytd' }, { period: 'quarter' }, { scope: 'standalone' }, { filed: '2025-03-01' }]) {
    assert.equal((await run({ records: withIncome(edit) })).status, 'not_computable');
  }
  const revised = records.map(r => ({ ...r, version: 'amended', filed: '2025-03-01' }));
  assert.equal((await run({ records: revised })).status, 'not_computable');
  assert.equal((await run({ records: revised, as_of: '2025-03-01' })).status, 'computed');
  assert.equal((await run({ previous: records })).status, 'not_computable');
  assert.equal((await run({ records: records.slice(1) })).status, 'not_computable');
  assert.equal((await run({ sector: 'financial' })).status, 'not_applicable');
  const loss = (await run({ records: withIncome({ raw: '-1' }) })).result.current;
  assert.equal(loss.profitability, 'loss');
  assert.equal(loss.conversion.value, '-64089.000000');
  assert.equal((await run({ records: withIncome({ raw: '0' }) })).result.current.conversion.value, null);
});

test('current ratio uses aligned instant facts, exact scales and a declared quotient rule', async () => {
  const ratio = (amount, extra = {}) => invoke('current_ratio', {
    records: [
      { ...common, end: '2025-01-26', period: 'instant', ref: 'fixture:a', concept: 'current_assets', raw: '12' },
      { ...common, end: '2025-01-26', period: 'instant', ref: 'fixture:b', concept: 'current_liabilities', raw: amount, unit: '万元' },
    ], ...extra,
  });
  assert.equal((await ratio('800')).result.ratio.value, '1.500000');
  assert.equal((await ratio('700')).result.ratio.value, '1.714286');
  assert.equal((await ratio('0')).result.ratio.reason, 'zero_denominator');
  assert.equal((await ratio('1', { records: [] })).status, 'not_computable');
  assert.equal((await ratio('1', { sector: 'unknown' })).status, 'not_applicable');
});

test('independent issuer: Apple FY2024 10-K, operating cash flows, USD millions', async () => {
  const url = 'https://www.sec.gov/Archives/edgar/data/320193/000032019324000123/aapl-20240928.htm';
  const lines = [
    ['net_income', 'net income', 93736], ['depreciation_amortization', 'D&A', 11445],
    ['stock_compensation', 'share-based compensation', 11688], ['other_reconciling', 'other', -2266],
    ['receivables', 'accounts receivable', -3788], ['other_adjustment', 'vendor non-trade receivables', -1356],
    ['inventories', 'inventories', -1046], ['prepaids_other_assets', 'other current and non-current assets', -11731],
    ['payables', 'accounts payable', 6020], ['other_liabilities', 'other current and non-current liabilities', 15552],
    ['operating_cash_flow', 'cash generated by operating activities', 118254],
  ];
  const inputs = lines.map(([concept, caption, amount]) => ({
    ...common, issuer: 'CIK320193', version: 'FY2024-10K', filed: '2024-11-01', concept,
    period: 'annual', start: '2023-10-01', end: '2024-09-28', raw: String(amount), ref: url + '#operating:' + caption,
  }));
  const { result: { current }, evidence } = await run({ records: inputs, as_of: '2024-11-01' });
  assert.equal(current.status, 'ties_out');
  assert.equal(current.explained, '24518000000');
  assert.equal(current.residual, '0');
  assert.equal(current.contributions.length, 9);
  assert.deepEqual(evidence.map(r => r.fact.ref), inputs.map(r => r.ref));
});

test('registered methods are discoverable and independently disabled across search, describe and call', async () => {
  assert.equal(new Set(methods.map(m => m.id)).size, methods.length);
  const request = (disabled, tool, args) => runWithRequestContext({ disabled }, () => dispatchTool(tool, args));
  for (const method of methods) {
    const name = 'fundamentals.' + method.id;
    const query = { query: method.title };
    for (const args of [query, { ...query, source: 'fundamentals' }]) {
      const search = disabled => request(disabled, 'data_api_search', args);
      assert.ok((await search('')).content[0].text.includes(name));
      assert.ok(!(await search(name)).content[0].text.includes(name));
    }
    const before = await request('', 'data_api_describe', { name });
    assert.ok(before.content[0].text.includes(method.example));
    assert.ok((await request(name, 'data_api_describe', { name })).isError);
    assert.ok((await request(name, 'data_api_call', { name, arguments: { ...options, records } })).isError);
    assert.ok(!(await request(name, 'data_api_describe', { name: 'fundamentals.snapshot' })).isError);
    assert.ok(!JSON.stringify(getAvailableToolList()).includes(method.example));
  }
});
