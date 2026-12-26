import type { TushareRow } from '../../providers/tushare/client.js';
import { column, day, fixed, shortShares, table, type Column } from '../../providers/tushare/display.js';
import { MISSING, shown, totalOf } from '../../providers/tushare/figures.js';
import { groupBy, newestFirst } from '../../providers/tushare/rows.js';
import { convertUnit, parseNumber } from '../../utils/units.js';

const STATISTICS_SHOWN = 15;
const HOLDERS_SHOWN = 10;
const OPEN_PLEDGES_SHOWN = 10;
const RELEASES_SHOWN = 5;

/** 接口的质押股数单位是万股。 */
function shares(value: unknown): string {
  const amount = parseNumber(value);
  return amount === undefined ? MISSING : `${shortShares(convertUnit(amount, '万股', '股'))} 股`;
}

/** 列表没有全部列出时，写明总数。 */
const cut = (total: number, limit: number, what: string) => (total > limit ? `（共${total}${what}，仅显示${limit}${what}）` : '');

/** 质押比例的常用分档，只看比例，不代表具体股东的平仓风险。 */
const RISK_LEVELS: ReadonlyArray<readonly [number, string, string]> = [
  [50, '🔴 高风险', '质押比例超过50%，存在较高的强制平仓风险，需密切关注股价变动'],
  [30, '🟡 中等风险', '质押比例在30%-50%之间，存在一定风险，建议关注质押相关公告'],
  [10, '🟢 低风险', '质押比例在10%-30%之间，风险相对较低，属于正常水平'],
  [0, '🟢 风险极低', '质押比例较低，风险很小，对股价影响有限'],
];

function spread(rows: readonly TushareRow[], field: string, digits: number, unit: string) {
  const values = rows.map(row => parseNumber(row[field])).filter(value => value !== undefined);
  const show = (value: number, decimals = digits) => (values.length ? `${value.toFixed(decimals)}${unit}` : MISSING);
  return {
    max: show(Math.max(...values)),
    min: show(Math.min(...values)),
    average: show(values.reduce((sum, value) => sum + value, 0) / values.length, Math.max(digits, 1)),
  };
}

export function formatPledgeStat(data: readonly TushareRow[]): string {
  const rows = newestFirst(data, 'end_date');
  const latest = rows[0];
  const ratios = spread(rows, 'pledge_ratio', 2, '%');
  const counts = spread(rows, 'pledge_count', 0, ' 次');
  const ratio = parseNumber(latest.pledge_ratio);
  const [, level, advice] = RISK_LEVELS.find(([floor]) => ratio !== undefined && ratio >= floor) ?? [];

  return `### 📊 最新质押概况\n\n**截止日期**: ${day(latest.end_date)}\n`
    + `**质押次数**: ${shown(latest.pledge_count, ' 次')}\n**质押比例**: ${fixed(ratio, 2, '%')}\n**总股本**: ${shares(latest.total_share)}\n\n`
    + `**质押股份详情**:\n- 无限售股质押: ${shares(latest.unrest_pledge)}\n- 限售股质押: ${shares(latest.rest_pledge)}\n`
    + `- 质押股份合计: ${shares(totalOf([latest.unrest_pledge, latest.rest_pledge]))}\n\n`
    + `### 📈 质押趋势分析（${rows.length} 个统计日）\n\n`
    + `**质押比例统计**:\n- 最高质押比例: ${ratios.max}\n- 最低质押比例: ${ratios.min}\n- 平均质押比例: ${ratios.average}\n\n`
    + `**质押次数统计**:\n- 最多质押次数: ${counts.max}\n- 最少质押次数: ${counts.min}\n- 平均质押次数: ${counts.average}\n\n`
    + `### 📋 历史质押记录${cut(rows.length, STATISTICS_SHOWN, '条')}\n\n${table([
      column('截止日期', 'end_date', day),
      column('质押次数', 'pledge_count'),
      column('质押比例(%)', 'pledge_ratio', value => fixed(value, 2)),
      column('无限售股质押', 'unrest_pledge', shares),
      column('限售股质押', 'rest_pledge', shares),
      column('总股本', 'total_share', shares),
    ], rows.slice(0, STATISTICS_SHOWN))}\n`
    // 没有质押比例就不评级
    + (level ? `### ⚠️ 质押风险评估\n\n**当前风险等级**: ${level}\n**风险说明**: ${advice}\n\n` : '');
}

