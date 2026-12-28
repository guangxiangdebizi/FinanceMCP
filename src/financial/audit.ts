import { statementDecimal } from '../utils/units.js';
import { compareFacts, difference, normalizeFact, sum } from './facts.js';
import { ADDITIVE_FLOWS, editionAt, periodMismatch, previousPeriod, type Cutoff, type Feed, type Line, type Period } from './statementEditions.js';
import { isIsoDay, visibleOn } from './time.js';

interface Audit extends Period, Cutoff {
  concepts: string[];
  balance_sheet?: boolean;
  calendar_quarter?: boolean;
  left: Feed;
  right: Feed;
}

const equation = ['assets', 'liabilities', 'equity'];
const magnitude = (value: string) => value.replace(/^-/, '');

// A declared round-to-nearest step is expressed in the original unit. Do
// not infer precision from trailing zeros introduced by the source adapter.
function normalizeLine(line: Line) {
  const { rounding_step: step, filing_kind, ...fact } = line;
  const row = normalizeFact(fact);
  let radius = '0';
  if (step !== undefined) {
    if (!/^(10*|0\.0*1)$/.test(step) || row.normalized === undefined) throw new RangeError('rounding_step 仅用于已报告数值，需为十的整数次幂');
    const quantum = statementDecimal(step, fact.unit, row.dimensions.base);
    const [whole, decimal = ''] = magnitude(row.normalized).split('.');
    const places = quantum.split('.')[1]?.length ?? 0;
    if (decimal.length > places || (!places && whole !== '0' && !whole.endsWith('0'.repeat(quantum.length - 1)))) {
      throw new RangeError('原值与声明的 rounding_step 不一致');
    }
    radius = places ? '0.' + '0'.repeat(places) + '5' : quantum === '1' ? '0.5' : '5' + '0'.repeat(quantum.length - 2);
  }
  return { ...row, rounding_step: step, filing_kind, radius };
}
type Row = ReturnType<typeof normalizeLine>;

function consistency(delta: string, rows: Row[]) {
  const tolerance = sum(rows.map(r => r.radius));
  const overlap = !difference(tolerance, magnitude(delta)).startsWith('-');
  return { delta, tolerance, status: delta === '0' ? 'equal' : overlap ? 'rounding_overlap' : 'different' };
}

function balance(lines: Map<string, Row[]>) {
  const rows = equation.map(key => lines.get(key) ?? []);
  const missing = equation.filter((_, i) => rows[i].length !== 1 || rows[i][0].normalized === undefined);
  if (missing.length) return { status: 'insufficient', missing_or_duplicate: missing };
  const [assets, liabilities, equity] = rows.map(group => group[0]);
  const inputs = [assets, liabilities, equity];
  const key = ({ fact: f }: Row) => JSON.stringify([f.standard, f.scope, f.currency, f.version, f.filed, f.origin]);
  if (inputs.some(row => row.dimensions.base !== '元' || row.fact.security !== undefined ||
    row.fact.attribution === 'owners' || !row.fact.version || !row.fact.filed || key(row) !== key(assets))) {
    return { status: 'incomparable', reason: '需同一来源口径、版本和币种的完整资产、负债及权益，不能使用归母权益' };
  }
  const delta = difference(assets.normalized!, sum([liabilities.normalized!, equity.normalized!]));
  return { ...consistency(delta, inputs), currency: assets.fact.currency, base: '元', records: inputs.map(row => row.recordId) };
}

function inspect(feed: Feed, request: Audit, expected: Set<string>, target: Period = request) {
  const { records, edition } = editionAt(feed, target, request);
  const lines = new Map<string, Row[]>();
  const excluded: { concept: string; ref: string; reason: string }[] = [];
  for (const record of records) {
    const row = normalizeLine(record);
    const { concept, ref } = record;
    const mismatch = periodMismatch(record, target);
    if (mismatch.length || !expected.has(concept)) {
      excluded.push({ concept, ref, reason: mismatch.join(', ') || 'not_requested' });
      continue;
    }
    const values = lines.get(concept) ?? [];
    values.push(row);
    lines.set(concept, values);
  }
  const duplicates = [...lines].filter(([, rows]) => rows.length > 1).map(([id]) => id);
  const absent = [...expected].filter(id => !lines.has(id));
  const missing = [...lines].filter(([, rows]) => rows.length === 1 && rows[0].normalized === undefined).map(([id]) => id);
  const received = request.as_of === undefined ? feed.records.length
    : feed.records.filter(record => visibleOn(record.filed, request.as_of!)).length;
  const summary = {
    source: feed.source, received, empty: received === 0, selected: records.length, partial_page: !!feed.partial_page,
    latest_only: !!feed.latest_only, edition, expected: expected.size,
    reported: lines.size - duplicates.length - missing.length, fields: [...lines.keys()], absent, missing, duplicates, excluded,
    ...(request.balance_sheet && { balance: balance(lines) }),
  };
  return { lines, summary };
}

