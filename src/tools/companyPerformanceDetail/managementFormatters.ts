import type { TushareRow } from '../../providers/tushare/client.js';
import { column, table } from '../../providers/tushare/display.js';
import { shown } from '../../providers/tushare/figures.js';
import { groupBy } from '../../providers/tushare/rows.js';

const GENDERS: Readonly<Record<string, string>> = { M: '男', F: '女' };
const gender = (value: unknown) => GENDERS[String(value)] ?? shown(value);

/** 接口按“职务 × 任期”给记录，一个人会有多条，统计要按人算。 */
function people(rows: readonly TushareRow[]): TushareRow[][] {
  return [...groupBy(rows, row => `${row.name}|${row.birthday}`).values()];
}

function distribution(title: string, persons: readonly TushareRow[][], valueOf: (records: TushareRow[]) => string): string {
  const groups = [...groupBy(persons.map(records => ({ value: valueOf(records) })), row => row.value)].sort(([, a], [, b]) => b.length - a.length);
  return `**${title}：**\n${groups.map(([value, members]) => `- ${value}: ${members.length}人 (${((members.length / persons.length) * 100).toFixed(1)}%)\n`).join('')}\n`;
}

function posts(rows: readonly TushareRow[]): string {
  const groups = [...groupBy(rows, row => shown(row.lev))].map(([level, records]) => [level, people(records).length] as const);
  return `**🏢 岗位类别分布（一人可兼多类）：**\n${groups.sort(([, a], [, b]) => b - a).map(([level, count]) => `- ${level}: ${count}人\n`).join('')}\n`;
}

/** 不同职务的记录里学历、国籍可能只填了一条，取第一条有值的。 */
const first = (records: readonly TushareRow[], field: string) => records.map(record => record[field]).find(Boolean);

function ageStatistics(persons: readonly TushareRow[][]): string {
  const year = new Date().getFullYear();
  const ages = persons
    .map(records => /^(?:19|20)\d\d/.exec(String(first(records, 'birthday') ?? ''))?.[0])
    .filter(born => born !== undefined)
    .map(born => year - Number(born));
  if (!ages.length) return '';
  return `**🎂 年龄分析：**\n- 平均年龄: ${(ages.reduce((sum, age) => sum + age, 0) / ages.length).toFixed(1)}岁\n`
    + `- 年龄范围: ${Math.min(...ages)}-${Math.max(...ages)}岁\n- 统计样本: ${ages.length}人\n\n`;
}

export function formatManagement(rows: readonly TushareRow[]): string {
  const persons = people(rows);
  return `### 管理层人员列表\n\n${table([
    column('公告日期', 'ann_date'),
    column('姓名', 'name'),
    column('性别', 'gender', gender),
    column('岗位类别', 'lev'),
    column('职务', 'title'),
    column('学历', 'edu'),
    column('国籍', 'national'),
    column('出生年月', 'birthday'),
    column('上任日期', 'begin_date'),
    column('离任日期', 'end_date', value => (value ? shown(value) : '在任')),
  ], rows)}\n### 📊 管理层统计分析\n\n共 ${persons.length} 人、${rows.length} 条任职记录。以下按人统计，任一职务没有离任日期就算在任。\n\n`
    + distribution('💼 任职状态', persons, records => (records.some(record => !record.end_date) ? '在任' : '离任'))
    + distribution('👥 性别分布', persons, records => gender(first(records, 'gender')))
    + posts(rows)
    + distribution('🎓 学历分布', persons, records => shown(first(records, 'edu')))
    + distribution('🌍 国籍分布', persons, records => shown(first(records, 'national')))
    + ageStatistics(persons);
}
