import type { TushareRow } from '../../providers/tushare/client.js';
import { column, day, fixed, knownTotal, shortShares, table } from '../../providers/tushare/display.js';
import { MISSING, shown } from '../../providers/tushare/figures.js';
import { groupBy, newestFirst } from '../../providers/tushare/rows.js';
import { parseNumber } from '../../utils/units.js';

const COLUMNS = [
  column('股东名称', 'holder_name'),
  column('解禁股份(股)', 'float_share', shortShares),
  column('占总股本比率(%)', 'float_ratio', ratio => fixed(ratio, 4)),
  column('股份类型', 'share_type'),
  column('公告日期', 'ann_date', day),
];
const totalShares = (rows: readonly TushareRow[]) => knownTotal(rows.map(row => row.float_share), total => `${shortShares(total)} 股`);

export function formatShareFloat(rows: readonly TushareRow[]): string {
  const batches = groupBy(newestFirst(rows, 'float_date'), row => shown(row.float_date));
  let output = '';
  for (const [date, holders] of batches) {
    const ranked = [...holders].sort((a, b) => (parseNumber(b.float_share) ?? -1) - (parseNumber(a.float_share) ?? -1));
    output += `### 🗓️ 解禁日期: ${day(date)}\n\n**汇总信息:**\n`
      + `- 解禁总股数: ${totalShares(holders)}\n`
      + `- 合计占总股本: ${knownTotal(holders.map(row => row.float_ratio), total => fixed(total, 4, '%'))}\n`
      + `- 解禁股东数: ${holders.length} 个\n\n${table(COLUMNS, ranked)}\n`;
  }
  const types = [...new Set(rows.map(row => row.share_type).filter(Boolean))];
  return `${output}### 📈 整体统计\n\n- **解禁总股数**: ${totalShares(rows)}\n`
    + `- **涉及股东**: ${new Set(rows.map(row => row.holder_name)).size} 个\n`
    + `- **股份类型**: ${types.join(', ') || MISSING}\n- **解禁批次**: ${batches.size} 批\n\n`;
}
