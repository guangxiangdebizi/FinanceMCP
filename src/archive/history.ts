import { normalizeFact, snapshot, type StatementFact } from '../financial/facts.js';
import { replay } from '../financial/replay.js';
import { snapshotSchema } from '../financial/schema.js';
import { isIsoDay } from '../financial/time.js';
import { validateAgainstSchema } from '../utils/jsonSchemaLite.js';
import { openStore } from './store.js';

type Store = Awaited<ReturnType<typeof openStore>>;
type Coverage = NonNullable<Parameters<typeof replay>[0]['coverage']>[number];
interface Input {
  records: StatementFact[];
  coverage: Coverage & { from: string; through: string };
}
interface Batch extends Input { observed: string }

const inputSchema = {
  type: 'object', required: ['records', 'coverage'],
  properties: {
    records: snapshotSchema.properties.records,
    coverage: { ...snapshotSchema.properties.coverage.items, required: ['source', 'from', 'through'] },
  },
};
const batchSchema = {
  ...inputSchema, required: [...inputSchema.required, 'observed'],
  properties: { ...inputSchema.properties, observed: { type: 'string' } },
};

function check(input: Input, observed: string, store: Store) {
  const { source, from, through, issues = [], ref } = input.coverage;
  if (source !== store.policy.source || input.records.some(r => r.source !== source)) {
    throw new Error('Source outside archive grant');
  }
  if (!isIsoDay(from) || !isIsoDay(through) || through < from || through > observed) {
    throw new Error('Coverage requires from <= through <= observation day');
  }
  const gaps = new Set(issues);
  if (store.policy.retention === 'reference_only') gaps.add('reference_only');
  if (gaps.has('reference_only') && !ref?.trim()) throw new Error('Reference required');
  if ((gaps.has('access_expired') || gaps.has('reference_only')) && input.records.length) {
    throw new Error('Unavailable sources cannot include records');
  }
  return { source, from, through, issues: [...gaps].sort(), ref };
}

function ledger(store: Store, observedBy?: string) {
  const records = new Map<string, StatementFact>();
  const recordIssues = new Map<string, ReturnType<typeof check>['issues']>();
  const windows: (ReturnType<typeof check> & { observed: string })[] = [];
  function consume(raw: unknown) {
    if (validateAgainstSchema(raw, batchSchema).length) throw new Error('Invalid archive batch');
    const batch = raw as Batch;
    const { observed } = batch;
    if (!isIsoDay(observed) || observed > store.observed || observed < (windows.at(-1)?.observed ?? '')) {
      throw new Error('Invalid archive observation order');
    }
    if (observedBy && observed > observedBy) return;
    const window = { ...check(batch, observed, store), observed };
    windows.push(window);
    for (const fact of batch.records) {
      const { recordId } = normalizeFact(fact);
      if (records.has(recordId) || fact.observed !== observed) throw new Error('Invalid archive record');
      records.set(recordId, fact);
      if (window.issues.length) recordIssues.set(recordId, window.issues);
    }
  }
  return { records, recordIssues, windows, consume };
}

export async function appendHistory(scope: string, raw: unknown, initialize: boolean, expectedHead?: string) {
  const store = await openStore(scope);
  if (validateAgainstSchema(raw, inputSchema).length) throw new Error('Invalid archive input');
  const input = raw as Input;
  const { observed } = store;
  const coverage = check(input, observed, store);
  const ledgerState = ledger(store);
  const previous = initialize ? null : await store.read(ledgerState.consume);
  if (expectedHead !== undefined && previous !== expectedHead) throw new Error('Archive head changed; verify the latest receipt');
  const { records, windows } = ledgerState;
  const inserted: StatementFact[] = [];
  for (const record of input.records) {
    if (record.observed !== undefined && record.observed !== observed) throw new Error('Observation day is server-assigned');
    const fact = { ...record, observed };
    const { recordId } = normalizeFact(fact);
    if (!records.has(recordId)) {
      records.set(recordId, fact);
      inserted.push(fact);
    }
  }
  const repeated = previous && !inserted.length
    && JSON.stringify(windows.at(-1)) === JSON.stringify({ ...coverage, observed });
  const sha256 = repeated ? previous : await store.append({ records: inserted, coverage, observed }, initialize);
  return { sha256, observed, inserted: inserted.length, duplicates: input.records.length - inserted.length };
}

export async function replayHistory(scope: string, asOf?: string, observedBy?: string, pin?: string) {
  const store = await openStore(scope);
  if ((asOf !== undefined && !isIsoDay(asOf)) || (observedBy !== undefined && !isIsoDay(observedBy))) {
    throw new Error('Expected YYYY-MM-DD cutoffs');
  }
  const { windows, records, recordIssues, consume } = ledger(store, observedBy);
  const sha256 = await store.read(consume, pin);
  const as_of = asOf ?? observedBy ?? windows.at(-1)!.observed;
  const cutoff = observedBy ?? as_of;
  const { source, allow_export } = store.policy;
  const relevant = windows.filter(w => w.from <= cutoff && cutoff <= w.through);
  const issues = new Set(relevant.flatMap(w => w.issues));
  // Disjoint intervals are not a single [earliest, latest] coverage claim.
  if (!relevant.length) issues.add('archive_gap');
  if (store.policy.retention === 'reference_only' && windows.length) issues.add('reference_only');
  const unavailable = issues.has('reference_only') || issues.has('access_expired');
  const ref = issues.has('reference_only')
    ? (relevant.find(w => w.issues.includes('reference_only')) ?? windows.at(-1))?.ref : undefined;
  const { rows, unknown } = snapshot(unavailable ? [] : [...records.values()], as_of, observedBy);
  // A later clean collection cannot establish completeness of an earlier page.
  for (const { recordId } of rows) {
    for (const issue of recordIssues.get(recordId) ?? []) issues.add(issue);
  }
  const selected = {
    as_of, observed_by: observedBy, coverage: [{ source, issues: [...issues].sort(), ref }],
    records: rows.map(r => r.fact),
  };
  const { manifest, id } = replay(selected);
  const status = !allow_export ? 'export_denied' : unknown ? 'undated_inputs' : manifest.replayability;
  const request = status === 'supplied_rows_only' ? { ...selected, expected_snapshot_id: id } : undefined;
  return {
    sha256, status, request, as_of, observed_by: observedBy, axis: manifest.axis,
    selected: rows.length, undated: unknown,
    conflicts: rows.filter(r => r.conflict).length, issues: [...issues].sort(),
    windows: windows.map(({ ref, ...w }) => ({ ...w, ref: allow_export ? ref : undefined,
      in_range: w.from <= cutoff && cutoff <= w.through })),
  };
}
