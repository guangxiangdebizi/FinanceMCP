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
type Edition = { row: TushareRow; filed: string; available: string; type: '1' | '4' | '5' };
type Selection = { row: TushareRow; filed: string; available: string; kind: 'formal' | 'comparative' } | { gap: string };

const filingDay = (value: unknown) => typeof value === 'string' && /^\d{8}$/.test(value) ? day(value) : '';

/**
 * Type 4 is a later comparative (not necessarily a correction). Type 5 is
 * retained pre-adjustment data, not proof that it is still the latest edition.
 * https://tushare.pro/document/2?doc_id=33 (also doc_id=36 and doc_id=44).
 */
export function statementAt(rows: readonly TushareRow[], { code, period, asOf }: FilingCutoff): Selection {
  const editions: Edition[] = [];
  const comparisonEnd = String(Number(period.slice(0, 4)) + 1).padStart(4, '0') + day(period).slice(4);
  for (const row of rows) {
    if (row.ts_code !== code || row.end_date !== period) continue;
    if (row.report_type == null || row.report_type === '') return { gap: '缺少报表类型，无法核实合并报表版本。' };
    const type = typeof row.report_type === 'number' ? String(row.report_type) : row.report_type;
    if (type !== '1' && type !== '4' && type !== '5') continue;
    const filed = filingDay(row.f_ann_date);
    if (!isIsoDay(filed) || filed < day(period)) return { gap: '实际公告日期 f_ann_date 缺失或异常，无法还原该期版本。' };
    const announced = row.ann_date == null || row.ann_date === '' ? filed : filingDay(row.ann_date);
    if (!isIsoDay(announced) || announced < day(period)) return { gap: '公告日期 ann_date 异常，无法确认版本。' };
    const available = announced > filed ? announced : filed;
    if (type === '4' && (!isIsoDay(comparisonEnd) || available < comparisonEnd)) {
      return { gap: '调整合并报表无法确认次年同期结束后的披露日。' };
    }
    editions.push({ row, filed, available, type });
  }
  const visible = editions.filter(item => visibleOn(item.available, asOf));
  if (!visible.length) return { gap: '没有可证明在截止日已披露的合并报表，无法区分未披露与历史缺档。' };
  const latest = visible.reduce((a, b) => a.available > b.available ? a : b);
  // Today's update flag has no authority over historical ties.
  const versions = visible.filter(item => item.available === latest.available).map(({ row }) =>
    JSON.stringify(row, Object.keys(row).filter(key => key !== 'update_flag').sort()));
  if (new Set(versions).size > 1) return { gap: '同日存在多个不同版本，日级数据无法确认先后。' };
  if (latest.type === '5' && !editions.some(e => e.type !== '5' && e.filed > latest.available)) {
    return { gap: '仅有调整前版本，缺少可界定其适用区间的后续披露日期。' };
  }
  // Do not disclose a later replacement through a retrospective label or flag.
  const { update_flag, report_type, ...figures } = latest.row;
  const kind = latest.type === '4' ? 'comparative' : 'formal';
  return { row: figures, filed: latest.filed, available: latest.available, kind };
}
