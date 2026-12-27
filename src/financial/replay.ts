import { createHash } from 'node:crypto';
import { snapshot, type StatementFact } from './facts.js';
import { isIsoDay } from './time.js';

export const GAPS = ['latest_only', 'partial_page', 'observation_gap', 'archive_gap', 'access_expired', 'reference_only'] as const;
interface Coverage {
  source: string;
  from?: string;
  through?: string;
  issues?: (typeof GAPS[number])[];
  ref?: string;
}

interface Replay {
  records: StatementFact[];
  as_of: string;
  observed_by?: string;
  coverage?: Coverage[];
  expected_snapshot_id?: string;
}

/** A content fingerprint of the selected evidence, not a server storage key or a permission grant. */
export function replay(input: Replay) {
  const { records, as_of, observed_by, coverage = [], expected_snapshot_id } = input;
  const { rows, unknown } = snapshot(records, as_of, observed_by);
  const declarations = new Map<string, Coverage>();
  for (const entry of coverage) {
    const { source, from, through, issues = [], ref } = entry;
    if (!source.trim() || declarations.has(source)) throw new RangeError('覆盖声明须按来源唯一指定');
    if ((from !== undefined || through !== undefined) && (!isIsoDay(from) || !isIsoDay(through) || through < from)) {
      throw new RangeError('覆盖日期需同时提供有效的 from 和 through，且 from ≤ through');
    }
    if (issues.includes('reference_only') && !ref?.trim()) throw new RangeError('仅有引用时须提供 ref');
    declarations.set(source, entry);
  }
  const counts = new Map<string, number>();
  for (const { fact } of rows) counts.set(fact.source, (counts.get(fact.source) ?? 0) + 1);
  const cutoff = observed_by ?? as_of;
  const sources = [...new Set([...counts.keys(), ...declarations.keys()])].sort().map(source => {
    const { from, through, issues = [], ref } = declarations.get(source) ?? {};
    const selected = counts.get(source) ?? 0;
    const unavailable = issues.includes('reference_only') || issues.includes('access_expired');
    if (unavailable && selected) throw new RangeError('仅引用或授权失效的来源不能附带事实值');
    const inRange = from && through ? from <= cutoff && cutoff <= through : null;
    return { source, from, through, ref, issues: [...new Set(issues)].sort(), inRange, selected, unavailable };
  });
  const manifest = {
    schema: 'statement-snapshot/v1', as_of, observed_by, axis: observed_by ? 'observed' : 'public',
    sources, undated: unknown, selected: rows.length,
    replayability: sources.some(item => item.unavailable) ? 'unavailable'
      : rows.length ? 'supplied_rows_only' : 'no_visible_rows',
  };
  // recordId deliberately excludes collection time. Pin the first observation
  // too, since it is part of the replay evidence, not the economic fact.
  const evidence = rows.map(r => [r.recordId, r.fact.observed, r.conflict]);
  const id = createHash('sha256').update(JSON.stringify([manifest, evidence])).digest('hex');
  if (expected_snapshot_id !== undefined && (id !== expected_snapshot_id || manifest.replayability !== 'supplied_rows_only')) {
    throw new RangeError('快照不匹配或原件不可用；请提供同版授权记录，不以新版替代');
  }
  return { rows, unknown, id, manifest };
}
