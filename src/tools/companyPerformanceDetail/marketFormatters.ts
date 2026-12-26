/** 每日指标、股票列表和新股：列名和单位照官方文档（doc_id=32、25、123）。 */
import type { TushareRow } from '../../providers/tushare/client.js';
import { column, grouped, table, type Column } from '../../providers/tushare/display.js';
import { shown } from '../../providers/tushare/figures.js';
import { newestFirst } from '../../providers/tushare/rows.js';

const coded = (names: Readonly<Record<string, string>>) => (value: unknown) => names[String(value)] ?? shown(value);

const DAILY_BASIC = [
  column('代码', 'ts_code'),
  column('交易日期', 'trade_date'),
  column('收盘价(元)', 'close'),
  column('换手率(%)', 'turnover_rate'),
  column('换手率(自由流通股,%)', 'turnover_rate_f'),
  column('量比', 'volume_ratio'),
  column('市盈率', 'pe'),
  column('市盈率TTM', 'pe_ttm'),
  column('市净率', 'pb'),
  column('市销率', 'ps'),
  column('市销率TTM', 'ps_ttm'),
  column('股息率(%)', 'dv_ratio'),
  column('股息率TTM(%)', 'dv_ttm'),
  column('总股本(万股)', 'total_share', grouped),
  column('流通股本(万股)', 'float_share', grouped),
  column('自由流通股本(万股)', 'free_share', grouped),
  column('总市值(万元)', 'total_mv', grouped),
  column('流通市值(万元)', 'circ_mv', grouped),
];

const STOCK_BASIC = [
  column('代码', 'ts_code'),
  column('名称', 'name'),
  column('全称', 'fullname'),
  column('英文全称', 'enname'),
  column('地域', 'area'),
  column('行业', 'industry'),
  column('市场', 'market'),
  column('交易所', 'exchange'),
  column('交易货币', 'curr_type'),
  column('上市状态', 'list_status', coded({ L: '上市', D: '退市', P: '暂停上市', G: '过会未交易', UN: '未上市' })),
  column('上市日期', 'list_date'),
  column('退市日期', 'delist_date'),
  column('沪深港通', 'is_hs', coded({ N: '否', H: '沪股通', S: '深股通' })),
];

const NEW_SHARE = [
  column('代码', 'ts_code'),
  column('申购代码', 'sub_code'),
  column('名称', 'name'),
  column('上网发行日期', 'ipo_date'),
  column('上市日期', 'issue_date'),
  column('发行价(元)', 'price'),
  column('市盈率', 'pe'),
  column('发行量(万股)', 'amount'),
  column('上网发行量(万股)', 'market_amount'),
  column('个人申购上限(万股)', 'limit_amount'),
  column('募资(亿元)', 'funds'),
  column('中签率(%)', 'ballot'),
];

const listed = (columns: readonly Column[], rows: readonly TushareRow[]) => `共 ${rows.length} 条\n\n${table(columns, rows)}\n`;

export const formatDailyBasic = (rows: readonly TushareRow[]) => `${listed(DAILY_BASIC, newestFirst(rows))}亏损时没有市盈率，显示 N/A。\n\n`;
export const formatStockBasic = (rows: readonly TushareRow[]) => listed(STOCK_BASIC, rows);
export const formatNewShares = (rows: readonly TushareRow[]) => listed(NEW_SHARE, newestFirst(rows, 'ipo_date'));
