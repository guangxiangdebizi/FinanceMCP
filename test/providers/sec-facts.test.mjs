import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { findSplits, splitLabel } from '../../build/providers/secedgar/facts.js';
import { callOpen, freezeDate, stubFetch } from '../helpers/open-sources.mjs';

const TODAY = '2026-12-26T08:00:00Z';
/** Recorded from data.sec.gov on 2026-12-26, shortened to the periods used here. */
const facts = JSON.parse(readFileSync(new URL('../fixtures/open-sources/sec-facts.json', import.meta.url), 'utf8'));
const CIK = { AMZN: '1018724', KR: '56873', AAPL: '320193', NVDA: '1045810', WMT: '104169', NBIS: '1513845', TOYOTA: '1094517', TSM: '1046179' };

const conceptAnswer = url => {
  const path = /companyconcept\/(.+)\.json$/.exec(url)?.[1];
  assert.ok(path, `unexpected request ${url}`);
  return facts[path] ?? new Response('', { status: 404 });
};

const concept = async (t, company, name, args = {}) => {
  freezeDate(t, TODAY);
  const requests = stubFetch(t, conceptAnswer);
  const result = await callOpen('secedgar.financial_concept', { company: CIK[company], concept: name, ...args });
  return { ...result, requests };
};
const series = rows => rows.map(row => [row.end, row.value]);

test('annual figures are fiscal years, not the trailing twelve months of a quarterly report', async t => {
  const { rows, table } = await concept(t, 'AMZN', 'NetIncomeLoss');
  assert.deepEqual(series(rows), [['2025-12-31', 77670000000]]);
  assert.equal(table.columns.find(column => column.key === 'value').unit, 'USD');
});

test('a proxy statement does not replace the audited figure', async t => {
  // Kroger's 2026 proxy statement says 1,665 where three annual reports say 1,655.
  const { rows } = await concept(t, 'KR', 'NetIncomeLoss');
  assert.deepEqual([rows.at(-1).end, rows.at(-1).value, rows.at(-1).form], ['2022-01-29', 1655000000, '10-K']);
});

test('quarters of 12 and 16 weeks are all there, and the fourth one is worked out', async t => {
  const { rows, notes } = await concept(t, 'KR', 'NetIncomeLoss', { period: 'quarterly' });
  assert.deepEqual(rows.map(row => [row.start, row.end, row.value, row.method]), [
    ['2026-08-16', '2026-11-07', 662000000, '单独申报'],
    ['2026-05-24', '2026-08-15', 641000000, '单独申报'],
    ['2026-02-01', '2026-05-23', 903000000, '单独申报'],
    ['2025-11-09', '2026-01-31', 861000000, '累计相减'],
    ['2025-08-17', '2025-11-08', -1320000000, '单独申报'],
    ['2025-05-25', '2025-08-16', 609000000, '单独申报'],
    ['2025-02-02', '2025-05-24', 866000000, '单独申报'],
  ]);
  assert.match(notes.join('\n'), /“累计相减”的季度没有单独申报/);
  assert.doesNotMatch(notes.join('\n'), /没有单季数据/);
});

test('cash flows filed only as year-to-date sums still give every quarter', async t => {
  const { rows } = await concept(t, 'AAPL', 'NetCashProvidedByUsedInOperatingActivities', { period: 'quarterly' });
  assert.deepEqual(series(rows), [
    ['2026-09-26', 28101000000], ['2026-06-27', 34369000000], ['2026-03-28', 28702000000], ['2025-12-27', 53925000000],
  ]);
  assert.equal(rows.reduce((sum, row) => sum + row.value, 0), 145097000000);
});

test('per-share figures are never subtracted, and the missing quarter is named', async t => {
  const { rows, notes } = await concept(t, 'AAPL', 'EarningsPerShareDiluted', { period: 'quarterly' });
  assert.deepEqual(series(rows), [['2026-06-27', 2.02], ['2026-03-28', 2.01], ['2025-12-27', 2.84], ['2025-06-28', 1.57]]);
  assert.match(notes.join('\n'), /没有单季数据：2025-06-29 至 2025-09-27。每股和股数类数据不能用全年减前三季度推算/);
});

test('years before a split are marked with the ratio they miss', async t => {
  const { rows, notes } = await concept(t, 'NVDA', 'EarningsPerShareDiluted');
  assert.deepEqual(rows.map(row => [row.end, row.value, row.basis]), [
    ['2026-01-25', 4.9, '与最新申报一致'],
    ['2025-01-26', 2.94, '与最新申报一致'],
    ['2024-01-28', 1.19, '与最新申报一致'],
    ['2023-01-29', 0.17, '与最新申报一致'],
    ['2022-01-30', 3.85, '未计入 10:1 拆股'],
    ['2021-01-31', 1.73, '未计入 10:1 拆股'],
    ['2020-01-26', 1.13, '未计入 10:1 拆股'],
    ['2019-01-27', 6.63, '未计入 4:1 拆股、10:1 拆股'],
  ]);
  assert.match(notes.join('\n'), /数值没有换算，不能与其他行直接比较/);
  assert.doesNotMatch(notes.join('\n'), /已含重述/);
});

