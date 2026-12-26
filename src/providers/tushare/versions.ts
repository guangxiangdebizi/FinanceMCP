import type { TushareRow } from './client.js';
import { groupBy } from './rows.js';

/** update_flag 1 is the current version of a row (https://tushare.pro/document/2?doc_id=44); then the later announcement counts. */
const rank = (row: TushareRow) => `${row.update_flag ?? 0}|${row.f_ann_date ?? row.ann_date ?? ''}`;

/**
 * The source keeps superseded versions next to the current one. Rows that are
 * equally current but hold different figures are all kept: dropping one would
 * hide a figure.
 */
export function currentVersions(rows: readonly TushareRow[], keys: readonly string[]): TushareRow[] {
  return [...groupBy(rows, row => keys.map(key => row[key] ?? '').join('|')).values()].flatMap(versions => {
    const newest = versions.map(rank).reduce((best, value) => (value > best ? value : best));
    const current = versions.filter(row => rank(row) === newest);
    return [...new Map(current.map(row => [JSON.stringify(row), row])).values()];
  });
}
