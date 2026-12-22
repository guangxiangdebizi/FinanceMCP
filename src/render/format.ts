import type { ColumnMeta } from '../providers/types.js';

const UNIT_LABELS: Readonly<Record<string, string>> = { share: '股', CNY: '元', HKD: '港元', USD: '美元' };
const SCALES = [{ factor: 1e8, label: '亿' }, { factor: 1e4, label: '万' }] as const;
const SCALE_FROM = 1e6;
/** Below this, two decimals would hide most of a value. */
const SMALLEST_SCALED = 0.1;

/** `column`: one factor, named in the heading. `cell`: magnitudes differ too much, so each cell names its own. */
export type Scale = { readonly per: 'column'; readonly factor: number; readonly label: string } | { readonly per: 'cell' };

export function isBlankCell(value: unknown): boolean {
  return value === null || value === undefined || value === '';
}

/** Only counts and amounts: a rate or an index level has no 万. One factor per column keeps values comparable. */
export function scaleFor(column: ColumnMeta, values: readonly unknown[]): Scale | undefined {
  if (column.type !== 'number' || (column.unit && !Object.hasOwn(UNIT_LABELS, column.unit))) return undefined;
  const sizes = values.filter((value): value is number => typeof value === 'number' && value !== 0).map(Math.abs);
  const largest = Math.max(0, ...sizes);
  const scale = SCALES.find(item => largest >= item.factor);
  if (largest < SCALE_FROM || !scale) return undefined;
  return Math.min(...sizes) / scale.factor < SMALLEST_SCALED ? { per: 'cell' } : { per: 'column', ...scale };
}

export function heading(column: ColumnMeta, scale?: Scale): string {
  const unit = column.unit && `${scale?.per === 'column' ? scale.label : ''}${UNIT_LABELS[column.unit] ?? column.unit}`;
  return inline(unit ? `${column.label}(${unit})` : column.label);
}

/** Makes any text safe inside one Markdown table cell or list item. */
export function inline(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\s*\r?\n\s*/g, ' ');
}

/** Binary noise such as -4.7999999999999545 goes; 13 significant digits keep amounts to the cent. */
function readable(value: number, unit?: string, scale?: Scale): string {
  if (scale?.per === 'column') return String(Number((value / scale.factor).toFixed(2)));
  const own = scale && SCALES.find(item => Math.abs(value) >= item.factor);
  if (own) return `${Number((value / own.factor).toFixed(2))}${own.label}`;
  return String(Number(unit === '%' ? value.toFixed(4) : value.toPrecision(13)));
}

/** `cut` tells the caller that text was shortened, so that it can say so. */
export function formatCell(value: unknown, limit: number, { unit, scale }: { unit?: string; scale?: Scale } = {}): { text: string; cut: boolean } {
  if (isBlankCell(value)) return { text: '-', cut: false };
  if (typeof value === 'number') return { text: readable(value, unit, scale), cut: false };
  const raw = value instanceof Date ? value.toISOString() : typeof value === 'object' ? JSON.stringify(value) : String(value);
  // Half an address is useless, so links are never shortened.
  if (/^https?:\/\/\S+$/.test(raw)) return { text: inline(raw), cut: false };
  const characters = [...raw];
  const cut = characters.length > limit;
  return { text: inline(cut ? `${characters.slice(0, limit).join('')}…` : raw), cut };
}
