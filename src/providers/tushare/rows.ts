import type { TushareRow } from './client.js';

export function newestFirst(rows: readonly TushareRow[], dateField = 'trade_date'): TushareRow[] {
  return [...rows].sort((a, b) => String(b[dateField] ?? '').localeCompare(String(a[dateField] ?? '')));
}

/** Keeps the order of first appearance. Map.groupBy needs Node 21. */
export function groupBy(rows: readonly TushareRow[], key: (row: TushareRow) => string): Map<string, TushareRow[]> {
  const groups = new Map<string, TushareRow[]>();
  for (const row of rows) {
    const name = key(row);
    const group = groups.get(name);
    if (group) group.push(row);
    else groups.set(name, [row]);
  }
  return groups;
}
