import type { TushareRow } from '../../providers/tushare/client.js';
import { column, fixed, grouped, isMissing, knownTotal, sharesInWan, table, type Column } from '../../providers/tushare/display.js';
import { MISSING, shown } from '../../providers/tushare/figures.js';
import { newestFirst } from '../../providers/tushare/rows.js';

const HOLDER_TYPES: Readonly<Record<string, string>> = { G: '👤 高管', P: '👤 个人', C: '🏢 公司' };
const DIRECTIONS = { IN: '增持', DE: '减持' } as const;
const DIRECTION_ICONS: Readonly<Record<string, string>> = { IN: '🔼', DE: '🔽' };

export function formatHolderNumber(rows: readonly TushareRow[]): string {
  return `${table([
    column('公告日期', 'ann_date'),
    column('截止日期', 'end_date'),
    column('股东户数(户)', 'holder_num', grouped),
  ], newestFirst(rows, 'ann_date'))}\n📊 数据统计: 共 ${rows.length} 条记录\n\n`;
}

const traded: Column = {
  title: '增减持期间',
  cell: row => (isMissing(row.begin_date) && isMissing(row.close_date) ? MISSING : `${shown(row.begin_date)} 至 ${shown(row.close_date)}`),
};

/**
 * after_share 和 after_ratio 只算流通股（官方：变动后占流通比例），高管锁定的股份不在内；
 * 真正还持有多少看 total_share（持股总数）。
 */
export function formatHolderTrade(rows: readonly TushareRow[]): string {
  const sides = (Object.entries(DIRECTIONS)).map(([code, name]) => ({
    name, icon: DIRECTION_ICONS[code], rows: rows.filter(row => row.in_de === code),
  }));
  const overview = sides.map(side => `${side.name} ${side.rows.length} 条`).join('，');
  return `📊 增减持概况: ${overview}\n\n${table([
    column('公告日期', 'ann_date'),
    column('股东名称', 'holder_name'),
    column('股东类型', 'holder_type', type => HOLDER_TYPES[String(type)] ?? shown(type)),
    column('增减持', 'in_de', code => (code === 'IN' || code === 'DE' ? `${DIRECTION_ICONS[code]} ${DIRECTIONS[code]}` : shown(code))),
    column('变动数量(万股)', 'change_vol', sharesInWan),
    column('变动占流通股(%)', 'change_ratio', ratio => fixed(ratio, 4)),
    column('变动后流通持股(万股)', 'after_share', sharesInWan),
    column('变动后占流通股(%)', 'after_ratio', ratio => fixed(ratio, 4)),
    column('持股总数(万股)', 'total_share', sharesInWan),
    column('均价(元)', 'avg_price', price => fixed(price, 2)),
    traded,
  ], newestFirst(rows, 'ann_date'))}\n`
    + sides.filter(side => side.rows.length).map(side => `### ${side.icon} ${side.name}统计\n\n`
      + `- ${side.name}次数: ${side.rows.length} 次\n`
      + `- 累计${side.name}数量: ${knownTotal(side.rows.map(row => row.change_vol), total => `${sharesInWan(total)} 万股`)}\n\n`).join('');
}
