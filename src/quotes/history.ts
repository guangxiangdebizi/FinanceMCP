/** Reads a time series through the local store and asks the source only for the days that are missing. */
import type { FileStore } from '../utils/fileStore.js';
import { addDays } from './sessions.js';

/** `time` starts with YYYYMMDD, so it sorts as text. */
export interface TimedRow {
  readonly time: string;
}

export interface Fetched<Row> {
  readonly rows: readonly Row[];
  /** The source holds more rows of the range than it returned. */
  readonly truncated?: boolean;
}

export interface HistoryQuery<Row extends TimedRow> {
  /** Everything that decides the content: source, access scope, interface, code. */
  readonly key: string;
  /** YYYYMMDD, both ends included. */
  readonly start: string;
  readonly end: string;
  /** Last day whose session is over. Later days are always fetched again. */
  readonly finalUntil: string;
  fetch(start: string, end: string): Promise<Fetched<Row>>;
}

type Range = readonly [start: string, end: string];
interface Stored<Row> {
  readonly created: number;
  readonly ranges: readonly Range[];
  readonly rows: readonly Row[];
}

/** Sources correct old figures now and then, so stored days are fetched again after a month. */
const MAX_AGE_MS = 30 * 86_400_000;
/** A source may publish a day late. A recent day without a row counts as fetched only after this many days. */
const PUBLICATION_DAYS = 10;

export function missingRanges([start, end]: Range, covered: readonly Range[]): Range[] {
  const gaps: Range[] = [];
  let cursor = start;
  for (const [from, to] of covered) {
    if (to < cursor) continue;
    if (from > end) break;
    if (from > cursor) gaps.push([cursor, addDays(from, -1)]);
    cursor = addDays(to, 1);
  }
  if (cursor <= end) gaps.push([cursor, end]);
  return gaps;
}

export function joinRanges(ranges: readonly Range[]): Range[] {
  const joined: Range[] = [];
  for (const [from, to] of ranges.toSorted((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const previous = joined.at(-1);
    if (previous && from <= addDays(previous[1], 1)) joined[joined.length - 1] = [previous[0], to > previous[1] ? to : previous[1]];
    else joined.push([from, to]);
  }
  return joined;
}

const running = new Map<string, Promise<unknown>>();

/** Requests for the same series wait for each other, so the second one finds the first one's data. */
async function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = running.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(work);
  running.set(key, current);
  try {
    return await current;
  } finally {
    if (running.get(key) === current) running.delete(key);
  }
}

const dayOf = (row: TimedRow) => row.time.slice(0, 8);
const earliest = (...days: string[]) => days.reduce((a, b) => (a < b ? a : b));
const latest = (...days: string[]) => days.reduce((a, b) => (a > b ? a : b));

export async function readHistory<Row extends TimedRow>(store: FileStore | undefined, query: HistoryQuery<Row>): Promise<Fetched<Row>> {
  const { key, start, end, finalUntil } = query;
  const within = (rows: readonly Row[]) => rows.filter(row => dayOf(row) >= start && dayOf(row) <= end).sort((a, b) => (a.time < b.time ? -1 : 1));
  if (!store) {
    const { rows, truncated } = await query.fetch(start, end);
    return { rows: within(rows), truncated };
  }

  return inTurn(key, async () => {
    const entry = (await store.read<Stored<Row>>(key))?.value;
    const stored = entry && Date.now() - entry.created < MAX_AGE_MS ? entry : { created: Date.now(), ranges: [], rows: [] };
    const gaps = missingRanges([start, end], stored.ranges);
    if (gaps.length === 0) return { rows: within(stored.rows) };

    const rows = new Map(stored.rows.map(row => [row.time, row]));
    const settled: Range[] = [];
    let truncated = false;
    for (const [from, to] of gaps) {
      const fetched = await query.fetch(from, to);
      fetched.rows.forEach(row => rows.set(row.time, row));
      truncated ||= Boolean(fetched.truncated);
      const until = earliest(to, finalUntil, latest(addDays(finalUntil, -PUBLICATION_DAYS), ...fetched.rows.map(dayOf)));
      if (!fetched.truncated && until >= from) settled.push([from, until]);
    }
    if (settled.length > 0) {
      const ranges = joinRanges([...stored.ranges, ...settled]);
      const known = [...rows.values()].filter(row => ranges.some(([from, to]) => dayOf(row) >= from && dayOf(row) <= to));
      await store.write(key, { created: stored.created, ranges, rows: known });
    }
    return { rows: within([...rows.values()]), truncated };
  });
}
