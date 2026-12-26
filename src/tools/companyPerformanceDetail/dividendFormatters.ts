import type { TushareRow } from '../../providers/tushare/client.js';
import { column, record } from '../../providers/tushare/display.js';
import { shown } from '../../providers/tushare/figures.js';

/** 接口给的是每股数，不是每 10 股。 */
const DIVIDEND = [
  column('公告日期', 'ann_date'),
  column('实施进度', 'div_proc'),
  column('每股送转', 'stk_div', value => shown(value, '股')),
  column('每股送股', 'stk_bo_rate', value => shown(value, '股')),
  column('每股转增', 'stk_co_rate', value => shown(value, '股')),
  column('每股分红（税后）', 'cash_div', value => shown(value, '元')),
  column('每股分红（税前）', 'cash_div_tax', value => shown(value, '元')),
  column('股权登记日', 'record_date'),
  column('除权除息日', 'ex_date'),
  column('派息日', 'pay_date'),
  column('红股上市日', 'div_listdate'),
  column('实施公告日', 'imp_ann_date'),
  column('基准日', 'base_date'),
  column('基准股本', 'base_share', value => shown(value, '万股')),
];

export const formatDividend = (rows: readonly TushareRow[]) =>
  rows.map(row => `### ${shown(row.end_date)} 分红方案\n\n${record(DIVIDEND, row)}\n`).join('');
