import type { TushareRow } from '../../providers/tushare/client.js';
import { column, day, fixed, isMissing, knownTotal, shortMoney, shortShares, table, type Column } from '../../providers/tushare/display.js';
import { MISSING } from '../../providers/tushare/figures.js';
import { groupBy, newestFirst } from '../../providers/tushare/rows.js';

const FINISHED = '完成';
const RUNNING = '实施';
const PROGRESS_ORDER = [RUNNING, FINISHED, '股东大会通过', '董事会通过'];

const shares = (value: unknown) => (isMissing(value) ? MISSING : `${shortShares(value)} 股`);
const money = (value: unknown) => (isMissing(value) ? MISSING : `${shortMoney(value)} 元`);

const priceRange: Column = {
  title: '价格区间(元)',
  cell: ({ low_limit: low, high_limit: high }) => {
    if (isMissing(low) && isMissing(high)) return MISSING;
    if (isMissing(low)) return `≤${fixed(high, 2)}`;
    return isMissing(high) ? `≥${fixed(low, 2)}` : `${fixed(low, 2)}-${fixed(high, 2)}`;
  },
};

const COLUMNS = [
  column('代码', 'ts_code'),
  column('公告日期', 'ann_date', day),
  column('截止日期', 'end_date', day),
  column('回购数量', 'vol', shares),
  column('回购金额', 'amount', money),
  priceRange,
  column('过期日期', 'exp_date', day),
];

const asOf = (row: TushareRow) => String(row.end_date || row.ann_date || '');

/**
 * “实施”公告写的是这份计划到当时为止的累计数，不能相加：完成的计划逐笔相加，
 * 进行中的只取最新一条，而且要晚于最近一次完成，否则它属于已经完成的计划。
 */
function executed(rows: readonly TushareRow[]): TushareRow[] {
  return [...groupBy(rows, row => String(row.ts_code)).values()].flatMap(notices => {
    const finished = notices.filter(row => row.proc === FINISHED);
    const latest = notices.filter(row => row.proc === RUNNING).sort((a, b) => asOf(b).localeCompare(asOf(a)))[0];
    return latest && finished.every(row => asOf(row) < asOf(latest)) ? [...finished, latest] : finished;
  });
}

export function formatRepurchase(rows: readonly TushareRow[]): string {
  const byProgress = groupBy(newestFirst(rows, 'ann_date'), row => String(row.proc || '未知状态'));
  const position = (progress: string) => (PROGRESS_ORDER.includes(progress) ? PROGRESS_ORDER.indexOf(progress) : PROGRESS_ORDER.length);
  let output = '';
  for (const [progress, notices] of [...byProgress].sort(([a], [b]) => position(a) - position(b))) {
    output += `### 📊 回购进度: ${progress}（公告 ${notices.length} 条）\n\n`
      + (progress === RUNNING ? '每条公告都是该计划到截止日期为止的累计数，不能相加。\n\n' : '')
      + `${table(COLUMNS, notices)}\n`;
  }
  const done = executed(rows);
  return `${output}### 📈 整体统计\n\n`
    + (done.length
      ? `- **已执行回购股数**: ${knownTotal(done.map(row => row.vol), shares)}\n`
        + `- **已执行回购金额**: ${knownTotal(done.map(row => row.amount), money)}\n`
        + '- **统计口径**: 已完成的回购相加，进行中的取最新一次累计数\n'
      : '')
    + `- **公告条数**: ${rows.length} 条\n\n`;
}