function compare(left: Row[], right: Row[]) {
  if (left.length > 1 || right.length > 1) return { status: 'duplicate', reason: '同一科目存在多行，未选择或累加' };
  if (!left.length || !right.length) return { status: 'insufficient', reason: '缺列或记录已被排除' };
  if (left[0].filing_kind !== right[0].filing_kind) return { status: 'incomparable', reason: '披露类型不同' };
  const result = compareFacts(left[0], right[0]);
  if (result.delta === undefined) return result;
  const a = left[0].fact, b = right[0].fact;
  return {
    ...result, ...consistency(result.delta, [left[0], right[0]]),
    distinct_origins_declared: !!a.origin && !!b.origin && a.origin !== b.origin && a.source !== b.source,
  };
}

function quarterValue(concept: string, rows: Row[], prior?: Row[]) {
  if (!ADDITIVE_FLOWS.includes(concept)) return { status: 'incomparable', reason: 'non_additive_or_unknown' };
  if (rows.length !== 1 || rows[0].normalized === undefined) return { status: 'insufficient', reason: 'current_missing_or_duplicate' };
  const current = rows[0];
  const { fact } = current;
  if (current.dimensions.base !== '元' || fact.security !== undefined) return { status: 'incomparable', reason: 'not_amount' };
  const basis = { currency: fact.currency, base: current.dimensions.base, end: fact.end, current: current.recordId };
  if (!prior) return { ...basis, status: 'reported', value: current.normalized, radius: current.radius, start: fact.start, available_on: fact.filed };
  if (prior.length !== 1 || prior[0].normalized === undefined) return { status: 'insufficient', reason: 'prior_missing_or_duplicate', prior };
  const before = prior[0];
  if ((before.filing_kind === 'comparative') !== (current.filing_kind === 'comparative')) {
    return { status: 'incomparable', reason: 'comparative_basis_changed', prior };
  }
  const fields = ['scope', 'standard', 'attribution', 'currency', 'origin', 'security'] as const;
  if (before.dimensions.base !== current.dimensions.base || fields.some(key => before.fact[key] !== fact[key])) {
    return { status: 'incomparable', reason: 'basis_changed', prior };
  }
  if (before.fact.filed! > fact.filed!) return { status: 'incomparable', reason: 'prior_revised_after_current', prior };
  const next = new Date(before.fact.end);
  next.setUTCDate(next.getUTCDate() + 1);
  const start = next.toISOString().slice(0, 10);
  return { ...basis, status: 'derived', prior, start, available_on: fact.filed,
    value: difference(current.normalized!, before.normalized!), radius: sum([current.radius, before.radius]) };
}

export function audit(request: Audit) {
  const { issuer, start, end, period, concepts, balance_sheet } = request;
  if (!isIsoDay(end) || (period === 'instant' ? start !== undefined : !isIsoDay(start) || start > end)) {
    throw new RangeError('核对时点数只填 end；期间数须填写有效 start 与 end');
  }
  if (balance_sheet && period !== 'instant') throw new RangeError('资产负债勾稽仅用于 instant');
  const expected = new Set(concepts);
  if (concepts.some(c => !c.trim()) || expected.size !== concepts.length) throw new RangeError('预期科目不能为空或重复');
  if (balance_sheet) equation.forEach(c => expected.add(c));
  const left = inspect(request.left, request, expected), right = inspect(request.right, request, expected);
  const previous = request.calendar_quarter ? previousPeriod(request) : undefined;
  const priorLeft = previous && inspect(request.left, request, expected, previous);
  const priorRight = previous && inspect(request.right, request, expected, previous);
  const rows = [...expected].map(concept => {
    const a = left.lines.get(concept) ?? [], b = right.lines.get(concept) ?? [];
    const quarter = request.calendar_quarter ? {
      left: quarterValue(concept, a, priorLeft && (priorLeft.lines.get(concept) ?? [])),
      right: quarterValue(concept, b, priorRight && (priorRight.lines.get(concept) ?? [])),
    } : undefined;
    return { concept, ...compare(a, b), left: a, right: b, quarter };
  });
  const count = (status: string) => rows.filter(row => row.status === status).length;
  const comparable = rows.filter(row => row.delta !== undefined);
  const coverage = {
    issuer, period, start, end, expected: expected.size, comparable: comparable.length,
    distinct_origins_declared: comparable.filter(row => 'distinct_origins_declared' in row && row.distinct_origins_declared).length,
    equal: count('equal'), rounding_overlap: count('rounding_overlap'), different: count('different'),
    insufficient: count('insufficient'), incomparable: count('incomparable'), unverified: count('unverified'), duplicate: count('duplicate'),
    left: left.summary, right: right.summary,
    ...(previous && { previous: { end: previous.end, left: priorLeft!.summary, right: priorRight!.summary } }),
  };
  return rows.map(row => ({ ...row, coverage }));
}
