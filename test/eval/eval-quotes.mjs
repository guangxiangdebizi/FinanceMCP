/** Maintainer-only comparison. Neither captures nor upstream errors belong in the report. */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isIsoDay } from '../../build/financial/time.js';
import { TOOL_MAPPINGS } from '../../build/providers/gildata/mappings.js';

const prices = ['open', 'high', 'low', 'close'];
const fields = [...prices, 'volume', 'amount'];
const modes = ['none', 'qfq'];
const providers = ['tushare', 'gildata'];
const instrument = TOOL_MAPPINGS.find(mapping => mapping.api === 'StockDailyQuote').input.pattern;
const present = value => typeof value === 'string' && value.trim().length > 0;
const day = value => typeof value === 'string' && /^\d{8}$/.test(value)
  && isIsoDay(value.replace(/(....)(..)(..)/, '$1-$2-$3'));
const valid = value => Number.isFinite(value) && value > 0;
const requirePlan = ok => { if (!ok) throw new Error('Invalid quote validation plan'); };
const kind = w => w.ex_dates.length ? 'ex_date' : 'no_action';

function validate(plan, collect = false) {
  requirePlan((collect ? plan.evidence === 'authorized_dispatch' : ['synthetic', 'authorized_export'].includes(plan.evidence))
    && plan.origins_attested === true && Array.isArray(plan.sources) && plan.sources.length === 2);
  const origins = new Set();
  for (const s of plan.sources) {
    requirePlan(present(s.origin) && present(s.origin_ref) && present(s.precision_ref) && s.authorized === true);
    const origin = s.origin.normalize('NFKC').trim().toLowerCase();
    requirePlan(!['unknown', 'n/a', 'unverified'].includes(origin));
    origins.add(origin);
    for (const unit of ['price', 'volume', 'amount']) {
      const step = s.step?.[unit];
      requirePlan(typeof step === 'string' && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(step) && Number.isFinite(Number(step)));
    }
  }
  requirePlan(origins.size === 2 && providers.every(id => plan.sources.some(s => s.source === id)));
  requirePlan(Array.isArray(plan.windows) && plan.windows.length);
  const earlier = [];
  for (const w of plan.windows) {
    const { sessions, ex_dates, code, start_date, end_date } = w;
    requirePlan(typeof code === 'string' && instrument.test(code) && day(start_date) && day(end_date)
      && present(w.calendar_ref) && present(w.actions_ref) && Array.isArray(sessions) && sessions.length >= 2
      && sessions.every((d, i) => day(d) && start_date <= d && d <= end_date && (!i || sessions[i - 1] < d))
      && Array.isArray(ex_dates) && new Set(ex_dates).size === ex_dates.length
      && ex_dates.every(d => sessions.indexOf(d) > 0)
      && earlier.every(p => p.code !== code || p.end_date < start_date || end_date < p.start_date)
      && (collect ? w.captures === undefined : Array.isArray(w.captures)));
    earlier.push(w);
  }
  // #59 calls for multiple windows of each kind, not multiple views of one event.
  for (const k of ['ex_date', 'no_action']) requirePlan(earlier.filter(w => kind(w) === k).length >= 2);
}

// Compare nearest-rounding intervals exactly on the supplied decimal grids.
// Normalized JSON numbers may serialize in scientific notation.
function integers(...values) {
  const parts = values.map(value => {
    const [mantissa, exponent = 0] = String(value).split('e');
    const [whole, frac = ''] = mantissa.split('.');
    return { n: BigInt(whole + frac), scale: frac.length - Number(exponent) };
  });
  const scale = Math.max(...parts.map(p => p.scale));
  return parts.map(p => p.n * 10n ** BigInt(scale - p.scale));
}

function compare(a, b, left, right) {
  if (!valid(a) || !valid(b)) return 'missing';
  if (a === b) return 'exact';
  const [x, y, l, r] = integers(a, b, left, right);
  return 2n * (x > y ? x - y : y - x) <= l + r ? 'overlap' : 'different';
}

