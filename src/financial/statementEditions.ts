import { type StatementFact } from './facts.js';
import { isIsoDay } from './time.js';

export const FILING_KINDS = ['formal', 'correction', 'comparative', 'forecast', 'flash'] as const;
export const SELECTIONS = ['first', 'latest'] as const;
export type Line = StatementFact & { rounding_step?: string; filing_kind?: typeof FILING_KINDS[number] };
export interface Feed {
  source: string;
  records: Line[];
  partial_page?: boolean;
  latest_only?: boolean;
}
export type Period = Pick<StatementFact, 'issuer' | 'period' | 'start' | 'end'>;
export type Cutoff = { as_of?: string; selection?: typeof SELECTIONS[number] };
export const periodMismatch = (line: Line, target: Period) =>
  (['issuer', 'start', 'end', 'period'] as const).filter(field => line[field] !== target[field]);

/** Select an entire edition, never the latest nonempty value per concept.
 * A missing field in a new edition must not be filled from an older one. */
export function editionAt(feed: Feed, target: Period, cutoff: Cutoff) {
  const { as_of, selection = 'latest' } = cutoff;
  if (feed.records.some(row => row.source !== feed.source)) throw new RangeError('明细来源与所属来源不一致');
  if (as_of === undefined) {
    if (cutoff.selection !== undefined) throw new RangeError('选择报表版本需要指定 as_of');
    if (feed.records.some(row => row.filing_kind !== undefined)) throw new RangeError('按披露类型选择报表需要指定 as_of');
    return { records: feed.records, edition: undefined };
  }
  if (!isIsoDay(as_of)) throw new RangeError('as_of 应为有效的 YYYY-MM-DD 日终');
  const gap = (reason: string) => ({ records: [] as Line[], edition: { status: 'uncovered', reason, as_of, selection } });
  if (feed.partial_page || feed.latest_only) return gap(feed.partial_page ? 'partial_page' : 'latest_only');
  const eligible: Line[] = [];
  const omitted = { other_period_or_issuer: 0, preview: 0, other_edition: 0 };
  for (const row of feed.records) {
    if (isIsoDay(row.filed) && row.filed > as_of) continue;
    if (periodMismatch(row, target).length) {
      omitted.other_period_or_issuer++;
      continue;
    }
    if (row.filing_kind === 'forecast' || row.filing_kind === 'flash') {
      omitted.preview++;
      continue;
    }
    if (!isIsoDay(row.filed) || row.filed < row.end) return gap('unknown_filing_day');
    if (!row.filing_kind || !row.version?.trim()) return gap('unknown_edition');
    eligible.push(row);
  }
  if (!eligible.length) return gap('no_visible_statement');
  const date = eligible.reduce((best, row) => selection === 'first'
    ? (row.filed! < best ? row.filed! : best) : (row.filed! > best ? row.filed! : best), eligible[0].filed!);
  const records = eligible.filter(row => row.filed === date);
  omitted.other_edition = eligible.length - records.length;
  const { version, filing_kind } = records[0];
  if (records.some(row => row.version !== version || row.filing_kind !== filing_kind)) return gap('same_day_conflict');
  if (selection === 'first' && filing_kind !== 'formal') return gap('original_not_covered');
  return { records, edition: { status: 'supplied_versions_only', as_of, selection, filed: date, version, filing_kind, omitted } };
}

// Only monetary flows. Ratios, EPS, balances and share counts cannot be differenced.
export const ADDITIVE_FLOWS = ['revenue', 'total_revenue', 'operating_cost', 'operating_profit', 'net_income', 'operating_cash_flow'];

export function previousPeriod(target: Period & Cutoff) {
  const { issuer, period, start, end, as_of } = target;
  const year = end.slice(0, 4);
  const periods = ['03-31', '06-30', '09-30', '12-31'];
  const index = periods.indexOf(end.slice(5));
  if (!as_of || start !== year + '-01-01' || index < 0 || period !== (index === 3 ? 'annual' : 'ytd')) {
    throw new RangeError('calendar_quarter 需要 as_of、当年 1 月 1 日至季末累计数（前三季 ytd、年末 annual）');
  }
  return index === 0 ? undefined : { issuer, period: 'ytd' as const, start, end: year + '-' + periods[index - 1] };
}
