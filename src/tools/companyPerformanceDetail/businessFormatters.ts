import type { TushareRow } from '../../providers/tushare/client.js';
import { column, table, yuanInWan } from '../../providers/tushare/display.js';
import { shown } from '../../providers/tushare/figures.js';
import { groupBy, newestFirst } from '../../providers/tushare/rows.js';

const BREAKDOWNS: Readonly<Record<string, string>> = { 产品: '🏭', 地区: '🗺️', 行业: '🏢' };

/** 按产品、地区、行业分别列出主营业务构成，每条记录的 bz_type 说明属于哪一种。 */
export function formatMainBusinessCombined(rows: readonly TushareRow[]): string {
  const byType = groupBy(rows, row => String(row.bz_type));
  let output = '';
  for (const [type, icon] of Object.entries(BREAKDOWNS)) {
    const items = byType.get(type);
    if (!items) continue;
    output += `## ${icon} 按${type}构成\n\n`;
    for (const [period, lines] of groupBy(newestFirst(items, 'end_date'), row => shown(row.end_date))) {
      output += `#### 📅 ${period} 报告期\n\n${table([
        column(`${type}项目`, 'bz_item'),
        column('主营收入(万元)', 'bz_sales', yuanInWan),
        column('主营利润(万元)', 'bz_profit', yuanInWan),
        column('主营成本(万元)', 'bz_cost', yuanInWan),
        column('货币代码', 'curr_type'),
      ], lines)}\n`;
    }
  }
  const counts = [...byType].map(([type, items]) => `- **${type}**: ${items.length} 条记录\n`).join('');
  return `${output}## 📊 整体统计\n\n${counts}- **总计**: ${rows.length} 条记录\n\n`;
}