// Positive ratios as exact fractions; a zero denominator represents +infinity.
const less = ([a, b], [c, d]) => a * d < c * b;

function constrainFactor(range, raw, adjusted, step) {
  const [x, y, s] = integers(raw, adjusted, step);
  const lo = n => 2n * n > s ? 2n * n - s : 0n;
  const hi = n => 2n * n + s;
  const lower = [lo(y), hi(x)], upper = [hi(y), lo(x)];
  if (less(range.lower, lower)) range.lower = lower;
  if (less(upper, range.upper)) range.upper = upper;
}

function series(w, capture, adjust, source, fail) {
  const result = capture?.result;
  const data = result?.structuredContent;
  const quote = result?._meta?.['finance-mcp/dailyQuote'];
  if (!capture || result?.isError || data?.status !== 'data' || !quote || !Array.isArray(quote.series)) return fail('missing_response');
  if (data.source !== source || !Array.isArray(data.route) || data.route.length !== 1 ||
      data.route[0]?.source !== source || data.route[0]?.status !== 'data') return fail('wrong_source_or_fallback');
  if (quote.truncated !== false || quote.live !== false) return fail('not_final');
  if (quote.code !== w.code || quote.start !== w.start_date || quote.end !== w.end_date) return fail('wrong_instrument_or_range');
  const basis = {
    adjust, baseDate: adjust === 'none' ? null : w.sessions.at(-1), frequency: 'daily',
    currency: 'CNY', volumeUnit: '股', amountUnit: 'CNY',
  };
  if (Object.entries(basis).some(([key, value]) => quote.basis?.[key] !== value || data.basis?.[key] !== value)) {
    return fail('wrong_basis');
  }
  const expected = new Set(w.sessions);
  const rows = new Map();
  let previous = '';
  for (const row of quote.series) {
    if (!expected.has(row?.date) || previous >= row.date) return fail('invalid_session');
    if (prices.every(p => valid(row[p])) &&
        (row.low > Math.min(row.open, row.close) || row.high < Math.max(row.open, row.close))) return fail('invalid_ohlc');
    previous = row.date;
    rows.set(row.date, row);
  }
  if (rows.size !== expected.size) fail('missing_session');
  return rows;
}

function checkAdjustment(w, raw, adjusted, step, fail) {
  // Work back from the actual qfq anchor. An ex-date belongs to the newer
  // stretch; every earlier day until the preceding ex-date shares a factor.
  const stretches = [{ lower: [1n, 1n], upper: [1n, 1n] }];
  const changes = new Set(w.ex_dates);
  for (const date of w.sessions.toReversed()) {
    const a = raw?.get(date), b = adjusted?.get(date);
    if (!a || !b) return; // Missing cells already fail against the planned denominator.
    if (['volume', 'amount'].some(f => compare(a[f], b[f], step[f], step[f]) === 'different')) {
      fail('inconsistent_raw_adjusted');
    }
    for (const f of prices) {
      if (!valid(a[f]) || !valid(b[f])) return;
      constrainFactor(stretches.at(-1), a[f], b[f], step.price);
    }
    if (changes.has(date)) stretches.push({ lower: [0n, 1n], upper: [1n, 0n] });
  }
  if (stretches.some(range => less(range.upper, range.lower))) return fail('inconsistent_adjustment_factor');
  for (let i = 1; i < stretches.length; i++) {
    const a = stretches[i - 1], b = stretches[i];
    if (!less(a.upper, b.lower) && !less(b.upper, a.lower)) fail('action_not_confirmed');
  }
}

function group() {
  return {
    windows: 0, expected_captures: 0, received_captures: 0, scheduled_days: 0, complete_days: 0,
    fields: Object.fromEntries(fields.map(f => [f, { expected: 0, exact: 0, overlap: 0, different: 0, missing: 0 }])),
  };
}

