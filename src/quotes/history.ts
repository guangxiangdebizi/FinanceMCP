/** Reads a time series through the local store and asks the source only for the days that are missing. */
import type { FileStore } from '../utils/fileStore.js';
import { addDays } from './sessions.js';

/** `time` starts with YYYYMMDD, so it sorts as text. */
export interface TimedRow {
  readonly time: string;
}

export interface HistoryQuery<Row extends TimedRow> {
  /** Everything that decides the content: source, access scope, interface, code. */
  readonly key: string;
  /** YYYYMMDD, both ends included. */
  readonly start: string;
  readonly end: string;
  /** Last day that can no longer change. Later days are always fetched again. */
  readonly finalUntil: string;
  fetch(start: string, end: string): Promise<readonly Row[]>;
}

type Range = readonly [start: string, end: string];
interface Stored<Row> {
  readonly ranges: readonly Range[];
  readonly rows: readonly Row[];
}

/** Sources correct old figures now and then, so stored days are fetched again after a month. */
const MAX_AGE_MS = 30 * 86_400_000;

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

export async function readHistory<Row extends TimedRow>(store: FileStore | undefined, query: HistoryQuery<Row>): Promise<readonly Row[]> {
  const { key, start, end, finalUntil } = query;
  const within = (rows: readonly Row[]) => rows.filter(row => row.time.slice(0, 8) >= start && row.time.slice(0, 8) <= end);
  if (!store) return within(await query.fetch(start, end));

  return inTurn(key, async () => {
    const entry = await store.read<Stored<Row>>(key);
    const stored = entry && Date.now() - entry.savedAt < MAX_AGE_MS ? entry.value : { ranges: [], rows: [] };
    const gaps = missingRanges([start, end], stored.ranges);
    if (gaps.length === 0) return within(stored.rows);

    const rows = new Map(stored.rows.map(row => [row.time, row]));
    for (const [from, to] of gaps) for (const row of await query.fetch(from, to)) rows.set(row.time, row);
    const all = [...rows.values()].sort((a, b) => (a.time < b.time ? -1 : 1));
    const settled = gaps.flatMap(([from, to]): Range[] => (from > finalUntil ? [] : [[from, to < finalUntil ? to : finalUntil]]));
    if (settled.length > 0) {
      await store.write(key, { ranges: joinRanges([...stored.ranges, ...settled]), rows: all.filter(row => row.time.slice(0, 8) <= finalUntil) });
    }
    return within(all);
  });
}
