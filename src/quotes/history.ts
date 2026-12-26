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

type Answer<Row> = Fetched<Row> & { readonly range: Range };

async function load<Row extends TimedRow>(store: FileStore, key: string): Promise<Stored<Row>> {
  const entry = (await store.read<Stored<Row>>(key))?.value;
  return entry && Date.now() - entry.created < MAX_AGE_MS ? entry : { created: Date.now(), ranges: [], rows: [] };
}

/** Adds what was fetched and returns all rows. Only complete answers about finished days are kept. */
async function merge<Row extends TimedRow>(store: FileStore, key: string, stored: Stored<Row>, answers: readonly Answer<Row>[], finalUntil: string): Promise<Row[]> {
  const rows = new Map(stored.rows.map(row => [row.time, row]));
  const settled = answers.flatMap(({ range: [from, to], rows: fetched, truncated }): Range[] => {
    fetched.forEach(row => rows.set(row.time, row));
    const until = earliest(to, finalUntil, latest(addDays(finalUntil, -PUBLICATION_DAYS), ...fetched.map(dayOf)));
    return !truncated && until >= from ? [[from, until]] : [];
  });
  const all = [...rows.values()];
  if (settled.length > 0) {
    const ranges = joinRanges([...stored.ranges, ...settled]);
    await store.write(key, { created: stored.created, ranges, rows: all.filter(row => ranges.some(([from, to]) => dayOf(row) >= from && dayOf(row) <= to)) });
  }
  return all;
}

const within = <Row extends TimedRow>(rows: readonly Row[], start: string, end: string) => (
  rows.filter(row => dayOf(row) >= start && dayOf(row) <= end).sort((a, b) => (a.time < b.time ? -1 : 1))
);

export async function readHistory<Row extends TimedRow>(store: FileStore | undefined, query: HistoryQuery<Row>): Promise<Fetched<Row>> {
  const { key, start, end, finalUntil } = query;
  if (!store) {
    const { rows, truncated } = await query.fetch(start, end);
    return { rows: within(rows, start, end), truncated };
  }
  return inTurn(key, async () => {
    const stored = await load<Row>(store, key);
    const answers: Answer<Row>[] = [];
    for (const range of missingRanges([start, end], stored.ranges)) answers.push({ range, ...await query.fetch(...range) });
    const rows = answers.length > 0 ? await merge(store, key, stored, answers, finalUntil) : stored.rows;
    return { rows: within(rows, start, end), truncated: answers.some(answer => answer.truncated) };
  });
}

export interface HistoriesQuery<Row extends TimedRow> extends Omit<HistoryQuery<Row>, 'key' | 'fetch'> {
  readonly keys: readonly string[];
  /** One answer per key, in the same order. */
  fetch(start: string, end: string): Promise<readonly Fetched<Row>[]>;
}

/** Several series that one call to the source fetches together. The call covers the days that any of them lacks. */
export async function readHistories<Row extends TimedRow>(store: FileStore | undefined, query: HistoriesQuery<Row>): Promise<readonly Fetched<Row>[]> {
  const { keys, start, end, finalUntil } = query;
  if (!store) return (await query.fetch(start, end)).map(({ rows, truncated }) => ({ rows: within(rows, start, end), truncated }));
  return inTurn(keys.join('\n'), async () => {
    const stored = await Promise.all(keys.map(key => load<Row>(store, key)));
    const answers: { range: Range; parts: readonly Fetched<Row>[] }[] = [];
    for (const range of joinRanges(stored.flatMap(({ ranges }) => missingRanges([start, end], ranges)))) answers.push({ range, parts: await query.fetch(...range) });
    return Promise.all(keys.map(async (key, index) => {
      const own = answers.map(({ range, parts }) => ({ range, ...parts[index] }));
      const rows = own.length > 0 ? await merge(store, key, stored[index], own, finalUntil) : stored[index].rows;
      return { rows: within(rows, start, end), truncated: own.some(answer => answer.truncated) };
    }));
  });
}
