/** Tables of one A-share statement: a row per report, a column per figure. */
import type { TushareRow } from '../../providers/tushare/client.js';
import { column, fixed, isMissing, sharesInWan, table, yuanInWan, type Column } from '../../providers/tushare/display.js';
import { shown } from '../../providers/tushare/figures.js';
import { parseNumber } from '../../utils/units.js';
import type { Sections } from './statementFields.js';

export interface Statement {
  readonly sections: Sections;
  /** The figures of the short version. */
  readonly basic: readonly string[];
}

type Show = (value: unknown) => string;

/** Requested with every statement. update_flag tells the current version of a report from older ones. */
const REPORT_FIELDS = ['ts_code', 'ann_date', 'f_ann_date', 'end_date', 'report_type', 'comp_type', 'update_flag'];
const COLUMNS_PER_TABLE = 8;

export const fieldsOf = (sections: Sections): string[] => Object.values(sections).flatMap(Object.keys);
export const basicFields = ({ basic }: Statement): string => [...REPORT_FIELDS, ...basic].join();
export const allFields = ({ sections }: Statement): string => [...REPORT_FIELDS, ...fieldsOf(sections)].join();
export const hasStatementFigure = (fields: string, row: TushareRow) =>
  fields.split(',').some(field => !REPORT_FIELDS.includes(field) && parseNumber(row[field]) !== undefined);

/** Figures that are no yuan amount. All others are shown in 万元. */
const OTHER_UNITS: Readonly<Record<string, Show>> = {
  total_share: sharesInWan,
  basic_eps: value => fixed(value, 4),
  diluted_eps: value => fixed(value, 4),
};
const statementFigure = (field: string): Show => OTHER_UNITS[field] ?? yuanInWan;

const PERIOD = column('报告期', 'end_date');
/** The date a range filters by, so a reader sees why a report is in the answer. */
const ANNOUNCED: Column = { title: '公告日期', cell: row => shown(row.f_ann_date ?? row.ann_date) };

const REPORT_TYPES: Readonly<Record<string, string>> = {
  1: '合并报表', 2: '单季合并', 3: '调整单季合并表', 4: '调整合并报表', 5: '调整前合并报表', 6: '母公司报表',
  7: '母公司单季表', 8: '母公司调整单季表', 9: '母公司调整表', 10: '母公司调整前报表', 11: '母公司调整前合并报表', 12: '母公司调整前报表',
};
const COMPANY_TYPES: Readonly<Record<string, string>> = { 1: '一般工商业', 2: '银行', 3: '保险', 4: '证券', 7: '多元金融' };

function named(rows: readonly TushareRow[], field: string, title: string, names: Readonly<Record<string, string>>): string[] {
  const codes = [...new Set(rows.map(row => row[field]).filter(code => !isMissing(code)))];
  return codes.length ? [`${title}：${codes.map(code => names[code] ?? `类型${code}`).join('、')}`] : [];
}

const footnote = (rows: readonly TushareRow[]) => [
  '单位：万元',
  ...named(rows, 'report_type', '报告类型', REPORT_TYPES),
  ...named(rows, 'comp_type', '公司类型', COMPANY_TYPES),
].join('，');

export function basicTable({ sections, basic }: Statement, rows: readonly TushareRow[]): string {
  const titles: Record<string, string> = Object.assign({}, ...Object.values(sections));
  const figures = basic.map(field => column(titles[field], field, statementFigure(field)));
  return `${table([PERIOD, ...figures, ANNOUNCED], rows)}\n**💡 说明：** ${footnote(rows)}\n\n`;
}

/** Every section with the figures at least one report has. Zero is a figure, only missing ones are left out and counted. */
export function sectionTables(sections: Sections, rows: readonly TushareRow[], figure: (section: string, field: string) => Show): string {
  let output = '';
  let empty = 0;
  let lead = [PERIOD, ANNOUNCED];
  for (const [section, titles] of Object.entries(sections)) {
    const held = Object.keys(titles).filter(field => rows.some(row => !isMissing(row[field])));
    empty += Object.keys(titles).length - held.length;
    if (held.length) output += `### ${section}\n\n`;
    for (let start = 0; start < held.length; start += COLUMNS_PER_TABLE) {
      const group = held.slice(start, start + COLUMNS_PER_TABLE);
      output += `${table([...lead, ...group.map(field => column(titles[field], field, figure(section, field)))], rows)}\n`;
      lead = [PERIOD];
    }
  }
  // Reports without a single figure still say which reports they are
  if (lead.length > 1) output += `${table(lead, rows)}\n`;
  return `${output}**📊 数据统计：**\n- 报告期数量：${rows.length}\n- 没有数据的项目：${empty} 项，未列出（披露为 0 的照常列出）\n\n`;
}

export function fullTables({ sections }: Statement, rows: readonly TushareRow[]): string {
  return `${sectionTables(sections, rows, (_section, field) => statementFigure(field))}**💡 说明：** ${footnote(rows)}\n\n`;
}
