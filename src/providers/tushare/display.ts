/** How the text tools of this source write figures, dates and tables. A missing value is N/A, never 0. */
import { describeFailure } from '../../utils/failure.js';
import { convertUnit, parseNumber, type Unit } from '../../utils/units.js';
import type { TushareRow } from './client.js';
import { MISSING, shown, sumOf } from './figures.js';

export const isMissing = (value: unknown): boolean => value === null || value === undefined || value === '';

/** 17,989,500.25 */
export function grouped(value: unknown, digits = 2): string {
  return parseNumber(value)?.toLocaleString('zh-CN', { maximumFractionDigits: digits }) ?? MISSING;
}

export function fixed(value: unknown, digits: number, unit = ''): string {
  const number = parseNumber(value);
  return number === undefined ? MISSING : `${number.toFixed(digits)}${unit}`;
}

/** Prices, net values and indicators of funds move in steps of 0.001 or less, so no decimal is cut. */
export function precise(value: unknown): string {
  const number = parseNumber(value);
  return number === undefined ? MISSING : number.toFixed(Math.max(4, String(number).split('.')[1]?.length ?? 0));
}

const converted = (from: Unit, to: Unit) => (value: unknown): string => {
  const number = parseNumber(value);
  return number === undefined ? MISSING : grouped(convertUnit(number, from, to));
};
export const yuanInWan = converted('元', '万元');
export const sharesInWan = converted('股', '万股');

/** 1234567890 → 12.35亿, using the largest step that fits. The caller prints the base unit itself. */
export function short(value: unknown, base: Unit, steps: readonly Unit[]): string {
  const number = parseNumber(value);
  if (number === undefined) return MISSING;
  const step = steps.find(unit => Math.abs(convertUnit(number, base, unit)) >= 1);
  return step ? `${convertUnit(number, base, step).toFixed(2)}${step.slice(0, -1)}` : grouped(number);
}
export const shortMoney = (value: unknown) => short(value, '元', ['亿元', '万元']);
export const shortShares = (value: unknown) => short(value, '股', ['亿股', '万股']);

/** 20241231 → 2024-12-31. Anything else is passed on as it came. */
export function day(value: unknown): string {
  const text = shown(value);
  return /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}` : text;
}

/** A total that names the rows it leaves out, so that a part never passes for the whole. */
export function knownTotal(values: readonly unknown[], show: (value: number) => string): string {
  const sum = sumOf(values);
  if (sum === undefined) return MISSING;
  const missing = values.filter(value => parseNumber(value) === undefined).length;
  return `${show(sum)}${missing ? `（另有 ${missing} 条没有数值，未计入）` : ''}`;
}

/** Why one part of an answer is missing, in words that are safe to show. */
export const reasonOf = (error: unknown): string => describeFailure(error)?.reason ?? '调用失败';

export interface Column {
  readonly title: string;
  readonly cell: (row: TushareRow) => string;
}

export function column(title: string, field: string, show: (value: unknown) => string = value => shown(value)): Column {
  return { title, cell: row => show(row[field]) };
}

/** A line break or a bar inside a cell would break the table. */
const escaped = (text: string) => text.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|');

export function table(columns: readonly Column[], rows: readonly TushareRow[]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |\n`;
  return line(columns.map(({ title }) => title))
    + `|${columns.map(() => '---').join('|')}|\n`
    + rows.map(row => line(columns.map(({ cell }) => escaped(cell(row))))).join('');
}

/** One row as a list. Fields without a value are named in one line instead of vanishing. */
export function record(columns: readonly Column[], row: TushareRow, bullet = '- '): string {
  const cells = columns.map(({ title, cell }) => ({ title, text: cell(row) }));
  const empty = cells.filter(({ text }) => text === MISSING).map(({ title }) => title);
  return cells.filter(({ text }) => text !== MISSING).map(({ title, text }) => `${bullet}${title}: ${text}\n`).join('')
    + (empty.length ? `${bullet}没有数据: ${empty.join('、')}\n` : '');
}
