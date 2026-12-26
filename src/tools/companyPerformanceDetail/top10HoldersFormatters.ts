import type { TushareRow } from '../../providers/tushare/client.js';
import { column, day, fixed, isMissing, knownTotal, shortShares, table, type Column } from '../../providers/tushare/display.js';
import { MISSING, shown } from '../../providers/tushare/figures.js';
import { groupBy, newestFirst } from '../../providers/tushare/rows.js';
import { parseNumber } from '../../utils/units.js';

interface HolderList {
  readonly name: string;
  readonly icon: string;
  readonly ratios: Readonly<Record<string, string>>;
  /** 持股变动为空的含义。官方只为流通股东写明“空值表示新进”（doc_id=62）。 */
  readonly missingChange: string;
}

const shares = (value: unknown) => (isMissing(value) ? MISSING : `${shortShares(value)} 股`);

function change(missing: string): (value: unknown) => string {
  return value => {
    const number = parseNumber(value);
    if (number === undefined) return missing;
    return number === 0 ? '无变动' : `${number > 0 ? '+' : ''}${shares(number)}`;
  };
}

function holderList({ name, icon, ratios, missingChange }: HolderList, rows: readonly TushareRow[]): string {
  const rank: Column = { title: '排名', cell: row => String(row.rank) };
  const columns = [
    rank,
    column('股东名称', 'holder_name'),
    column('持股数量', 'hold_amount', shares),
    ...Object.entries(ratios).map(([field, title]) => column(`${title}(%)`, field, value => fixed(value, 4))),
    column('持股变动', 'hold_change', change(missingChange)),
    column('股东类型', 'holder_type'),
    column('公告日期', 'ann_date', day),
  ];
  const periods = groupBy(newestFirst(rows, 'end_date'), row => shown(row.end_date));
  let output = '';
  for (const [period, holders] of periods) {
    const ranked = [...holders]
      .sort((a, b) => (parseNumber(b.hold_amount) ?? -1) - (parseNumber(a.hold_amount) ?? -1))
      .map((row, index) => ({ ...row, rank: index + 1 }));
    output += `### ${icon} 报告期: ${day(period)}\n\n**汇总信息:**\n`
      + `- ${name}持股总数: ${knownTotal(holders.map(row => row.hold_amount), shares)}\n`
      + Object.entries(ratios).map(([field, title]) => `- ${title}: ${knownTotal(holders.map(row => row[field]), total => fixed(total, 2, '%'))}\n`).join('')
      + `- 股东数量: ${holders.length} 个\n\n${table(columns, ranked)}\n`;
  }
  const types = [...new Set(rows.map(row => row.holder_type).filter(Boolean))];
  return `${output}### 📈 整体统计\n\n- **涉及股东**: ${new Set(rows.map(row => row.holder_name)).size} 个\n`
    + `- **股东类型**: ${types.join(', ') || MISSING}\n- **报告期数**: ${periods.size} 期\n\n`;
}

export const formatTop10Holders = (rows: readonly TushareRow[]) => holderList({
  name: '前十大股东', icon: '📊', ratios: { hold_ratio: '持股比例' }, missingChange: '新进或未披露',
}, rows);

export const formatTop10FloatHolders = (rows: readonly TushareRow[]) => holderList({
  name: '前十大流通股东', icon: '🌊', ratios: { hold_ratio: '占总股本比例', hold_float_ratio: '占流通股本比例' }, missingChange: '新进',
}, rows);