test('split ratios survive rounding, small figures and slips of scale', () => {
  const facts = rows => rows.map(([start, end, val, filed]) => ({ start, end, val, form: '10-Q', filed }));
  const splits = (rows, unit) => findSplits(facts(rows), unit).map(split => `${splitLabel(split)} ${split.since}`);

  // Tesla rounds to the million: 177 → 887 is 5.011, and still 5:1.
  assert.deepEqual(splits([
    ['2019-07-01', '2019-09-30', 184000000, '2019-10-29'], ['2019-07-01', '2019-09-30', 922000000, '2020-10-26'],
    ['2019-01-01', '2019-12-31', 177000000, '2020-02-13'], ['2019-01-01', '2019-12-31', 887000000, '2021-02-08'],
  ], 'shares'), ['5:1 拆股 2020-10-26']);

  // Chipotle, 50:1: with two decimals left, 11.32 → 0.23 looks like 49. The sharpest pair decides.
  assert.deepEqual(splits([
    ['2023-01-01', '2023-06-30', 22.81, '2023-07-28'], ['2023-01-01', '2023-06-30', 0.46, '2024-07-25'],
    ['2023-07-01', '2023-09-30', 11.32, '2023-10-27'], ['2023-07-01', '2023-09-30', 0.23, '2024-10-30'],
    ['2022-01-01', '2022-12-31', 32.04, '2024-02-08'], ['2022-01-01', '2022-12-31', 0.64, '2025-02-05'],
  ], 'USD/shares'), ['50:1 拆股 2024-07-25']);

  // Citigroup, one new share for ten old ones, seen in a loss as well.
  assert.deepEqual(splits([
    ['2009-01-01', '2009-12-31', -0.8, '2011-02-25'], ['2009-01-01', '2009-12-31', -7.99, '2012-02-24'],
    ['2010-01-01', '2010-06-30', 0.24, '2010-08-06'], ['2010-01-01', '2010-06-30', 2.39, '2011-08-05'],
  ], 'USD/shares'), ['1:10 并股 2011-08-05']);

  // Coca-Cola filed 4,330 where it meant 4,330,000,000. That is not a split, and neither is one corrected figure.
  assert.deepEqual(splits([
    ['2017-01-01', '2017-06-30', 4330000000, '2017-07-27'], ['2017-01-01', '2017-06-30', 4330, '2018-07-26'],
    ['2017-07-01', '2017-09-29', 4320000000, '2017-10-26'], ['2017-07-01', '2017-09-29', 4320, '2018-10-30'],
  ], 'shares'), []);
  assert.deepEqual(splits([['2023-01-01', '2023-03-31', 2.5, '2023-04-27'], ['2023-01-01', '2023-03-31', 1.25, '2024-04-25']], 'USD/shares'), []);
});

test('without evidence of a split the caution stays general', async t => {
  const { table, notes } = await concept(t, 'AAPL', 'EarningsPerShareDiluted');
  assert.ok(!table.columns.some(column => column.key === 'basis'));
  assert.match(notes.join('\n'), /期间若有拆股，较早的期间可能没有调整/);
});

test('the currency with the newest figures wins, and the other one is named', async t => {
  const dollars = await concept(t, 'NBIS', 'Assets');
  assert.deepEqual(series(dollars.rows)[0], ['2025-12-31', 12430600000]);
  assert.match(dollars.notes.join('\n'), /us-gaap:Assets（RUB，至 2023-12-31）/);

  const roubles = await callOpen('secedgar.financial_concept', { company: CIK.NBIS, concept: 'Assets', unit: 'rub' });
  assert.deepEqual(series(roubles.rows), [['2023-12-31', 786628000000]]);
  assert.match(roubles.notes.join('\n'), /最新一期只到 2023-12-31/);
  const none = await callOpen('secedgar.financial_concept', { company: CIK.NBIS, concept: 'Assets', unit: 'EUR' });
  assert.ok(none.isError);
  assert.match(none.text, /没有以 EUR 计的数据，可用：USD、RUB/);
});

