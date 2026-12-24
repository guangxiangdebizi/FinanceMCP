import { parseNumber } from '../../../utils/units.js';
import { TUSHARE_CONFIG } from '../config.js';
import { resolveStockCodes, extractStockCodes } from '../stockCodeResolver.js';
import { failed } from '../../../utils/failure.js';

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

export const dragonTigerInst = {
  async run(args: { trade_date: string; ts_code?: string }) {
    try {
      if (!args.trade_date || args.trade_date.trim().length !== 8) {
        throw new Error('trade_date 必须为YYYYMMDD');
      }

      if (!TUSHARE_CONFIG.API_TOKEN) {
        throw new Error('请配置TUSHARE_TOKEN环境变量');
      }

      const params: any = {
        api_name: 'top_inst',
        token: TUSHARE_CONFIG.API_TOKEN,
        params: {
          trade_date: args.trade_date
        }
      };
      if (args.ts_code) params.params.ts_code = args.ts_code;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), TUSHARE_CONFIG.TIMEOUT);
      try {
        const resp = await fetch(TUSHARE_CONFIG.API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
          signal: controller.signal
        });
        if (!resp.ok) throw new Error(`Tushare API请求失败: ${resp.status}`);
        const data = await resp.json();
        if (data.code !== 0) throw new Error(`Tushare API错误: ${data.msg}`);

        const fields: string[] = data.data?.fields ?? [];
        const items: any[] = data.data?.items ?? [];
        if (items.length === 0) {
          return {
            content: [
              { type: 'text', text: `# 龙虎榜机构明细 ${args.trade_date}${args.ts_code ? ` - ${args.ts_code}` : ''}\n\n暂无数据` }
            ]
          };
        }

        // 字段顺序按需求固定（移除 trade_date 列）
        const desired = ['ts_code','exalter','buy','buy_rate','sell','sell_rate','net_buy','reason'];
        const headers = desired.filter(h => fields.includes(h));

        let table = `| ${headers.join(' | ')} |\n`;
        table += `|${headers.map(() => '--------').join('|')}|\n`;
        for (const row of items) {
          const obj: Record<string, any> = {};
          fields.forEach((f: string, idx: number) => obj[f] = row[idx]);
          const line = headers.map(h => {
            const v = obj[h];
            return (v === null || v === undefined || v === '') ? 'N/A' : String(v);
          });
          table += `| ${line.join(' | ')} |\n`;
        }

        const title = `# 龙虎榜机构明细 ${args.trade_date}${args.ts_code ? ` - ${args.ts_code}` : ''}`;
        const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
        const totals = totalsByListing(items.map(row => Object.fromEntries(fields.map((field, index) => [field, row[index]]))));
        const summary = `\n\n## 资金统计（元）\n\n| 代码 | 上榜原因 | 买入额 | 卖出额 | 净买入 |\n|---|---|---|---|---|\n${totals
          .map(item => `| ${item.code} | ${item.reason} | ${fmt(item.buy)} | ${fmt(item.sell)} | ${fmt(item.buy - item.sell)} |`).join('\n')
        }\n\n同一席位同时进入买入和卖出前五时只计一次。不同上榜原因的统计天数不同，不能相加。`;

        // 收集所有股票代码并生成说明
        const stockCodes: string[] = [];
        for (const row of items) {
          const obj: Record<string, any> = {};
          fields.forEach((f: string, idx: number) => obj[f] = row[idx]);
          if (obj.ts_code) {
            stockCodes.push(String(obj.ts_code));
          }
        }
        const stockExplanation = await resolveStockCodes(stockCodes);
        
        return { content: [ { type: 'text', text: `${title}\n\n${table}${summary}${stockExplanation}` } ] };
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (error) {
      return failed(error, {
        content: [ { type: 'text', text: `❌ 查询失败: ${error instanceof Error ? error.message : String(error)}` } ],
        isError: true
      });
    }
  }
};


