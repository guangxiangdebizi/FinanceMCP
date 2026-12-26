import type { TushareRow } from '../../providers/tushare/client.js';
import { column, day, fixed, grouped, record, table, type Column } from '../../providers/tushare/display.js';
import { MISSING, shown } from '../../providers/tushare/figures.js';
import { groupBy } from '../../providers/tushare/rows.js';
import { parseNumber } from '../../utils/units.js';

const PROVINCES_SHOWN = 10;

const EXCHANGES: Readonly<Record<string, string>> = { SSE: '上海证券交易所', SZSE: '深圳证券交易所', BSE: '北京证券交易所' };
const exchange = (value: unknown) => EXCHANGES[String(value)] ?? shown(value);

const location: Column = { title: '所在地区', cell: row => [row.province, row.city].filter(Boolean).join('/') || MISSING };

/** 注册资本的官方单位就是万元（doc_id=112），不换算。 */
const COMPANIES = [
  column('股票代码', 'ts_code'),
  column('公司全称', 'com_name'),
  column('交易所', 'exchange', exchange),
  column('法人代表', 'chairman'),
  column('总经理', 'manager'),
  column('董秘', 'secretary'),
  column('注册资本(万元)', 'reg_capital', value => fixed(value, 2)),
  column('注册日期', 'setup_date', day),
  location,
];

const DETAILS = [
  column('统一社会信用代码', 'com_id'),
  column('员工人数', 'employees', value => grouped(value)),
  column('公司网站', 'website'),
  column('联系邮箱', 'email'),
  column('办公地址', 'office'),
  column('主要业务及产品', 'main_business'),
  column('经营范围', 'business_scope'),
  column('公司介绍', 'introduction'),
];

function distribution(title: string, rows: readonly TushareRow[], nameOf: (row: TushareRow) => string, limit = Infinity): string {
  const groups = [...groupBy(rows, nameOf)].sort(([, a], [, b]) => b.length - a.length);
  const lines = groups.slice(0, limit).map(([name, members]) => `- ${name}: ${members.length}家 (${((members.length / rows.length) * 100).toFixed(1)}%)\n`);
  return `**${title}${groups.length > limit ? `（共${groups.length}个，仅显示前${limit}个）` : ''}：**\n${lines.join('')}\n`;
}

/** 平均、最高、最低，只用有值的公司，并写明有几家。0 在这两个字段里是“没有填”。 */
function spread(title: string, subject: string, rows: readonly TushareRow[], field: string, show: (value: number) => string): string {
  const values = rows.map(row => parseNumber(row[field])).filter(value => value !== undefined && value > 0) as number[];
  if (!values.length) return '';
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  return `**${title}：**\n- 平均${subject}: ${show(average)}\n- 最高${subject}: ${show(Math.max(...values))}\n`
    + `- 最低${subject}: ${show(Math.min(...values))}\n- 统计样本: ${values.length}家公司\n\n`;
}

function founded(rows: readonly TushareRow[]): string {
  const years = rows.map(row => parseNumber(String(row.setup_date ?? '').slice(0, 4))).filter(year => year !== undefined);
  if (!years.length) return '';
  return `**🗓️ 成立年代分析：**\n- 平均成立年份: ${Math.round(years.reduce((sum, year) => sum + year, 0) / years.length)}年\n`
    + `- 最早成立: ${Math.min(...years)}年\n- 最晚成立: ${Math.max(...years)}年\n- 统计样本: ${years.length}家公司\n\n`;
}

export function formatCompanyBasic(rows: readonly TushareRow[]): string {
  const list = `### 公司基础信息\n\n${table(COMPANIES, rows)}\n`;
  if (rows.length === 1) return `${list}### 📋 详细信息\n\n${record(DETAILS, rows[0])}\n`;
  return `${list}### 📊 统计分析（共 ${rows.length} 家）\n\n`
    + distribution('🏛️ 交易所分布', rows, row => exchange(row.exchange))
    + distribution('🗺️ 地区分布', rows, row => shown(row.province), PROVINCES_SHOWN)
    + spread('💰 注册资本分析', '注册资本', rows, 'reg_capital', value => `${value.toFixed(2)}万元`)
    + spread('👥 员工规模分析', '员工数', rows, 'employees', value => `${grouped(value, 0)}人`)
    + founded(rows);
}