/** 有解押日期就是已解押，不管 is_release 用什么写法。 */
const isReleased = (row: TushareRow) => ['Y', '是'].includes(row.is_release) || Boolean(row.release_date);

/**
 * 按股东取最近一次公告：pledged_amount 是该股东当时的质押总数，
 * 各笔 pledge_amount 相加会重复计入已解押的部分。
 */
function byHolder(rows: readonly TushareRow[]): TushareRow[] {
  return [...groupBy(rows, row => shown(row.holder_name))].map(([holder, records]): TushareRow => {
    const latest = records.find(record => parseNumber(record.pledged_amount) !== undefined) ?? records[0];
    return { ...latest, holder, records: records.length, open: records.filter(record => !isReleased(record)).length };
  }).sort((a, b) => (parseNumber(b.pledged_amount) ?? -1) - (parseNumber(a.pledged_amount) ?? -1));
}

const pledgedRatio: Column = {
  title: '质押比例(%)',
  cell: row => {
    const [pledged, holding] = [parseNumber(row.pledged_amount), parseNumber(row.holding_amount)];
    return pledged !== undefined && holding ? ((pledged / holding) * 100).toFixed(2) : MISSING;
  },
};

export function formatPledgeDetail(data: readonly TushareRow[]): string {
  const rows = newestFirst(data, 'ann_date');
  const open = rows.filter(row => !isReleased(row));
  const released = newestFirst(rows.filter(isReleased), 'release_date');
  const holders = byHolder(rows);

  let output = `### 📊 质押明细概览\n\n**质押状态统计**:\n- 总质押记录: ${rows.length} 条\n- 未解押记录: ${open.length} 条\n- 已解押记录: ${released.length} 条\n\n`
    + `### 👥 主要质押股东${cut(holders.length, HOLDERS_SHOWN, '位')}\n\n${table([
      column('股东名称', 'holder'),
      column('质押次数', 'records'),
      column('未解押次数', 'open'),
      column('最近公告时质押总数', 'pledged_amount', shares),
      column('最近公告时持股总数', 'holding_amount', shares),
      pledgedRatio,
    ], holders.slice(0, HOLDERS_SHOWN))}\n`;
  if (open.length) {
    output += `### 🔒 未解押质押明细，最近公告在前${cut(open.length, OPEN_PLEDGES_SHOWN, '条')}\n\n${table([
      column('公告日期', 'ann_date', day),
      column('股东名称', 'holder_name'),
      column('质押数量', 'pledge_amount', shares),
      column('质押开始', 'start_date', day),
      column('质押结束', 'end_date', day),
      column('占总股本(%)', 'p_total_ratio', value => fixed(value, 4)),
      column('质押方', 'pledgor'),
    ], open.slice(0, OPEN_PLEDGES_SHOWN))}\n`;
  }
  if (released.length) {
    output += `### 🔓 最近解押记录${cut(released.length, RELEASES_SHOWN, '条')}\n\n${table([
      column('解押日期', 'release_date', day),
      column('股东名称', 'holder_name'),
      column('质押数量', 'pledge_amount', shares),
      { title: '质押期间', cell: row => `${day(row.start_date)} 至 ${day(row.end_date)}` },
      column('质押方', 'pledgor'),
    ], released.slice(0, RELEASES_SHOWN))}\n`;
  }
  return output;
}