test('"revenue" finds the tag a company really uses', async t => {
  const nvidia = await concept(t, 'NVDA', 'revenue', { limit: 1 });
  assert.deepEqual(series(nvidia.rows), [['2026-01-25', 215938000000]]);
  assert.match(nvidia.table.title, /营收（us-gaap:Revenues）/);
  assert.match(nvidia.notes.join('\n'), /RevenueFromContractWithCustomerExcludingAssessedTax（USD，至 2022-01-30）/);

  // Both tags are current here: total revenue goes before net sales.
  const walmart = await callOpen('secedgar.financial_concept', { company: CIK.WMT, concept: '营收', limit: 1 });
  assert.match(walmart.table.title, /us-gaap:Revenues/);

  const old = await callOpen('secedgar.financial_concept', { company: CIK.NVDA, concept: 'RevenueFromContractWithCustomerExcludingAssessedTax' });
  assert.match(old.notes.join('\n'), /最新一期只到 2022-01-30：可能是公司改用了别的科目，也可能是 SEC 的结构化数据还没有收录之后的报告/);
});

test('companies on IFRS answer under the usual names', async t => {
  const tsmc = await concept(t, 'TSM', 'revenue');
  assert.match(tsmc.table.title, /ifrs-full:Revenue/);
  assert.equal(tsmc.table.columns.find(column => column.key === 'value').unit, 'TWD');

  // Toyota moved to IFRS: the last us-gaap year is fiscal 2020.
  const toyota = await callOpen('secedgar.financial_concept', { company: CIK.TOYOTA, concept: 'NetIncomeLoss' });
  assert.equal(toyota.rows[0].end, '2025-03-31');
  assert.match(toyota.notes.join('\n'), /us-gaap:NetIncomeLoss（JPY，至 2020-03-31）/);

  const nothing = await callOpen('secedgar.financial_concept', { company: CIK.TSM, concept: 'Goodwill' });
  assert.ok(nothing.isError);
  assert.match(nothing.text, /没有申报科目 Goodwill（us-gaap 和 ifrs-full 都查过）/);
});

test('an outage is not mistaken for a tag the company does not use', async t => {
  stubFetch(t, url => (url.includes('ifrs-full') ? new Response('', { status: 403 }) : conceptAnswer(url)));
  const { isError, text } = await callOpen('secedgar.financial_concept', { company: CIK.AMZN, concept: 'NetIncomeLoss' });
  assert.ok(isError);
  assert.match(text, /SEC EDGAR 拒绝访问/);
});

test('full-text search: a failed search, impossible days and reversed ranges are not "no filings"', async t => {
  let answer = { errorType: 'ResponseError', errorMessage: 'search_phase_execution_exception' };
  const requests = stubFetch(t, () => answer);
  const search = args => callOpen('secedgar.full_text_search', { phrase: 'tariff', ...args });
  const failed = await search({ start_date: '2026-02-01', end_date: '2026-03-05' });
  assert.ok(failed.isError);
  assert.match(failed.text, /全文检索这次没有完成/);
  assert.doesNotMatch(failed.text, /search_phase/);

  requests.length = 0;
  assert.match((await search({ start_date: '2026-02-30', end_date: '2026-03-05' })).text, /日期 2026-02-30 不存在/);
  assert.match((await search({ start_date: '2026-03-05', end_date: '2026-03-01' })).text, /起始日 2026-03-05 晚于结束日 2026-03-01/);
  assert.deepEqual(requests, []);

  const hit = { _id: '0000320193-26-000001:doc.htm', _source: { ciks: ['0000320193'], adsh: '0000320193-26-000001', file_date: '2026-02-02', form: '10-K', file_type: '10-K', display_names: ['Apple Inc.'] } };
  answer = { hits: { total: { value: 10000, relation: 'gte' }, hits: [hit] } };
  assert.match((await search({ start_date: '2026-01-01', end_date: '2026-03-01' })).notes.join('\n'), /命中数超过 10000/);
});

test('the filing list states how far back it reaches', async t => {
  const recent = { accessionNumber: ['0000019617-26-000009', '0000019617-25-000001'], filingDate: ['2026-02-13', '2025-12-23'], reportDate: ['2025-12-31', ''], form: ['10-K', '424B2'], primaryDocument: ['a.htm', 'b.htm'], primaryDocDescription: ['10-K', ''], items: ['', ''] };
  stubFetch(t, () => ({ name: 'JPMORGAN CHASE & CO', filings: { recent } }));
  const yearly = await callOpen('secedgar.filings', { company: '19617', form: '10-K' });
  assert.equal(yearly.rows.length, 1);
  assert.match(yearly.notes.join('\n'), /只检索 2025-12-23 以来提交的 2 份文件，更早的不在内/);
  const none = await callOpen('secedgar.filings', { company: '19617', form: '20-F' });
  assert.ok(none.isError);
  assert.match(none.text, /在 2025-12-23 以来提交的 2 份文件中没有 20-F/);
});
