import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { quoteSummary } from '../scripts/eval-quotes.mjs';

// Synthetic captures only. The two mocked source IDs do not attest to real access.
const ids = ['tushare', 'gildata'];
const meta = 'finance-mcp/dailyQuote';
function window(code, event) {
  const sessions = ['20250402', '20250403'];
  const start_date = sessions[0], end_date = '20250406'; // cutoff after final traded day
  const captures = ['none', 'qfq'].flatMap(adjust => ids.map((source, i) => {
    const basis = {
      adjust, baseDate: adjust === 'qfq' ? sessions.at(-1) : null, frequency: 'daily',
      currency: 'CNY', amountUnit: 'CNY', volumeUnit: '股',
    };
    const series = sessions.map((date, j) => {
      const scale = event && !j && adjust === 'none' ? 2 : 1;
      return { date, open: 10 * scale, high: 12 * scale, low: 9 * scale, close: 11 * scale, volume: 1000, amount: 10400 * (event && !j ? 2 : 1) };
    });
    return {
      priority: [source, ids[1 - i]], adjust, result: {
        structuredContent: { source, basis: { ...basis }, status: 'data', route: [{ source, status: 'data' }] },
        _meta: { [meta]: { code, start: start_date, end: end_date, basis, series, live: false, truncated: false } },
        content: [{ text: 'restricted-upstream-data' }],
      },
    };
  }));
  return { code, start_date, end_date, sessions, ex_dates: event ? sessions.slice(1) : [],
    actions_ref: 'private-actions', calendar_ref: 'private-calendar', captures };
}
function plan() {
  return {
    evidence: 'synthetic', origins_attested: true,
    sources: ids.map((source, i) => ({
      source, origin: 'private-source-' + i, origin_ref: 'private-license', authorized: true,
      precision_ref: 'private-precision', step: { price: '0.01', amount: '0.01', volume: '0' },
    })),
    windows: ['000001.SZ', '000002.SZ', '000003.SZ', '000004.SZ'].map((code, i) => window(code, i < 2)),
  };
}

test('compares both priorities on every planned day without certifying independence or exporting data', t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('offline comparison must not fetch'));
  const p = plan();
  const report = quoteSummary(p);
  assert.equal(report.checks_passed, true);
  assert.equal(report.independence_verified, false);
  assert.equal(report.evidence, 'synthetic');
  assert.deepEqual(Object.keys(report.groups).sort(), ['ex_date_none', 'ex_date_qfq', 'no_action_none', 'no_action_qfq']);
  for (const g of Object.values(report.groups)) {
    assert.equal(g.expected_captures, 4);
    assert.equal(g.received_captures, 4);
    assert.equal(g.scheduled_days, 4);
    assert.equal(g.complete_days, 4);
    for (const v of Object.values(g.fields)) assert.deepEqual(v, { expected: 4, exact: 4, overlap: 0, different: 0, missing: 0 });
  }
  p.sources.reverse();
  for (const w of p.windows) w.captures.reverse();
  assert.deepEqual(quoteSummary(p), report);
  assert.doesNotMatch(JSON.stringify(report), /private-|restricted-|000001|202504|10400/);
});

test('rejects weak provenance, undeclared precision and repeated or missing controls before comparison', () => {
  for (const edit of [
    p => { p.sources[0].origin = ' PRIVATE-SOURCE-1 '; }, p => { p.origins_attested = false; },
    p => { p.sources[1].authorized = false; }, p => { delete p.sources[0].precision_ref; },
    p => { p.sources[1].step.price = '-0.01'; }, p => { delete p.sources[0].step.volume; },
    p => { p.sources[1].source = 'tushare'; }, p => { p.windows.pop(); },
    p => { p.windows.push(p.windows[0]); }, p => { p.windows[0].ex_dates = ['20250402']; },
    p => { p.windows[0].sessions.reverse(); }, p => { p.windows[0].calendar_ref = ''; },
    p => { p.windows[0].end_date = '20250229'; }, p => { p.evidence = 'authorized_dispatch'; },
  ]) {
    const p = plan();
    edit(p);
    assert.throws(() => quoteSummary(p), /Invalid quote validation plan/);
  }
});

test('bad identity, cutoff, anchor, units, finality, order or route never remove days from the denominator', () => {
  for (const edit of [
    q => { q.code = '000009.SZ'; }, q => { q.start = '20250401'; }, q => { delete q.end; },
    q => { q.live = true; }, q => { delete q.live; }, q => { q.truncated = true; },
    q => { q.basis.baseDate = '20250406'; }, q => { q.basis.adjust = 'none'; },
    q => { q.basis.volumeUnit = '手'; }, q => { q.basis.amountUnit = 'USD'; },
    q => { q.series.reverse(); }, q => { q.series.push(q.series[1]); },
    q => { q.series[0].high = 1; }, (_, r) => { r.structuredContent.basis.currency = 'USD'; },
    (_, r) => { r.structuredContent.source = 'gildata'; }, (_, r) => { r.isError = true; },
    (_, r) => { r.structuredContent.route.unshift({ source: 'other', status: 'failed' }); },
    (_, r, c) => { c.priority.reverse(); },
  ]) {
    const p = plan();
    const c = p.windows[0].captures[2];
    edit(c.result._meta[meta], c.result, c);
    const report = quoteSummary(p);
    assert.equal(report.checks_passed, false);
    const g = report.groups.ex_date_qfq;
    assert.equal(g.fields.close.expected, 4);
    assert.equal(g.fields.close.missing, 2);
    assert.equal(g.complete_days, 2);
  }
});

