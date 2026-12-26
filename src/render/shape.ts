import type { ColumnMeta, DataTable } from '../providers/types.js';
import { isBlankCell } from './format.js';
import type { ViewBudget } from './views.js';

export type Row = Readonly<Record<string, unknown>>;

/** What a view keeps of a table. Everything left out is listed, never just missing. */
export interface Shape {
  readonly kind: 'record' | 'table' | 'list';
  readonly columns: readonly ColumnMeta[];
  /** Columns that hold one value in every row. */
  readonly common: readonly ColumnMeta[];
  readonly omitted: readonly ColumnMeta[];
  readonly empty: readonly ColumnMeta[];
  readonly rows: readonly Row[];
}

/** Requested columns alone would not say what a row is about. */
const MIN_CONTEXT = 2;

/** Lower priority numbers matter more; ties keep the source's order. What the caller asked for always stays. */
function pick(columns: readonly ColumnMeta[], limit: number): ColumnMeta[] {
  const rank = (column: ColumnMeta) => column.priority ?? Number.MAX_SAFE_INTEGER;
  const requested = columns.filter(column => column.requested);
  const others = columns.filter(column => !column.requested).sort((left, right) => rank(left) - rank(right));
  const kept = new Set([...requested, ...others.slice(0, Math.max(limit - requested.length, Math.min(limit, MIN_CONTEXT)))]);
  return columns.filter(column => kept.has(column));
}

export function shapeTable(table: DataTable, budget: ViewBudget): Shape {
  const { rows } = table;
  const empty = table.columns.filter(column => rows.every(row => isBlankCell(row[column.key])));
  const filled = table.columns.filter(column => !empty.includes(column));
  if (rows.length === 1) {
    const columns = pick(filled, budget.fields);
    return { kind: 'record', columns, common: [], omitted: filled.filter(column => !columns.includes(column)), empty, rows };
  }

  // A number or date that happens to repeat is still data; a repeated name or code is a caption.
  const constant = filled.filter(column => column.type !== 'number' && column.type !== 'date'
    && rows.every(row => row[column.key] === rows[0][column.key]));
  const varying = filled.filter(column => !constant.includes(column));
  const columns = pick(varying.length > 0 ? varying : constant, budget.columns);
  const common = pick(varying.length > 0 ? constant : [], budget.common);
  const omitted = filled.filter(column => !columns.includes(column) && !common.includes(column));
  const shown = rows.slice(0, budget.rows);
  const prose = columns.some(column => shown.some(row => typeof row[column.key] === 'string' && [...String(row[column.key])].length > budget.listFrom));
  return { kind: prose && columns.length > 1 ? 'list' : 'table', columns, common, omitted, empty, rows: shown };
}