function summarize(plan) {
  const failures = {};
  const fail = reason => { failures[reason] = (failures[reason] ?? 0) + 1; };
  const groups = {};
  const sources = plan.sources;
  for (const w of plan.windows) {
    const raw = new Map();
    const used = new Set();
    for (const adjust of modes) {
      const stats = groups[kind(w) + '_' + adjust] ??= group();
      stats.windows++;
      stats.expected_captures += 2;
      const sides = sources.map(({ source, step }, i) => {
        const matches = w.captures.filter(c => c?.adjust === adjust && Array.isArray(c.priority)
          && c.priority.length === 2 && c.priority[0] === source && c.priority[1] === sources[1 - i].source);
        for (const match of matches) used.add(match);
        stats.received_captures += matches.length;
        if (matches.length > 1) return fail('duplicate_capture');
        const rows = series(w, matches[0], adjust, source, fail);
        if (adjust === 'none') raw.set(source, rows);
        else checkAdjustment(w, raw.get(source), rows, step, fail);
        return rows;
      });
      for (const date of w.sessions) {
        stats.scheduled_days++;
        let complete = true;
        for (const f of fields) {
          const unit = prices.includes(f) ? 'price' : f;
          const outcome = compare(sides[0]?.get(date)?.[f], sides[1]?.get(date)?.[f],
            sources[0].step[unit], sources[1].step[unit]);
          stats.fields[f].expected++;
          stats.fields[f][outcome]++;
          if (outcome === 'missing') complete = false;
          if (outcome === 'missing' || outcome === 'different') fail(outcome);
        }
        if (complete) stats.complete_days++;
      }
    }
    if (used.size !== w.captures.length) fail('unexpected_capture');
  }
  return {
    evidence: plan.evidence, independence_verified: false, distinct_origins_attested: true,
    checks_passed: !Object.keys(failures).length, failures, groups,
  };
}

export function quoteSummary(input) {
  validate(input);
  return summarize(input);
}

// Invoked only by the explicit CLI mode below. Do all preflight checks before
// importing a runtime that loads environment defaults or making any calls.
async function collect(plan) {
  validate(plan, true);
  const { FINANCE_QUOTE_TUSHARE_TOKEN: tushareToken, FINANCE_QUOTE_GILDATA_TOKEN: gildataToken } = process.env;
  requirePlan(present(tushareToken) && present(gildataToken));
  const saved = globalThis.console;
  try {
    // Some adapters log request arguments or provider errors.
    globalThis.console = { ...saved, log() {}, info() {}, warn() {}, error() {}, debug() {} };
    const { runWithRequestContext, isDisabled } = await import('../../build/config.js');
    const { dispatchTool } = await import('../../build/dispatch.js');
    requirePlan(![...providers, 'stock_data'].some(isDisabled));
    for (const w of plan.windows) w.captures = [];
    for (const w of plan.windows) {
      const { code, start_date, end_date } = w;
      for (const adjust of modes) {
        for (const priority of [providers, providers.toReversed()]) {
          const result = await runWithRequestContext({ tushareToken, gildataToken, sourcePriority: priority },
            () => dispatchTool('stock_data', { code, market_type: 'cn', timeframe: 'daily', start_date, end_date, adjust }))
            .catch(() => undefined);
          w.captures.push({ adjust, priority, result });
          if (result?.structuredContent?.source !== priority[0] || result?.isError) return summarize(plan);
        }
      }
    }
    return summarize(plan);
  } finally {
    globalThis.console = saved;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    const live = args.length === 3 && args[0] === '--collect-authorized' && args[1] === '--allow-provider-cost';
    requirePlan(live || args.length === 0 || args.length === 1 && !args[0].startsWith('--'));
    const input = JSON.parse(readFileSync(args.at(-1) ?? 0, 'utf8'));
    const summary = live ? await collect(input) : quoteSummary(input);
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.checks_passed) process.exitCode = 1;
  } catch {
    console.error('Quote validation unavailable; check plan, evidence, authorization and source configuration.');
    process.exitCode = 1;
  }
}
