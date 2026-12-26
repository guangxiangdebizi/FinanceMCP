import { callTushare } from './client.js';

/** A 股股票代码，含北交所。基金、债券和港股不在 stock_basic 里，不为它们请求。 */
const A_SHARE = /^(?:(?:60|68|90)\d{4}\.SH|(?:00|20|30)\d{4}\.SZ|\d{6}\.BJ)$/;

/** stock_basic 默认只含上市股票，退市的要另查。 */
const LIST_STATUSES = ['L', 'D'];

/**
 * 批量获取股票代码对应的公司全称信息
 * @param stockCodes 股票代码数组
 * @returns 格式化的股票代码说明文本；名称只是附注，查不到时不影响主要结果
 */
export async function resolveStockCodes(stockCodes: string[]): Promise<string> {
  const codes = new Set((stockCodes ?? []).map(code => String(code).trim().toUpperCase()).filter(code => A_SHARE.test(code)));
  if (!codes.size) return '';

  const names = new Map<string, string>();
  try {
    for (const list_status of LIST_STATUSES) {
      if (names.size === codes.size) break;
      // 一次取全部后在本地筛选，代码再多也只请求一次
      const { data } = await callTushare('stock_basic', { list_status }, 'ts_code,name,fullname');
      for (const row of data) {
        const code = String(row.ts_code ?? '').toUpperCase();
        if (codes.has(code) && !names.has(code)) names.set(code, String(row.fullname || row.name || ''));
      }
    }
  } catch (error) {
    console.error('获取股票基本信息失败:', error);
  }

  const lines = [...codes].sort().filter(code => names.get(code)).map(code => `- **${code}**: ${names.get(code)}\n`);
  return lines.length ? `\n\n---\n\n## 📋 股票代码说明\n\n${lines.join('')}` : '';
}
