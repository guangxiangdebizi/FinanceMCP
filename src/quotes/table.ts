/** Markdown for one instrument's bars and the factors computed from them, newest first. */
import { buildFactorTable, type FactorTable } from '../factors/table.js';
import type { FactorPlan } from '../factors/request.js';
import type { ColumnMeta } from '../providers/types.js';
import { barsPerYear, isIntraday, sessionOf } from './sessions.js';
import { firstBarFrom } from './transform.js';
import { cachedValues } from './values.js';
import type { BarRequest, Bars } from './types.js';

export interface QuoteColumn {
  readonly label: string;
  /** Text for the bar at this position, oldest first. */
  cell(index: number): string;
}

export const ADJUST_LABELS = { none: '未复权', qfq: '前复权', hfq: '后复权' } as const;
export const TIMEFRAME_LABELS: Readonly<Record<string, string>> = { daily: '日线', weekly: '周线', monthly: '月线' };

/** Writes 0.00000317 as it is, not as 3.17e-6, and hides the noise of binary fractions. */
export function plainNumber(value: number, decimals = 10): string {
  if (!Number.isFinite(value)) return 'N/A';
  const text = value.toFixed(decimals);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

export function numberColumn(label: string, values: ArrayLike<number> | undefined, decimals?: number): QuoteColumn {
  return { label, cell: index => plainNumber(values?.[index] ?? NaN, decimals) };
}

/** `start` is the first day shown, `quotes` the prices as the source wrote them. */
export function factorsOf(
  plan: FactorPlan, bars: Bars, { market, timeframe }: Pick<BarRequest, 'market' | 'timeframe'>, start: string, quotes?: readonly unknown[],
): Promise<FactorTable> {
  const index = Math.min(firstBarFrom(bars.times, start), bars.times.length - 1);
  return buildFactorTable(plan, {
    fields: bars.fields, year: barsPerYear(market, timeframe), lot: sessionOf(market).lot, units: bars.units, quotes,
    first: { index, date: shownTime(bars.times[index]) },
  }, cachedValues);
}

/** The factor columns of a structured table; their keys are f0, f1 ... */
export function factorMeta({ headers, textual }: FactorTable): ColumnMeta[] {
  return headers.map((label, slot) => ({ key: `f${slot}`, label, type: textual[slot] ? 'string' : 'number', requested: true }));
}

/** 20261226 or 2026-12-26 10:30:00 */
export function shownTime(time: string): string {
  if (time.length === 8) return time;
  return `${time.slice(0, 4)}-${time.slice(4, 6)}-${time.slice(6, 8)} ${time.slice(8, 10)}:${time.slice(10, 12)}:${time.slice(12, 14)}`;
}

/** What a reader has to know before using the numbers. */
export function barNotices(bars: Bars, timeframe: BarRequest['timeframe']): string {
  const newest = bars.times[bars.times.length - 1];
  const name = isIntraday(timeframe) ? 'K线' : TIMEFRAME_LABELS[timeframe];
  const unfinished = bars.live && (timeframe === 'weekly' || timeframe === 'monthly'
    ? `最后一根${name}只算到 ${newest}，还不完整，收盘价、成交量和指标不是最终值`
    : `${shownTime(newest)} 这根${name}还没走完，收盘价、成交量和指标都会变`);
  return [...bars.notes, unfinished].filter(Boolean).map(note => `> ${note}\n`).join('') + (bars.notes.length > 0 || unfinished ? '\n' : '');
}

/** Bars before `start` were only needed to warm the factors up. */
export function quoteTable(bars: Bars, columns: readonly QuoteColumn[], start: string, factors: FactorTable): { text: string; count: number } {
  const first = firstBarFrom(bars.times, start);
  const newest = bars.times.length - 1;
  const lines = [
    `| ${[...columns.map(column => column.label), ...factors.headers].join(' | ')} |`,
    `|${[...columns, ...factors.headers].map(() => '--------').join('|')}|`,
  ];
  for (let index = newest; index >= first; index -= 1) {
    lines.push(`| ${[...columns.map(column => column.cell(index)), ...factors.cells(newest - index)].join(' | ')} |`);
  }
  return { text: `${lines.join('\n')}\n`, count: newest - first + 1 };
}
