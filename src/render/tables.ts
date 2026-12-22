import type { ColumnMeta, DataTable } from '../providers/types.js';

function cell(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'N/A';
  const text = value instanceof Date
    ? value.toISOString()
    : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\s*\r?\n\s*/g, ' ');
}

function heading(column: ColumnMeta): string {
  return cell(column.unit ? `${column.label}(${column.unit})` : column.label);
}

function renderTable(table: DataTable): string {
  const row = (cells: string[]) => `| ${cells.join(' | ')} |`;
  const lines = [
    ...(table.title ? [`## ${table.title}`, ''] : []),
    row(table.columns.map(heading)),
    row(table.columns.map(() => '---')),
    ...table.rows.map(item => row(table.columns.map(column => cell(item[column.key])))),
  ];
  if (table.total !== undefined && table.total > table.rows.length) {
    lines.push('', `共 ${table.total} 行，仅显示 ${table.rows.length} 行。`);
  }
  return lines.join('\n');
}

/** Minimal Markdown output: all columns, all rows. Adaptive layout belongs to #49. */
export function renderTables(tables: readonly DataTable[], notes: readonly string[] = []): string {
  return [
    ...tables.map(renderTable),
    ...(notes.length ? [notes.map(note => `- ${note}`).join('\n')] : []),
  ].join('\n\n');
}
