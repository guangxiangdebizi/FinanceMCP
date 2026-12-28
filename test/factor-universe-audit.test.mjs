import assert from 'node:assert/strict';
import test from 'node:test';
import { checkUniverse } from '../scripts/check-universe.mjs';

// See docs/universe-validation.md for provenance. Use the SEC schedule's order, not the daily record.
const dia = 'MMM AXP AMGN AAPL BA CAT CVX CSCO KO DOW GS HD HON INTC IBM JNJ JPM MCD MRK MSFT NKE PG CRM TRV UNH VZ V WBA WMT DIS'.split(' ');
const before = {
  published_on: '2023-12-31', effective_on: '2023-10-31', members: dia.map(code => ({ code })),
};
const after = {
  published_on: '2024-02-20', effective_on: '2024-02-26', members: dia.map(code => ({ code: code === 'WBA' ? 'AMZN' : code })),
};
const input = {
  market: 'us', universe_mode: 'rolling', trading_dates: ['2024-02-23', '2024-02-26'], membership: [before, after],
};
const reference = [
  { date: '2024-02-23', ref: 'https://www.dow-jones-djia.com/2024/02/25/dow-30-components-closing-prices-for-friday-february-23-2024/',
    sha256: '40fe92af32c3fe3b3a3d40b71c83c49b33551c779ac8ab10a4316162724c67a4' },
  { date: '2024-02-26', ref: 'https://www.dow-jones-djia.com/2024/02/26/dow-30-components-closing-prices-for-monday-february-26-2024/',
    sha256: 'cbae6fdbbc8ffb5ebec7ccd316afb41339f3e82f81cd8cb88e3a8059104e6e21' },
];

test('DJIA February 2024 change: daily symbol sets agree before and after the effective date', () => {
  const report = checkUniverse(input, reference);
  assert.equal(report.matches, 2);
  assert.equal(report.statusChecks, 0);
  assert.equal(report.statusUnchecked, 60);
  assert.deepEqual(report.rows.map(row => row.count), [30, 30]);
  const early = checkUniverse({ ...input, membership: [before, { ...after, effective_on: '2024-02-23' }] }, reference);
  assert.deepEqual(early.rows.map(row => row.comparison), ['difference', 'match']);
});

test('HKEX status dates: suspension, resumption and cancellation in an explicit single-name study', () => {
  const trading_dates = ['2023-09-28', '2023-09-29', '2023-10-03', '2025-08-25'];
  const code = '03333.HK';
  const single = {
    market: 'hk', universe_mode: 'rolling', trading_dates,
    membership: [{ published_on: '2023-09-27', effective_on: '2023-09-28', members: [{ code }] }],
    trading_status: [
      { code, state: 'suspended', effective_on: '2023-09-28', published_on: '2023-09-28', valid_through: '2023-09-29' },
      { code, state: 'active', effective_on: '2023-10-03', published_on: '2023-10-02' },
      { code, state: 'delisted', effective_on: '2025-08-25', published_on: '2025-08-20' },
    ],
  };
  const events = trading_dates.map((date, i) => ({
    date, codes: [code], ref: ['Issuer halt', 'Issuer halt', 'SEHK resumption', 'HKSCC circular'][i],
    status: [{ code, state: ['suspended', 'suspended', 'active', 'delisted'][i] }],
  }));
  const checked = checkUniverse(single, events);
  assert.equal(checked.statusChecks, 4);
  assert.equal(checked.statusMatches, 4);
  const incomplete = checkUniverse({ ...single, trading_status: single.trading_status.slice(1) }, events);
  assert.equal(incomplete.statusMatches, 2);
  assert.equal(incomplete.statusUnknown, 2);
  assert.equal(incomplete.statusUnchecked, 0);
  assert.equal(incomplete.rows[0].status[0].result, 'unknown');
});

test('offline comparison distinguishes missing days and reference records from actual differences', () => {
  const withoutChange = { ...input, membership: [{ ...before, valid_through: '2024-02-23' }] };
  assert.deepEqual(checkUniverse(withoutChange, reference).rows.map(row => row.comparison), ['match', 'unknown_membership']);
  assert.equal(checkUniverse(withoutChange, reference).membershipUnknown, 1);
  assert.equal(checkUniverse(input, reference.slice(1)).membershipUnchecked, 1);
  assert.deepEqual(checkUniverse(input, reference.slice(1)).rows.map(row => row.comparison), ['missing_reference', 'match']);
  const oneDay = { ...input, trading_dates: ['2024-02-23'], end_date: '2024-02-26' };
  assert.deepEqual(checkUniverse(oneDay, reference).rows.map(row => row.comparison), ['match', 'missing_session']);
  const changed = checkUniverse(input, [{ date: '2024-02-26', ref: 'counterexample', codes: dia }]);
  assert.deepEqual(changed.rows[1].missing, ['WBA']);
  assert.deepEqual(changed.rows[1].extra, ['AMZN']);
  assert.throws(() => checkUniverse(input, [reference[0], reference[0]]), /Duplicate/);
});
