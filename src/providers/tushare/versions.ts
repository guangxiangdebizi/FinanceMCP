import { isIsoDay, visibleOn } from '../../financial/time.js';
import type { TushareRow } from './client.js';
import { day } from './display.js';
import { groupBy } from './rows.js';

/** update_flag 1 is the current version of a row (https://tushare.pro/document/2?doc_id=44); then the later announcement counts. */
const rank = (row: TushareRow) => `${row.update_flag ?? 0}|${row.f_ann_date ?? row.ann_date ?? ''}`;

/**
 * The source keeps superseded versions next to the current one. Rows that are
 * equally current but hold different figures are all kept: dropping one would
 * hide a figure.
 */
export function currentVersions(rows: readonly TushareRow[], keys: readonly string[]): TushareRow[] {
  return [...groupBy(rows, row => keys.map(key => row[key] ?? '').join('|')).values()].flatMap(versions => {
    const newest = versions.map(rank).reduce((best, value) => (value > best ? value : best));
    const current = versions.filter(row => rank(row) === newest);
    return [...new Map(current.map(row => [JSON.stringify(row), row])).values()];
  });
}

export type FilingCutoff = { readonly code: string; readonly period: string; readonly asOf: string };
type Selection = { row: TushareRow; filed: string } | { gap: string };

const filingDay = (value: unknown) => typeof value === 'string' && /^\d{8}$/.test(value) ? day(value) : '';

/**
 * Tushare documents f_ann_date as the actual announcement day and report_type=1
 * as consolidated. It does not promise a complete archive of corrections.
 * https://tushare.pro/document/2?doc_id=33 (also doc_id=36 and doc_id=44).
 */
export function statementAt(rows: readonly TushareRow[], { code, period, asOf }: FilingCutoff): Selection {
  const visible: { row: TushareRow; filed: string }[] = [];
  for (const row of rows) {
    if (row.ts_code !== code || row.end_date !== period) continue;
    if (row.report_type == null || row.report_type === '') return { gap: '缺少报表类型，无法核实合并报表版本。' };
    if (row.report_type !== '1' && row.report_type !== 1) continue;
    const filed = filingDay(row.f_ann_date);
    if (!isIsoDay(filed) || filed < day(period)) return { gap: '实际公告日期 f_ann_date 缺失或异常，无法还原该期版本。' };
    if (!visibleOn(filed, asOf)) continue;
    // A later conflicting date could identify a re-issued filing. Never silently backdate it.
    if (row.ann_date != null && row.ann_date !== '' && !visibleOn(filingDay(row.ann_date), asOf)) {
      return { gap: '公告日期与实际公告日期无法同时确认在截止日内。' };
    }
    visible.push({ row, filed });
  }
  if (!visible.length) return { gap: '没有可证明在截止日已披露的合并报表，无法区分未披露与历史缺档。' };
  const latest = visible.reduce((a, b) => a.filed > b.filed ? a : b);
  // Today's update flag has no authority over historical ties.
  const versions = visible.filter(item => item.filed === latest.filed).map(({ row }) =>
    JSON.stringify(row, Object.keys(row).filter(key => key !== 'update_flag').sort()));
  if (new Set(versions).size > 1) return { gap: '同日存在多个不同版本，日级数据无法确认先后。' };
  return latest;
}
