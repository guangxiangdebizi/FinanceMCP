import type { TushareRow } from '../../providers/tushare/client.js';
import { column, grouped, isMissing, record, yuanInWan, type Column } from '../../providers/tushare/display.js';
import { MISSING, shown } from '../../providers/tushare/figures.js';

type Show = (value: unknown) => string;

const withUnit = (show: Show, unit: string): Show => value => (isMissing(value) ? MISSING : `${show(value)}${unit}`);
const wan = withUnit(yuanInWan, ' 万元');
const yuan = withUnit(shown, ' 元');
const percent = withUnit(shown, '%');

/** 上下限可能只披露一个，写成 ≥ 或 ≤，不丢掉已知的一边。 */
function range(title: string, [low, high]: readonly [string, string], show: Show, unit: string): Column {
  return {
    title,
    cell: row => {
      const [from, to] = [row[low], row[high]];
      if (isMissing(from) && isMissing(to)) return MISSING;
      if (isMissing(to)) return `≥ ${show(from)}${unit}`;
      return isMissing(from) ? `≤ ${show(to)}${unit}` : `${show(from)}${unit === '%' ? unit : ''} ~ ${show(to)}${unit}`;
    },
  };
}

const FORECAST = [
  column('公告日期', 'ann_date'),
  column('首次公告日', 'first_ann_date'),
  column('预告类型', 'type'),
  range('净利润变动幅度', ['p_change_min', 'p_change_max'], shown, '%'),
  range('预计净利润', ['net_profit_min', 'net_profit_max'], grouped, ' 万元'),
  column('上年同期净利润', 'last_parent_net', withUnit(grouped, ' 万元')),
  column('业绩预告摘要', 'summary'),
  column('变动原因', 'change_reason'),
];

const EXPRESS = [
  column('公告日期', 'ann_date'),
  column('营业收入', 'revenue', wan),
  column('营业利润', 'operate_profit', wan),
  column('利润总额', 'total_profit', wan),
  column('净利润', 'n_income', wan),
  column('总资产', 'total_assets', wan),
  column('归母股东权益(不含少数股东)', 'total_hldr_eqy_exc_min_int', wan),
  column('每股收益(摊薄)', 'diluted_eps', yuan),
  column('净资产收益率(摊薄)', 'diluted_roe', percent),
  column('每股净资产', 'bps', yuan),
  column('营收同比增长', 'yoy_sales', percent),
  column('营业利润同比增长', 'yoy_op', percent),
  column('利润总额同比增长', 'yoy_tp', percent),
  column('归母净利润同比增长', 'yoy_dedu_np', percent),
  column('每股收益同比增长', 'yoy_eps', percent),
  // 官方写“同比增减”，没有说明单位，不加百分号
  column('加权平均净资产收益率同比增减', 'yoy_roe'),
  column('总资产较年初增长', 'growth_assets', percent),
  column('归母股东权益较年初增长', 'yoy_equity', percent),
  column('每股净资产较年初增长', 'growth_bps', percent),
  column('去年同期营业收入', 'or_last_year', wan),
  column('去年同期营业利润', 'op_last_year', wan),
  column('去年同期利润总额', 'tp_last_year', wan),
  column('去年同期净利润', 'np_last_year', wan),
  column('去年同期修正后净利润', 'yoy_net_profit', wan),
  column('去年同期每股收益', 'eps_last_year', yuan),
  column('期初净资产', 'open_net_assets', wan),
  column('期初每股净资产', 'open_bps', yuan),
  column('是否审计', 'is_audit', value => ({ 0: '否', 1: '是' })[String(value)] ?? shown(value)),
  column('业绩简要说明', 'perf_summary'),
  column('备注', 'remark'),
];

const reports = (kind: string, columns: readonly Column[], rows: readonly TushareRow[]) =>
  rows.map(row => `### ${shown(row.end_date)} ${kind}\n\n${record(columns, row)}\n`).join('');

export const formatForecast = (rows: readonly TushareRow[]) => reports('期间预告', FORECAST, rows);
export const formatExpress = (rows: readonly TushareRow[]) => reports('期间快报', EXPRESS, rows);
