/** Turns the facts SEC publishes for one line of the accounts into one series. No requests here, so recorded answers can test it. */
import { isIsoDay, visibleOn } from '../../financial/time.js';
import { convertUnit, dropNoise } from '../../utils/units.js';
import { shiftDays } from '../openCatalog.js';

/** As data.sec.gov publishes it. An instant, such as total assets, has no start. */
export interface Fact {
  readonly start?: string;
  readonly end: string;
  readonly val: number;
  readonly form: string;
  readonly fp?: string | null;
  readonly filed: string;
  readonly accn?: string;
}

export interface Period {
  readonly start?: string;
  readonly end: string;
  /** No value can be selected when filings on the same day disagree. */
  readonly val: number | null;
  readonly form: string;
  readonly filed: string;
  readonly inputs: readonly Fact[];
  /** Never reported on its own: the difference between two year-to-date figures. */
  readonly derived?: true;
}

export type PeriodKind = 'annual' | 'quarterly';
export type Version = 'first' | 'latest';

export interface Series {
  /** Taxonomy and tag, e.g. "us-gaap:Revenues". */
  readonly tag: string;
  readonly unit: string;
  readonly facts: readonly Fact[];
  /** Newest first. */
  readonly periods: readonly Period[];
}

const daysBetween = (from: string, to: string) => convertUnit(Date.parse(to) - Date.parse(from), '毫秒', '天');

/** 52 or 53 weeks. */
const isYear = (days: number) => days > 340 && days < 390;
/** 12 to 17 weeks: some retailers split the year into 12 + 12 + 12 + 16. */
const isQuarter = (days: number) => days > 75 && days < 125;
/** Some foreign companies file the yearly accounts on a 6-K. A 10-Q may state twelve months too, up to its own date. */
const isYearlyReport = (fact: Fact) => /^(10-K|20-F|40-F)/.test(fact.form) || fact.fp === 'FY';
/** Proxy statements retype net income for the pay table, sometimes wrongly (Kroger 2026: 1,665 for 1,655). */
const isProxyStatement = (fact: Fact) => fact.form.includes('14A');

/** Only flows of money add up. Per-share figures and average share counts do not. */
const isMoney = (unit: string) => /^[A-Z]{3}$/.test(unit);
const isPerShare = (unit: string) => unit.endsWith('/shares');
export const dependsOnShares = (unit: string) => unit === 'shares' || isPerShare(unit);

/** A filing day is not an ordering of the filings on that day. */
function editions(facts: readonly Fact[]): Period[] {
  const days = new Map<string, Fact[]>();
  for (const fact of facts) {
    const key = `${fact.start ?? ''}/${fact.end}/${fact.filed}`;
    const group = days.get(key);
    if (group) group.push(fact);
    else days.set(key, [fact]);
  }
  return [...days.values()].map(inputs => {
    inputs.sort((a, b) => (a.accn ?? '').localeCompare(b.accn ?? '') || a.form.localeCompare(b.form) || a.val - b.val);
    const { start, end, filed, val } = inputs[0];
    const form = [...new Set(inputs.map(input => input.form))].join(' / ');
    return { start, end, filed, form, inputs, val: inputs.every(input => input.val === val) ? val : null };
  });
}

function selectVersions(facts: readonly Fact[], version: Version): Period[] {
  const selected = new Map<string, Period>();
  for (const period of editions(facts)) {
    const key = `${period.start ?? ''}/${period.end}`;
    const known = selected.get(key);
    if (!known || (version === 'first' ? period.filed < known.filed : period.filed > known.filed)) selected.set(key, period);
  }
  return [...selected.values()].sort((left, right) => right.end.localeCompare(left.end));
}

function annualPeriods(facts: readonly Fact[], version: Version): Period[] {
  return selectVersions(facts.filter(fact => isYearlyReport(fact) && (!fact.start || isYear(daysBetween(fact.start, fact.end)))), version);
}

/** Many companies report cash flows only as year-to-date sums, and hardly any report a fourth quarter. */
function quarterlyPeriods(facts: readonly Fact[], unit: string, version: Version): Period[] {
  const all = selectVersions(facts, version);
  const quarters: Period[] = all.filter(fact => !fact.start || isQuarter(daysBetween(fact.start, fact.end)));
  if (!isMoney(unit)) return quarters;
  const known = new Set(quarters.map(fact => fact.end));
  for (const total of all) {
    if (!total.start || known.has(total.end) || daysBetween(total.start, total.end) >= 390) continue;
    const before = all.find(fact => fact.start === total.start && fact.end < total.end);
    if (!before || !isQuarter(daysBetween(before.end, total.end))) continue;
    known.add(total.end);
    quarters.push({
      start: shiftDays(before.end, 1), end: total.end, derived: true,
      val: total.val === null || before.val === null ? null : dropNoise(total.val - before.val),
      filed: total.filed >= before.filed ? total.filed : before.filed,
      form: `${total.form} − ${before.form}`, inputs: [...total.inputs, ...before.inputs],
    });
  }
  return quarters.sort((left, right) => right.end.localeCompare(left.end));
}