test('precision overlap is separate from exact equality; absent quotes and null fields never pass', () => {
  const p = plan();
  const [a, b] = p.windows[0].captures;
  a.result._meta[meta].series[0].open += 0.01;
  b.result._meta[meta].series[0].high += 0.02;
  b.result._meta[meta].series[0].volume = null;
  b.result._meta[meta].series[0].amount += 1;
  p.windows[1].captures[1].result._meta[meta].series.shift();
  p.windows[2].captures.pop();
  const report = quoteSummary(p);
  assert.equal(report.checks_passed, false);
  const f = report.groups.ex_date_none.fields;
  assert.equal(f.open.overlap, 1);
  assert.equal(f.high.different, 1);
  assert.equal(f.amount.different, 1);
  assert.equal(f.volume.missing, 2);
  assert.equal(f.close.missing, 1);
  assert.equal(report.groups.no_action_qfq.received_captures, 3);
  assert.equal(report.groups.no_action_qfq.fields.close.missing, 2);
});

test('two identically mislabeled raw series cannot pass the ex-date check', () => {
  const p = plan();
  const { captures } = p.windows[0];
  for (const i of [0, 1]) captures[i + 2].result._meta[meta].series = captures[i].result._meta[meta].series;
  const report = quoteSummary(p);
  assert.equal(report.failures.action_not_confirmed, 2);
  assert.equal(report.checks_passed, false);
});

test('agreement across sources cannot hide inconsistent adjusted OHLC multipliers within one day', () => {
  for (const [field, value] of [['high', 24], ['low', 4], ['open', 11], ['close', 10]]) {
    const p = plan();
    for (const capture of p.windows[0].captures.slice(2)) capture.result._meta[meta].series[0][field] = value;
    const report = quoteSummary(p);
    assert.equal(report.groups.ex_date_qfq.fields[field].different, 0);
    assert.equal(report.checks_passed, false, field);
    assert.equal(report.failures.inconsistent_adjustment_factor, 2);
  }
});

test('a stretch requires one feasible multiplier, not just overlap between adjacent days', () => {
  const p = plan();
  const w = p.windows[0];
  const prepend = (date, delta) => {
    w.sessions.unshift(date);
    w.start_date = date;
    for (const capture of w.captures) {
      const quote = capture.result._meta[meta];
      quote.start = date;
      const row = { ...quote.series.at(-2), date };
      if (capture.adjust === 'qfq') for (const f of ['open', 'high', 'low', 'close']) row[f] += delta;
      quote.series.unshift(row);
    }
  };
  prepend('20250401', 0.01);
  assert.equal(quoteSummary(p).checks_passed, true);
  prepend('20250331', 0.02);
  const report = quoteSummary(p);
  assert.equal(report.checks_passed, false);
  assert.equal(report.failures.inconsistent_adjustment_factor, 2);
});

test('the final stretch must admit exactly one as its multiplier, not just intersect the last day', () => {
  const p = plan();
  const w = p.windows[0];
  w.sessions.splice(1, 0, '20250402');
  w.sessions[0] = w.start_date = '20250401';
  w.ex_dates = ['20250402'];
  for (const capture of w.captures) {
    const quote = capture.result._meta[meta];
    quote.start = quote.series[0].date = w.start_date;
    const row = { ...quote.series[1], date: '20250402' };
    if (capture.adjust === 'qfq') for (const f of ['open', 'high', 'low', 'close']) row[f] += 0.011;
    quote.series.splice(1, 0, row);
  }
  const report = quoteSummary(p);
  assert.equal(report.checks_passed, false);
  assert.equal(report.failures.inconsistent_adjustment_factor, 2);
});

test('CLI accepts offline input by default; no provider dispatch on missing opt-in or invalid evidence', () => {
  const run = (p, ...args) => spawnSync(process.execPath, ['scripts/eval-quotes.mjs', ...args], {
    encoding: 'utf8', windowsHide: true, input: JSON.stringify(p),
  });
  const p = plan();
  const success = run(p);
  assert.equal(success.status, 0, success.stderr);
  assert.deepEqual(JSON.parse(success.stdout), quoteSummary(p));
  assert.notEqual(run(p, '--collect-authorized').status, 0);
  p.windows[0].captures.pop();
  const incomplete = run(p);
  assert.equal(incomplete.status, 1);
  assert.equal(JSON.parse(incomplete.stdout).checks_passed, false);
  p.sources[1].origin = p.sources[0].origin;
  const failed = run(p);
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, '');
  assert.doesNotMatch(failed.stderr, /private-|restricted-/);
});
