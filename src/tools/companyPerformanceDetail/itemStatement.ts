/**
 * Hong Kong and US statements arrive as one row per line item. This renders all
 * six of them; the layouts in companyPerformanceDetail_hk and _us only say which
 * item belongs where. An item no layout knows is listed too, never dropped.
 */
import type { TushareRow } from '../../providers/tushare/client.js';
import { column, fixed, isMissing, short, table } from '../../providers/tushare/display.js';
import { MISSING, shown } from '../../providers/tushare/figures.js';
import { groupBy } from '../../providers/tushare/rows.js';
import { parseNumber, type Unit } from '../../utils/units.js';

export interface Market {
  readonly name: string;
  readonly currency: string;
  /** Written in front of an amount. */
  readonly sign: string;
  readonly money: readonly Unit[];
  readonly shares: readonly Unit[];
}

export const HONG_KONG: Market = {
  name: '港股', currency: '人民币', sign: '', money: ['万亿元', '亿元', '万元'], shares: ['亿股', '万股'],
};
export const UNITED_STATES: Market = {
  name: '美股', currency: '美元', sign: '$',
  money: ['万亿元', '十亿元', '百万元', '千元'], shares: ['十亿股', '百万股', '千股'],
};

export type KeyFigure = readonly [title: string, text: string | undefined];

export interface Layout {
  readonly title: string;
  /** Section of an item and the remark behind it, first match wins. Items without a match go to the last section. */
  readonly sections: ReadonlyArray<{ readonly heading?: string; readonly remark: string }>;
  readonly sectionOf: (item: string) => number;
  readonly remarkOf?: (item: string) => string;
  /** Items in reading order; the others follow as they came. */
  readonly order?: readonly string[];
  readonly figures: (items: ItemReader, market: Market) => readonly KeyFigure[];
  /** Adds a table that puts the reports side by side. */
  readonly compared?: boolean;
}

/** Amount, share count or per-share figure, told apart by the item's name. */
export function amount(item: string, value: unknown, { sign, money, shares }: Market): string {
  if (isMissing(value)) return MISSING;
  if (item.includes('股数')) return `${short(value, '股', shares)} 股`;
  return `${sign}${item.includes('每股') ? fixed(value, 4) : short(value, '元', money)}`;
}

/** Line items of one report. Names are matched exactly: "总权益及总负债" is not "总负债". */
export class ItemReader {
  private readonly values: ReadonlyMap<string, number>;

  constructor(rows: readonly TushareRow[]) {
    this.values = new Map(rows.flatMap(row => {
      const value = parseNumber(row.ind_value);
      return value === undefined ? [] : [[String(row.ind_name), value] as const];
    }));
  }

  /** The first of the names that is reported, with its value. */
  first(...names: readonly string[]): { readonly name: string; readonly value: number } | undefined {
    const name = names.find(candidate => this.values.has(candidate));
    return name === undefined ? undefined : { name, value: this.values.get(name)! };
  }

  value(...names: readonly string[]): number | undefined {
    return this.first(...names)?.value;
  }
}

/** Part of a whole in percent; undefined without a basis. */
export function percentOf(part: number | undefined, whole: number | undefined): string | undefined {
  return part === undefined || !whole ? undefined : `${((part / whole) * 100).toFixed(2)}%`;
}

export interface Period {
  readonly title: string;
  readonly end: string;
  /** Statements accumulate over the fiscal year, so only reports of equal length can be compared. */
  readonly length: string;
}

/**
 * The fiscal year of many issuers is not the calendar year: 31 December is the
 * end of nine months for 09988.HK. So a report is named by its last day and by
 * the type the source gives, never by the calendar.
 */
export function periodOf(row: TushareRow, type: unknown = row.report_type): Period {
  const end = String(row.end_date ?? '');
  const date = /^\d{8}$/.test(end) ? `截至${end.slice(0, 4)}-${end.slice(4, 6)}-${end.slice(6)}` : shown(row.end_date);
  const length = row.ind_type ? `${row.ind_type} ${row.date_type ?? row.report_type ?? ''}` : end.slice(4);
  return { title: [date, type].filter(Boolean).join(' '), end, length };
}

