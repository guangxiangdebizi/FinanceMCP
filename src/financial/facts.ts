import { createHash } from 'node:crypto';
import { statementDecimal, statementScale, type StatementUnit } from '../utils/units.js';
import { isIsoDay, visibleOn } from './time.js';

export const PERIODS = ['instant', 'quarter', 'ytd', 'annual'] as const;
export const SCOPES = ['consolidated', 'standalone'] as const;
export const ATTRIBUTIONS = ['group', 'owners', 'not_applicable'] as const;
export const STATES = ['reported', 'missing', 'undisclosed', 'uncovered'] as const;

/** For cross-feed comparison, concept and version are canonical ids, not a translated caption or retrieval time. */
export interface StatementFact {
  readonly issuer: string;
  readonly security?: string;
  readonly concept: string;
  readonly start?: string;
  readonly end: string;
  readonly period: typeof PERIODS[number];
  readonly scope: typeof SCOPES[number];
  readonly attribution: typeof ATTRIBUTIONS[number];
  readonly standard: string;
  readonly currency?: string;
  readonly unit: StatementUnit;
  readonly version?: string;
  readonly source: string;
  readonly origin?: string;
  readonly ref: string;
  readonly filed?: string;
  readonly observed?: string;
  readonly state: typeof STATES[number];
  readonly raw?: string;
}

export const factCapabilities = {
  schema: 'statement/v1', timePrecision: 'day', source: 'caller', persistence: false,
  periods: PERIODS, scopes: SCOPES, attributions: ATTRIBUTIONS, states: STATES,
} as const;

const key = (fields: readonly unknown[]) =>
  createHash('sha256').update(JSON.stringify([factCapabilities.schema, ...fields])).digest('hex');

export function normalizeFact(fact: StatementFact) {
  const { issuer, security, concept, start, end, period, scope, attribution, standard, currency,
    unit, version, source, origin, ref, filed, observed, state, raw } = fact;
  if ([issuer, concept, standard, source, ref].some(value => typeof value !== 'string' || !value.trim())
    || !PERIODS.includes(period) || !SCOPES.includes(scope) || !ATTRIBUTIONS.includes(attribution) || !STATES.includes(state)) {
    throw new RangeError('缺少有效的主体、科目、准则、来源、报告口径或状态');
  }
  if (!isIsoDay(end) || (period === 'instant' ? start !== undefined : !isIsoDay(start) || start > end)) {
    throw new RangeError('时点数只填 end；期间数必须提供有效 start 和 end');
  }
  if ((filed !== undefined && (!isIsoDay(filed) || filed < end))
    || (observed !== undefined && (!isIsoDay(observed) || observed < (filed ?? end)))) {
    throw new RangeError('需满足报告期末 ≤ 披露日 ≤ 采集日，格式 YYYY-MM-DD');
  }
  if ([security, version, origin].some(value => value !== undefined && (typeof value !== 'string' || !value.trim()))) {
    throw new RangeError('证券、版本、原始来源标识不可为空');
  }
  if ((state === 'reported') !== (raw !== undefined)) throw new RangeError('reported 必须提供 raw，其他状态不能填值');
  const { base, monetary } = statementScale(unit);
  if (monetary ? typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) : currency !== undefined) {
    throw new RangeError('金额和每股金额需大写三字母币种，比例和股数不填币种');
  }
  if (base === '元/股' && !security) throw new RangeError('每股数值需提供对应股类的 security');
  const dimensions = { issuer, security, concept, start, end, period, scope, attribution, standard, currency, base };
  const series = key(Object.values(dimensions));
  const factId = version && filed ? key([series, version, filed]) : undefined;
  const recordId = key([series, version, source, origin, ref, filed, unit, state, raw]);
  const normalized = raw === undefined ? undefined : statementDecimal(raw, unit, base);
  return { fact, dimensions, series, factId, recordId, normalized };
}

export type Normalized = ReturnType<typeof normalizeFact>;

/** Both cutoffs are inclusive. A retrospective public reconstruction may use a later observation. */
export function snapshot(records: readonly StatementFact[], asOf: string, observedBy?: string) {
  if (!isIsoDay(asOf) || (observedBy !== undefined && !isIsoDay(observedBy))) throw new RangeError('截止日格式应为 YYYY-MM-DD');
  const groups = new Map<string, Map<string, Normalized>>();
  let unknown = 0;
  for (const raw of records) {
    if (isIsoDay(raw.filed) && raw.filed > asOf) continue;
    if (observedBy && isIsoDay(raw.observed) && raw.observed > observedBy) continue;
    const row = normalizeFact(raw);
    if (!visibleOn(raw.filed, asOf) || (observedBy && !visibleOn(raw.observed, observedBy))) {
      unknown++;
      continue;
    }
    const groupKey = key([row.series, raw.source, raw.origin]);
    const group = groups.get(groupKey) ?? new Map<string, Normalized>();
    const previous = group.values().next().value?.fact.filed;
    if (previous && raw.filed! < previous) continue;
    if (previous && raw.filed! > previous) group.clear();
    const duplicate = group.get(row.recordId);
    if (!duplicate || (raw.observed && (!duplicate.fact.observed || raw.observed < duplicate.fact.observed))) {
      group.set(row.recordId, row);
    }
    groups.set(groupKey, group);
  }
  const rows = [...groups.keys()].sort().flatMap(groupKey => {
    const group = groups.get(groupKey)!;
    const values = new Set([...group.values()].map(row => JSON.stringify([row.fact.state, row.fact.version, row.normalized])));
    return [...group.keys()].sort().map(id => ({ ...group.get(id)!, conflict: values.size > 1 }));
  });
  return { rows, unknown };
}

/** Exact signed difference of normalized decimal texts, without rounding a discrepancy away. */
export function difference(left: string, right: string): string {
  const places = (v: string) => v.split('.')[1]?.length ?? 0;
  const scale = Math.max(places(left), places(right));
  const integer = (v: string) => BigInt(v.replace('.', '') + '0'.repeat(scale - places(v)));
  const delta = integer(left) - integer(right);
  if (!scale || delta === 0n) return String(delta);
  const digits = String(delta < 0n ? -delta : delta).padStart(scale + 1, '0');
  return (delta < 0n ? '-' : '') + digits.slice(0, -scale) + '.' + digits.slice(-scale);
}

export const sum = (values: string[]) => values.reduce((total, value) =>
  difference(total, value.startsWith('-') ? value.slice(1) : '-' + value), '0');

export function compareFacts(left: Normalized, right: Normalized) {
  const mismatches = (Object.keys(left.dimensions) as (keyof Normalized['dimensions'])[])
    .filter(field => left.dimensions[field] !== right.dimensions[field]);
  if (mismatches.length) return { status: 'incomparable', reason: mismatches.join(', ') };
  const a = left.fact, b = right.fact;
  if (!a.filed || !b.filed || !a.version || !b.version) return { status: 'unverified', reason: '披露日或版本未知' };
  if (a.version !== b.version || a.filed !== b.filed) return { status: 'incomparable', reason: '版本或披露日不同' };
  if (left.normalized === undefined || right.normalized === undefined) return { status: 'insufficient', reason: '一侧缺值' };
  const delta = difference(left.normalized, right.normalized);
  const independent = a.origin && b.origin && a.origin !== b.origin && a.source !== b.source;
  return {
    status: delta === '0' ? 'equal' : 'different',
    reason: independent ? '按输入声明为不同底源，未核验来源独立性' : '相同或未知底源，不构成独立验证',
    delta,
  };
}
