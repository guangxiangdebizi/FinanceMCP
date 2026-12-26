import { TUSHARE_CONFIG } from './config.js';

export type TushareRow = Record<string, any>;

export interface TushareResult {
  data: TushareRow[];
  fields: string[];
  /** The upstream holds matching rows that are not in `data`. Tell the user with incompleteNotice(). */
  truncated: boolean;
}

export interface TushareQueryOptions {
  /** Ends paging early once the rows so far answer the question, e.g. newestDayComplete. */
  readonly enough?: (rows: readonly TushareRow[]) => boolean;
}

/** `code` separates a malformed request (40101) from a refused one (40203); https://tushare.pro/document/1?doc_id=130 */
export class TushareApiError extends Error {
  constructor(readonly code: number, apiName: string, message: string) {
    super(`Tushare API错误 (${apiName}): ${message}`);
    this.name = 'TushareApiError';
  }
}

type Page = { rows: TushareRow[]; fields: string[]; hasMore: boolean };

async function requestPage(
  apiName: string,
  params: Record<string, any>,
  fields: string | undefined,
  signal: AbortSignal,
): Promise<Page> {
  console.log(`请求Tushare API: ${apiName}，参数:`, params);
  const response = await fetch(TUSHARE_CONFIG.API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_name: apiName, token: TUSHARE_CONFIG.API_TOKEN, params, ...(fields && { fields }) }),
    signal,
  });
  if (!response.ok) throw new Error(`Tushare API请求失败: ${response.status}`);

  const json = await response.json();
  // Only the upstream wording goes into the error: the reason shown to the user is derived from it.
  if (json.code !== 0) throw new TushareApiError(json.code, apiName, json.msg || '未知错误');
  if (!json.data || !json.data.items) throw new Error(`接口 ${apiName} 未返回数据`);

  const names: string[] = json.data.fields ?? [];
  const rows = json.data.items.map((item: any[]) => Object.fromEntries(names.map((name, index) => [name, item[index]])));
  console.log(`成功获取到${rows.length}条记录 (${apiName})`);
  return { rows, fields: names, hasMore: (json.data.has_more ?? json.has_more) === true };
}

/**
 * The only place that talks to Tushare.
 *
 * Every interface returns a limited number of rows per request and sets
 * `has_more` when it holds more; the rest is fetched with `offset`. All pages
 * share one deadline. If the rest cannot be fetched, the rows so far are
 * returned with `truncated` set, because they are correct but not complete.
 */
export async function callTushare(
  apiName: string,
  params: Record<string, any>,
  fields?: string,
  { enough }: TushareQueryOptions = {},
): Promise<TushareResult> {
  if (!TUSHARE_CONFIG.API_TOKEN) throw new Error('请配置TUSHARE_TOKEN环境变量');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TUSHARE_CONFIG.TIMEOUT);
  try {
    let page = await requestPage(apiName, params, fields, controller.signal);
    let data = page.rows;
    while (page.hasMore && !enough?.(data)) {
      let next: Page;
      try {
        next = await requestPage(apiName, { ...params, offset: data.length }, fields, controller.signal);
      } catch (error) {
        console.warn(`接口 ${apiName} 第 ${data.length} 条之后未能取回:`, error);
        break;
      }
      // An interface that ignores `offset` repeats the same page for ever.
      if (next.hasMore && JSON.stringify(next.rows) === JSON.stringify(page.rows)) break;
      data = data.concat(next.rows);
      page = next;
    }
    return { data, fields: page.fields, truncated: page.hasMore };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * True once the newest day is certainly complete: the rows run from new to old
 * and an older day has begun. The order is checked because interfaces differ
 * (index_weight lists old days first); in any other order all pages are needed.
 */
export function newestDayComplete(rows: readonly TushareRow[]): boolean {
  const dates = rows.map(row => String(row.trade_date));
  return dates.length > 0 && dates[0] > dates[dates.length - 1] && dates.every((date, index) => index === 0 || dates[index - 1] >= date);
}

/** The rows of the newest day. `truncated` stays set only if that day itself may be cut. */
export function newestDay(result: TushareResult): TushareResult & { date: string } {
  const date = result.data.reduce((latest, row) => (String(row.trade_date) > latest ? String(row.trade_date) : latest), '');
  return {
    ...result,
    date,
    data: result.data.filter(row => String(row.trade_date) === date),
    truncated: result.truncated && !newestDayComplete(result.data),
  };
}

/** One line for the top of an answer, so that a part is never read as the whole. Empty when all rows are there. */
export function incompleteNotice({ data, truncated }: Pick<TushareResult, 'data' | 'truncated'>, dateField = 'trade_date'): string {
  if (!truncated) return '';
  const dates = data.map(row => row[dateField]).filter(Boolean).map(String).sort();
  const span = dates.length ? `（${dates[0]} 至 ${dates[dates.length - 1]}）` : '';
  return `> ⚠️ 数据不完整：上游还有更多记录，本结果只含 ${data.length} 条${span}。请缩小日期范围或指定代码后重查。\n\n`;
}