/** Every unit is its own series: a company that changed its reporting currency has a dead one next to the live one. */
export function seriesOf(tag: string, units: Readonly<Record<string, readonly Fact[]>>, kind: PeriodKind, version: Version = 'latest', asOf?: string): Series[] {
  return Object.entries(units).map(([unit, reported]) => {
    const facts = reported.filter(fact => (asOf ? visibleOn(fact.filed, asOf) : isIsoDay(fact.filed)) && !isProxyStatement(fact));
    // Do not choose an older version or treat a missing operand as zero.
    if (facts.some(fact => !Number.isFinite(fact.val) || !isIsoDay(fact.end)
      || (fact.start != null && (!isIsoDay(fact.start) || fact.start > fact.end)))) {
      throw new RangeError('Invalid XBRL value or period');
    }
    return { tag, unit, facts, periods: kind === 'annual' ? annualPeriods(facts, version) : quarterlyPeriods(facts, unit, version) };
  }).filter(series => series.periods.length > 0);
}

/** The newest period wins, then the order of the candidates, then the longer series. */
export function byPreference(candidates: readonly Series[]): Series[] {
  const order = [...new Set(candidates.map(series => series.tag))];
  return [...candidates].sort((left, right) => (
    right.periods[0].end.localeCompare(left.periods[0].end)
    || order.indexOf(left.tag) - order.indexOf(right.tag)
    || right.periods.length - left.periods.length
  ));
}

/** Stretches between neighbouring rows for which no single quarter is known. */
export function missingSpans(periods: readonly Period[]): string[] {
  return periods.slice(1).flatMap((older, index) => {
    const { start } = periods[index];
    return start && daysBetween(older.end, start) > 20 ? [`${shiftDays(older.end, 1)} 至 ${shiftDays(start, -1)}`] : [];
  });
}

export interface Split {
  /** New shares for one old share: 10 for 10:1, 0.1 for 1:10. */
  readonly ratio: number;
  /** The first filing that states an earlier period on the new basis. */
  readonly since: string;
}

/** Half of the last reported digit: 0.005 for a per-share figure, half a million for 177,000,000 shares. */
function rounding(value: number, perShare: boolean): number {
  return perShare ? 0.005 : 10 ** /0*$/.exec(String(Math.abs(value)))![0].length / 2;
}

/** The whole number by which two figures differ, and how far rounding alone may move it. A step of 1000 is a change of scale, not a split. */
function wholeRatio(before: number, after: number, perShare: boolean): { ratio: number; tolerance: number } | undefined {
  if (before === 0 || after === 0 || Math.sign(before) !== Math.sign(after)) return undefined;
  const [small, large] = [Math.abs(before), Math.abs(after)].sort((left, right) => left - right);
  const whole = Math.round(large / small);
  const tolerance = 0.002 + rounding(small, perShare) / small + rounding(large, perShare) / large;
  if (whole < 2 || whole % 1000 === 0 || tolerance > 0.05 || Math.abs(large / small / whole - 1) > tolerance) return undefined;
  return { ratio: (Math.abs(before) > Math.abs(after)) === perShare ? whole : 1 / whole, tolerance };
}

/**
 * A split shows when a later filing repeats an earlier period at a whole fraction
 * of its first value. Two periods must agree, so that one corrected figure is not
 * taken for a split. Periods that were never repeated keep the old basis.
 */
export function findSplits(facts: readonly Fact[], unit: string): Split[] {
  if (!dependsOnShares(unit)) return [];
  const filings = new Map<string, { filed: string; val: number }[]>();
  for (const fact of editions(facts)) {
    if (fact.val === null) continue;
    const key = `${fact.start ?? ''}/${fact.end}`;
    filings.set(key, [...(filings.get(key) ?? []), { filed: fact.filed, val: fact.val }]);
  }
  const changes = [...filings].flatMap(([period, items]) => {
    const ordered = [...items].sort((left, right) => left.filed.localeCompare(right.filed));
    return ordered.slice(1).flatMap((after, index) => {
      const found = wholeRatio(ordered[index].val, after.val, isPerShare(unit));
      return found ? [{ ...found, period, before: ordered[index].filed, after: after.filed }] : [];
    });
  }).sort((left, right) => left.after.localeCompare(right.after));

  // Small figures blur the ratio (49 for 50), so changes that overlap in time are one split, and the sharpest one gives its ratio.
  const splits: (typeof changes)[] = [];
  for (const change of changes) {
    const same = splits.find(([first]) => change.before < first.after && Math.abs(change.ratio / first.ratio - 1) < 0.05);
    if (same) same.push(change);
    else splits.push([change]);
  }
  return splits.filter(group => new Set(group.map(change => change.period)).size > 1).map(group => ({
    ratio: group.reduce((best, change) => (change.tolerance < best.tolerance ? change : best)).ratio, since: group[0].after,
  }));
}

export const splitLabel = ({ ratio }: Split) => (ratio > 1 ? `${ratio}:1 拆股` : `1:${Math.round(1 / ratio)} 并股`);

/** Splits that came after the last time this period was filed. */
export function missedSplits(period: Period, splits: readonly Split[]): Split[] {
  return splits.filter(split => period.filed < split.since);
}
