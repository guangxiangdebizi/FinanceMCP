/** Computes a plan for one instrument and lays it out as table columns, with the notes a reader needs. */
import { fieldsOf } from './compile.js';
import type { FactorDefinition, Unit } from './definition.js';
import { evaluateAsync, type Instrument } from './evaluate.js';
import { FIELD_LABELS } from './fields.js';
import type { Series } from './kernels.js';
import type { FactorColumn, FactorItem, FactorPlan } from './request.js';

export interface PriceHistory {
  /** Oldest first, one entry per field the source has. Volume in single units, turnover in the quote currency. */
  readonly fields: Readonly<Record<string, ArrayLike<number> | undefined>>;
  /** Bars in a year, to annualise. */
  readonly year: number;
  /** Shares in one 手; 1 where volume is not counted in lots. */
  readonly lot?: number;
  /** Prices as the source printed them, so an average is not shown with fewer decimals than a quote. */
  readonly quotes?: readonly unknown[];
  /** What one unit of volume and one of turnover are called, e.g. 股 and 元. */
  readonly units?: { readonly volume: string; readonly amount: string };
  /** Position and date of the first bar that is shown. Running totals start there, so they do not depend on what else was asked for. */
  readonly first?: { readonly index: number; readonly date: string };
}

export interface FactorTable {
  readonly headers: readonly string[];
  /** Whether each column holds words instead of numbers. */
  readonly textual: readonly boolean[];
  /** Formatted cells for one row. Row 0 is the newest bar. */
  cells(row: number): string[];
  /** The same as values: rounded numbers, words, or null. */
  values(row: number): (number | string | null)[];
  /** Markdown section that states the parameters and definitions used; empty without factors. */
  readonly legend: string;
}

/** Whole numbers show none, amounts of money and shares are too large for any. */
const FIXED_DECIMALS: Readonly<Partial<Record<Unit, number>>> = { percent: 2, score: 2, volume: 0, amount: 0, count: 0 };

/** Decimals that leave this many significant digits. */
function significant(size: number, digits: number): number {
  return size > 0 ? Math.min(12, Math.max(0, digits - 1 - Math.floor(Math.log10(size)))) : 0;
}

