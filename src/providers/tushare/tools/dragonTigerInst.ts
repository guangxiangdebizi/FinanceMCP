import { recordResult } from '../../../toolResult.js';
import { failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { parseNumber } from '../../../utils/units.js';
import { callTushare, incompleteNotice } from '../client.js';
import { shown } from '../figures.js';
import { resolveStockCodes } from '../stockCodeResolver.js';

type Listing = { code: string; reason: string; buy: number; sell: number };

/** Tushare lists the top five buyers and the top five sellers separately, so one seat can appear twice. */
export function totalsByListing(rows: readonly Record<string, unknown>[]): Listing[] {
  const seen = new Set<string>();
  const listings = new Map<string, Listing>();
  for (const row of rows) {
    const [code, reason] = [String(row.ts_code ?? 'N/A'), String(row.reason ?? 'N/A')];
    const seat = JSON.stringify([code, reason, row.exalter, row.buy, row.sell]);
    if (seen.has(seat)) continue;
    seen.add(seat);
    const key = JSON.stringify([code, reason]);
    const listing = listings.get(key) ?? { code, reason, buy: 0, sell: 0 };
    listing.buy += parseNumber(row.buy) ?? 0;
    listing.sell += parseNumber(row.sell) ?? 0;
    listings.set(key, listing);
  }
  return [...listings.values()];
}

/** 同一席位可能两个榜都上，没有这一列就会看成重复的行。 */
const SIDES: Readonly<Record<string, string>> = { 0: '买入前五', 1: '卖出前五' };
const COLUMNS = ['ts_code', 'exalter', 'side', 'buy', 'buy_rate', 'sell', 'sell_rate', 'net_buy', 'reason'];

export const dragonTigerInst = {
  async run(args: { trade_date?: string; ts_code?: string }) {
    try {
      const date = normalizeOptionalDate(args.trade_date, 'trade_date');
      if (!date) throw invalidInput('请填写 trade_date，格式 YYYYMMDD');
      const code = args.ts_code?.trim().toUpperCase() || undefined;
      const title = `# 龙虎榜机构明细 ${date}${code ? ` - ${code}` : ''}`;

      const result = await callTushare('top_inst', { trade_date: date, ...(code && { ts_code: code }) });
      const { data, fields } = result;
      if (!data.length && result.truncated) return recordResult(`${title}\n\n未能取全，无法确认是否有上榜记录。`, false);
      if (!data.length) return recordResult(`${title}\n\n暂无数据`, false, 'no_records');

      const headers = COLUMNS.filter(name => fields.includes(name));
      let table = `| ${headers.join(' | ')} |\n`;
      table += `|${headers.map(() => '--------').join('|')}|\n`;
      for (const row of data) {
        table += `| ${headers.map(name => shown(name === 'side' ? SIDES[row.side] ?? row.side : row[name])).join(' | ')} |\n`;
      }

      const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
      const summary = `\n\n## 资金统计（元）\n\n| 代码 | 上榜原因 | 买入额 | 卖出额 | 净买入 |\n|---|---|---|---|---|\n${totalsByListing(data)
        .map(item => `| ${item.code} | ${item.reason} | ${fmt(item.buy)} | ${fmt(item.sell)} | ${fmt(item.buy - item.sell)} |`).join('\n')
      }\n\n同一席位同时进入买入和卖出前五时只计一次。不同上榜原因的统计天数不同，不能相加。`;

      const explanation = await resolveStockCodes(data.map(row => row.ts_code).filter(Boolean).map(String));
      return { content: [{ type: 'text', text: `${title}\n\n${incompleteNotice(result)}${table}${summary}${explanation}` }] };
    } catch (error) {
      return failed(error, {
        content: [{ type: 'text', text: `❌ 查询失败: ${error instanceof Error ? error.message : String(error)}` }],
        isError: true
      });
    }
  }
};
