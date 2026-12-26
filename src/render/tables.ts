import type { ColumnMeta, DataTable } from '../providers/types.js';
import { formatCell, heading, inline, scaleFor } from './format.js';
import { shapeTable, type Row, type Shape } from './shape.js';
import { VIEWS, type View, type ViewBudget } from './views.js';

const MAX_LISTED_COLUMNS = 12;

interface Rendered {
  readonly text: string;
  readonly shape: Shape;
  /** Rows that made it into the text. */
  readonly rows: readonly Row[];
}

function columnNames(columns: readonly ColumnMeta[]): string {
  const names = columns.slice(0, MAX_LISTED_COLUMNS).map(column => column.label);
  return names.join('、') + (columns.length > names.length ? ' 等' : '');
}

function disclosure(table: DataTable, shape: Shape, shown: number, cut: number, scaled: boolean): string {
  const total = Math.max(table.total ?? 0, table.rows.length);
  const noun = shape.kind === 'record' ? '项' : '列';
  return [
    ...(total > shown ? [`显示 ${shown} / 共 ${total} 行`] : []),
    ...(shape.omitted.length ? [`省略 ${shape.omitted.length} ${noun}：${columnNames(shape.omitted)}`] : []),
    ...(shape.empty.length ? [`${shape.empty.length} ${noun}没有数据：${columnNames(shape.empty)}`] : []),
    ...(cut ? [`${cut} 处长文本已截断`] : []),
    ...(scaled ? ['大数已换算并保留两位小数'] : []),
  ].join('；');
}

function renderTable(table: DataTable, budget: ViewBudget, characters: number): Rendered {
  const shape = shapeTable(table, budget);
  const limit = shape.kind === 'record' ? budget.fieldText : budget.cell;
  const scales = new Map(shape.columns.map(column => [
    column.key, budget.scaleNumbers ? scaleFor(column, shape.rows.map(row => row[column.key])) : undefined,
  ]));
  let cut = 0;
  const cell = (column: ColumnMeta, row: Row) => {
    const formatted = formatCell(row[column.key], limit, { unit: column.unit, scale: scales.get(column.key) });
    if (formatted.cut) cut++;
    return formatted.text;
  };

  const body: string[] = [];
  let rows: Row[] = [];
  if (shape.kind === 'record') {
    rows = [...shape.rows];
    body.push(...shape.columns.map(column => `- ${heading(column, scales.get(column.key))}: ${cell(column, shape.rows[0])}`));
  } else if (shape.rows.length > 0) {
    if (shape.common.length) body.push(shape.common.map(column => `${heading(column)}: ${cell(column, shape.rows[0])}`).join(' · '), '');
    const headings = shape.columns.map(column => heading(column, scales.get(column.key)));
    const line = (cells: string[]) => (shape.kind === 'list' ? `- ${cells.join(' · ')}` : `| ${cells.join(' | ')} |`);
    body.push(...(shape.kind === 'list' ? [`每条：${headings.join(' · ')}`, ''] : [line(headings), line(headings.map(() => '---'))]));
    let used = 0;
    for (const row of shape.rows) {
      const before = cut;
      const text = line(shape.columns.map(column => cell(column, row)));
      if (rows.length > 0 && used + text.length > characters) {
        cut = before;
        break;
      }
      used += text.length;
      rows.push(row);
      body.push(text);
    }
  }

  const note = disclosure(table, shape, rows.length, cut, [...scales.values()].some(Boolean));
  const text = [
    ...(table.title ? [`## ${inline(table.title)}`, ''] : []),
    ...body,
    ...(note ? ['', `（${note}）`] : []),
  ].join('\n');
  return { text, shape, rows };
}

const describeColumn = ({ key, label, unit, type }: ColumnMeta) => ({ key, label, ...(unit && { unit }), ...(type && { type }) });
const project = (row: Row, columns: readonly ColumnMeta[]) => Object.fromEntries(columns.map(column => [column.key, row[column.key] ?? null]));

/**
 * The same selection with raw values. It follows the view on purpose: some
 * clients put structuredContent into the model context instead of the text.
 */
function structure(table: DataTable, { shape, rows }: Rendered) {
  return {
    ...(table.title && { title: table.title }),
    columns: shape.columns.map(describeColumn),
    rows: rows.map(row => project(row, shape.columns)),
    ...(shape.common.length && rows.length && { common: project(rows[0], shape.common) }),
    totalRows: Math.max(table.total ?? 0, table.rows.length),
    omittedColumns: [...shape.omitted, ...shape.empty].map(describeColumn),
  };
}

/** Layout follows the shape of the data and the requested view, never the client's name. */
export function renderTables(tables: readonly DataTable[], notes: readonly string[] = [], view: View = 'auto') {
  const budget = VIEWS[view];
  const rendered = tables.map(table => renderTable(table, budget, budget.characters / tables.length));
  return {
    text: [...rendered.map(item => item.text), ...(notes.length ? [notes.map(note => `- ${note}`).join('\n')] : [])].join('\n\n'),
    structuredContent: { view, tables: tables.map((table, index) => structure(table, rendered[index])), notes: [...notes] },
  };
}