export const TREND_NOTE = '变化趋势只比较累计月数相同的报告期，取其中最早和最近两期，相差不到 10% 算平稳。';

/** Values are ordered from the oldest report to the newest. */
export function trend(periods: readonly Period[], values: readonly (number | undefined)[]): string {
  const latest = periods[periods.length - 1];
  const comparable = values.filter((value, index) => value !== undefined && periods[index].length === latest.length) as number[];
  if (values[values.length - 1] === undefined || comparable.length < 2) return '— 无同期可比';
  const [first, last] = [comparable[0], comparable[comparable.length - 1]];
  // A ratio to zero or to a loss means nothing, the direction still does.
  const [up, down] = first > 0 ? [last > first * 1.1, last < first * 0.9] : [last > first, last < first];
  return up ? '📈 上升' : down ? '📉 下降' : '➡️ 平稳';
}

export function comparison(
  title: string,
  periods: readonly Period[],
  lines: ReadonlyArray<{ readonly name: string; readonly values: readonly (number | undefined)[]; readonly show: (value: number) => string }>,
): string {
  const columns = [
    column(title, 'name', name => `**${name}**`),
    ...periods.map((period, index) => ({ title: period.title, cell: (row: TushareRow) => row.cells[index] })),
    column('变化趋势', 'trend'),
  ];
  const rows = lines.map(({ name, values, show }) => ({
    name, cells: values.map(value => (value === undefined ? MISSING : show(value))), trend: trend(periods, values),
  }));
  return `## 📊 多期对比分析\n\n${table(columns, rows)}\n${TREND_NOTE}\n\n`;
}

const inOrder = (order: readonly string[]) => (a: TushareRow, b: TushareRow) => {
  const [left, right] = [a, b].map(row => order.indexOf(row.ind_name)).map(index => (index < 0 ? order.length : index));
  return left - right;
};

const answer = (text: string) => ({ content: [{ type: 'text', text }] });

export function itemStatement(market: Market, layout: Layout, rows: readonly TushareRow[], code: string) {
  const sorted = [...rows].sort(inOrder(layout.order ?? []));
  const reports = [...groupBy(sorted, row => `${row.end_date}|${row.report_type ?? ''}`).values()]
    .map(items => ({ period: periodOf(items[0]), items, reader: new ItemReader(items) }))
    .sort((a, b) => a.period.end.localeCompare(b.period.end));

  let text = `# ${rows[0].name || code} (${code}) ${market.name}${layout.title}数据\n\n`;
  for (const { period, items, reader } of reports) {
    text += `## 📊 ${period.title} ${layout.title}\n\n`;
    layout.sections.forEach(({ heading, remark }, index) => {
      const own = items.filter(row => layout.sectionOf(row.ind_name) === index);
      if (!own.length) return;
      text += `${heading ? `### ${heading}\n\n` : ''}${table([
        column('科目', 'ind_name', name => `**${name}**`),
        { title: `金额(${market.currency})`, cell: row => amount(row.ind_name, row.ind_value, market) },
        { title: '备注', cell: row => layout.remarkOf?.(row.ind_name) ?? remark },
      ], own)}\n`;
    });
    const figures = layout.figures(reader, market).filter(([, value]) => value !== undefined);
    if (figures.length) text += `### 📈 ${period.title} 关键指标\n\n${figures.map(([title, value]) => `- **${title}**: ${value}\n`).join('')}\n`;
    text += '---\n\n';
  }

  if (layout.compared && reports.length > 1) {
    const names = [...new Set(sorted.map(row => String(row.ind_name)))];
    text += comparison('科目', reports.map(({ period }) => period), names.map(name => ({
      name, values: reports.map(({ reader }) => reader.value(name)), show: value => amount(name, value, market),
    })));
  }
  return answer(`${text}## 📋 数据说明\n\n- **数据来源**: Tushare${market.name}财务数据\n- **货币单位**: ${market.currency}\n- **数据条数**: ${rows.length} 条\n`);
}
