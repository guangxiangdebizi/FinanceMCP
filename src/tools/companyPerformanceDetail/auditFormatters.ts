import type { TushareRow } from '../../providers/tushare/client.js';
import { column, table, yuanInWan } from '../../providers/tushare/display.js';
import { shown } from '../../providers/tushare/figures.js';
import { groupBy, newestFirst } from '../../providers/tushare/rows.js';
import { parseNumber } from '../../utils/units.js';

function counts(title: string, rows: readonly TushareRow[], field: string): string {
  const groups = [...groupBy(rows, row => shown(row[field]))].sort(([, a], [, b]) => b.length - a.length);
  return `### ${title}\n\n${groups.map(([name, items]) => `- **${name}**: ${items.length} 次\n`).join('')}\n`;
}

export function formatAudit(rows: readonly TushareRow[]): string {
  const fees = rows.map(row => parseNumber(row.audit_fees)).filter(fee => fee !== undefined);
  const total = fees.reduce((sum, fee) => sum + fee, 0);
  const statistics: ReadonlyArray<readonly [string, number]> = fees.length ? [
    ['总计费用', total],
    ['平均费用', total / fees.length],
    ['最高费用', Math.max(...fees)],
    ['最低费用', Math.min(...fees)],
  ] : [];
  return `${table([
    column('公告日期', 'ann_date'),
    column('报告期', 'end_date'),
    column('审计结果', 'audit_result'),
    column('审计费用(万元)', 'audit_fees', yuanInWan),
    column('会计事务所', 'audit_agency'),
    column('签字会计师', 'audit_sign'),
  ], newestFirst(rows, 'ann_date'))}\n📊 数据统计: 共 ${rows.length} 条审计记录\n\n`
    + counts('📋 审计结果分布', rows, 'audit_result')
    + (statistics.length ? `### 💰 审计费用统计（${fees.length} 条有费用）\n\n${statistics.map(([name, fee]) => `- **${name}**: ${yuanInWan(fee)} 万元\n`).join('')}\n` : '')
    + counts('🏢 会计事务所分布', rows, 'audit_agency');
}
