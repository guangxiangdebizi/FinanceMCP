import { recordResult } from '../../../toolResult.js';
import { failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { callTushare, incompleteNotice, type TushareRow } from '../client.js';
import { column, day, record, table } from '../display.js';
import { shown } from '../figures.js';
import { newestFirst } from '../rows.js';

const GENDERS: Readonly<Record<string, string>> = { M: '男', F: '女' };
const gender = (value: unknown) => GENDERS[String(value)] ?? shown(value);

/**
 * 履历里写在“加入、任职于、曾任、在、、”后面的机构，如“加入银华基金”。
 * “任权益投资部基金经理”是职务，“在商业银行”是泛称，都不算。
 */
const EMPLOYER = /[于在任入盟职、](?!公募|私募|商业|基金|证券|银行|保险|信托|期货)((?:(?![于在任入盟职])[\u4e00-\u9fa5]){2,8}?(?:基金(?!经理)|证券|银行|保险|信托|期货|资产管理))/g;

export const employersIn = (resume: unknown): string[] => [...new Set([...String(resume ?? '').matchAll(EMPLOYER)].map(([, name]) => name))];

const known = (left: unknown, right: unknown) => Boolean(left && right);
const differ = (left: unknown, right: unknown) => known(left, right) && left !== right;
const contradict = (a: TushareRow, b: TushareRow) => differ(a.gender, b.gender) || differ(a.birth_year, b.birth_year);

/**
 * Many managers share a name. Two records belong to one person only if something
 * says so: the same fund, the same résumé, or an equal year of birth or employer
 * without a different degree. Equal gender, degree or nationality says nothing.
 */
function isSamePerson(a: TushareRow, b: TushareRow): boolean {
  if (contradict(a, b)) return false;
  if (a.ts_code === b.ts_code || (known(a.resume, b.resume) && a.resume === b.resume)) return true;
  if (differ(a.edu, b.edu)) return false;
  const other = employersIn(b.resume);
  return known(a.birth_year, b.birth_year) || employersIn(a.resume).some(name => other.includes(name));
}

/** A record joins every group it is linked to, unless that would put two contradicting records together. */
function people(rows: readonly TushareRow[]): TushareRow[][] {
  const groups = rows.reduce<TushareRow[][]>((earlier, row) => {
    let own = [row];
    const others: TushareRow[][] = [];
    for (const group of earlier) {
      const linked = group.some(member => isSamePerson(member, row));
      if (linked && !group.some(member => own.some(joined => contradict(member, joined)))) own = [...group, ...own];
      else others.push(group);
    }
    return [...others, own];
  }, []);
  return groups.sort((a, b) => rows.indexOf(a[0]) - rows.indexOf(b[0]));
}

/** Without a year of birth and a résumé a record cannot be attributed to anybody. */
const isAttributable = (row: TushareRow) => Boolean(row.birth_year || row.resume);

const longest = (rows: readonly TushareRow[], field: string) =>
  rows.map(row => String(row[field] ?? '')).reduce((best, text) => (text.length > best.length ? text : best), '');

const TERM = [column('基金代码', 'ts_code'), column('任职开始日期', 'begin_date', day)];

function funds(rows: readonly TushareRow[]): string {
  const serving = newestFirst(rows.filter(row => !row.end_date), 'begin_date');
  const past = newestFirst(rows.filter(row => row.end_date), 'end_date');
  const count = (terms: readonly TushareRow[]) => new Set(terms.map(row => row.ts_code)).size;
  let output = `### 基金管理概况\n\n- 管理基金总数: ${count(rows)} 只\n- 当前在任: ${count(serving)} 只\n- 历史管理: ${count(past)} 只\n\n`;
  if (serving.length) output += `### 当前在任基金 (${count(serving)}只)\n\n${table([...TERM, column('最新公告日期', 'ann_date', day)], serving)}\n`;
  if (past.length) output += `### 历史管理基金 (${count(past)}只)\n\n${table([...TERM, column('任职结束日期', 'end_date', day), column('公告日期', 'ann_date', day)], past)}\n`;
  return output;
}

function person(rows: readonly TushareRow[]): string {
  const facts = Object.fromEntries(['name', 'gender', 'birth_year', 'edu', 'nationality'].map(field => [field, rows.map(row => row[field]).find(Boolean)]));
  const resume = longest(rows, 'resume');
  return `### 个人基本信息\n\n${record([
    column('姓名', 'name'),
    column('性别', 'gender', gender),
    column('出生年份', 'birth_year'),
    column('学历', 'edu'),
    column('国籍', 'nationality'),
  ], facts)}${resume && `\n个人简历:\n${resume}\n`}\n${funds(rows)}`;
}

function unattributed(rows: readonly TushareRow[]): string {
  return `## 无法判断归属的记录\n\n这些记录没有出生年份和简历，不能确定是哪一位同名经理。\n\n${table([
    ...TERM,
    column('任职结束日期', 'end_date', value => (value ? day(value) : '在任')),
    column('性别', 'gender', gender),
    column('学历', 'edu'),
    column('公告日期', 'ann_date', day),
  ], rows)}\n`;
}

function formatManagers(rows: readonly TushareRow[]): string {
  const attributable = rows.filter(isAttributable);
  const persons = people(attributable);
  const rest = rows.filter(row => !isAttributable(row));
  const note = persons.length > 1
    ? `> 同名记录按基金、出生年份和任职机构归并，得到 ${persons.length} 位。同名者可能是不同的人；换过公司的同一位经理也可能分列两处，请对照简历。\n\n`
    : '';
  return note
    + persons.map((records, index) => `${persons.length > 1 ? `## ${index + 1}. 基金经理信息\n\n` : ''}${person(records)}`).join('---\n\n')
    + (rest.length ? unattributed(rest) : '');
}

export async function runFundManagerByName(args: { name: string; ann_date?: string }) {
  try {
    const name = args.name.trim();
    if (!name) throw invalidInput('请填写 name（基金经理姓名）');
    const announced = normalizeOptionalDate(args.ann_date, 'ann_date');
    const result = await callTushare(
      'fund_manager',
      { name, ...(announced && { ann_date: announced }) },
      'ts_code,ann_date,name,gender,birth_year,edu,nationality,begin_date,end_date,resume',
    );
    const body = result.data.length ? formatManagers(result.data) : '没有找到相关的基金经理信息。\n';
    return recordResult(`# 基金经理查询结果\n\n查询基金经理: ${name}\n\n${incompleteNotice(result, 'ann_date')}${body}`, result.data.length > 0);
  } catch (error) {
    return failed(error, {
      content: [{ type: 'text', text: `查询基金经理信息时发生错误: ${error instanceof Error ? error.message : String(error)}` }],
    });
  }
}