function median(values: readonly number[]): number {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

/** 49907.10000000 is quoted to one decimal. */
function quotedDecimals(quotes: readonly unknown[]): number {
  return Math.max(0, ...quotes.slice(-20).map(quote => {
    const fraction = /^-?\d+\.(\d+)$/.exec(typeof quote === 'number' ? quote.toFixed(8) : String(quote))?.[1] ?? '';
    return fraction.replace(/0+$/, '').length;
  }));
}

/** The same column always gets the same number of decimals, so it can be read downwards. */
export function decimalsOf(unit: Unit, values: Series, price: number, quotes: readonly unknown[] = []): number {
  const fixed = FIXED_DECIMALS[unit];
  if (fixed !== undefined) return fixed;
  if (unit === 'price') return Math.max(2, quotedDecimals(quotes), significant(price, 4));
  const sizes = Array.from(values.subarray(-250), Math.abs).filter(value => value > 0);
  if (unit === 'number' && sizes.every(Number.isInteger)) return 0;
  return Math.max(unit === 'number' ? 0 : 4, significant(median(sizes), unit === 'number' ? 6 : 3));
}

const heading = (label: string, unit: Unit) => (unit === 'percent' ? `${label}%` : label);

/** One line per factor; several sets of parameters of the same factor share it. */
function explanations(items: readonly FactorItem[]): string[] {
  const names = new Map<FactorDefinition | string, string[]>();
  for (const { factor, name } of items) names.set(factor ?? name, [...names.get(factor ?? name) ?? [], name]);
  return [...names].map(([key, shown]) => `- **${shown.join(' ')}**${typeof key === 'string' ? '' : ` ${key.title}：${key.note}`}`);
}

const historyOf = (item: FactorItem) => Math.max(0, ...item.columns.map(column => column.node.history));

function remarks(items: readonly FactorItem[], length: number, { units, first }: PriceHistory): string[] {
  const named = (matches: (item: FactorItem) => boolean) => items.filter(matches).map(item => item.name).join('、');
  const short = named(item => !item.cumulative && historyOf(item) >= length);
  const cumulative = named(item => item.cumulative);
  const repainting = named(item => item.repaints);
  const uses = (unit: Unit) => items.some(item => item.columns.some(column => column.unit === unit));
  const lines: (string | false | undefined)[] = [
    short && `- 历史K线不足（如新上市），${short} 尚未收敛，与其他软件可能有差异`,
    cumulative && `- ${cumulative} 从${first ? ` ${first.date} ` : '第一根K线'}开始累计，只看升降，不和其他软件比数值`,
    repainting && `- ${repainting} 最近的值会随新K线改变，不能用来回测`,
    units && uses('volume') && `- 量类指标单位：${units.volume}`,
    units && uses('amount') && `- 额类指标单位：${units.amount}`,
  ];
  return lines.filter((line): line is string => Boolean(line));
}

export async function buildFactorTable(plan: FactorPlan, history: PriceHistory, run = evaluateAsync): Promise<FactorTable> {
  const length = history.fields.close?.length ?? 0;
  const constant = (value: number) => new Float64Array(length).fill(value);
  const fields = new Map<string, Series>([['year', constant(history.year)], ['lot', constant(history.lot ?? 1)]]);
  for (const [name, values] of Object.entries(history.fields)) {
    // A source that has the column but no value in it does not have the data.
    if (values && Array.prototype.some.call(values, Number.isFinite)) fields.set(name, Float64Array.from(values));
  }
  const missing = (item: FactorItem) => [...fieldsOf(item.columns.map(column => column.node))].filter(name => !fields.has(name));
  const usable = plan.items.filter(item => !item.needsUniverse && missing(item).length === 0);
  const price = Array.from(fields.get('close') ?? []).findLast(Number.isFinite) ?? NaN;
  const compute = async (items: readonly FactorItem[], from: number): Promise<Map<FactorColumn, Series>> => {
    const instrument: Instrument = { length: length - from, field: name => fields.get(name)?.subarray(from) };
    const wanted = items.flatMap(item => item.columns);
    const results = await run(wanted.map(column => column.node), { instruments: [instrument] });
    return new Map(wanted.map((column, index) => [column, results[index][0]]));
  };
  const values = await compute(usable.filter(item => !item.cumulative), 0);
  for (const item of usable.filter(({ cumulative }) => cumulative)) {
    (await compute([item], Math.max(0, (history.first?.index ?? 0) - historyOf(item)))).forEach((series, column) => values.set(column, series));
  }
  const columns = usable.flatMap(item => item.columns.map(column => {
    const series = values.get(column)!;
    const words = item.factor?.text?.(Object.fromEntries(fields));
    return { header: heading(column.label, column.unit), series, words, decimals: decimalsOf(column.unit, series, price, history.quotes) };
  }));
  const absent = plan.items.filter(item => !usable.includes(item)).map(item => `- **${item.name}** 没有计算：${item.needsUniverse
    ? '要把多只标的放在一起排名，请用 data_api_call 调 factors.compute 并给出多个代码'
    : `需要${missing(item).map(name => FIELD_LABELS[name] ?? name).join('、')}，当前数据源没有`}`);
  const notes = [...explanations(usable), ...remarks(usable, length, history), ...absent];
  const at = <T>(read: (column: typeof columns[number], value: number) => T) => (row: number) => columns.map(column => read(column, column.series[column.series.length - 1 - row]));
  const wordsAt = (row: number) => columns.map(({ words }) => words?.[words.length - 1 - row]);
  const [text, number] = [
    at(({ decimals }, value) => (Number.isFinite(value) ? value.toFixed(decimals) : 'N/A')),
    at(({ decimals }, value) => (Number.isFinite(value) ? Number(value.toFixed(decimals)) : null)),
  ];
  return {
    headers: columns.map(column => column.header),
    textual: columns.map(column => column.words !== undefined),
    cells: row => {
      const cells = text(row);
      return wordsAt(row).map((words, index) => (words === undefined ? cells[index] : words || '-'));
    },
    values: row => {
      const cells = number(row);
      return wordsAt(row).map((words, index) => (words === undefined ? cells[index] : words || null));
    },
    legend: notes.length === 0 ? '' : `\n\n## 📊 技术指标说明\n${notes.map(note => `${note}\n`).join('')}`,
  };
}
