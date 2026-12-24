import { callTushare } from '../client.js';
import { failed } from '../../../utils/failure.js';

export const futuresData = {
  async run(args: { trade_date: string; symbol?: string; broker?: string }) {
    try {
      console.log('期货持仓数据查询参数:', args);

      const params: Record<string, any> = { trade_date: args.trade_date };
      if (args.symbol) params.symbol = args.symbol;
      if (args.broker) params.broker = args.broker;

      const { data } = await callTushare(
        'fut_holding',
        params,
        'trade_date,symbol,broker,long_hld,long_chg,short_hld,short_chg'
      );

      if (!data.length) {
        throw new Error(
          `未找到 ${args.trade_date} 的期货持仓数据。可能原因：查询条件无匹配、` +
          `非交易日或数据尚未更新，或当前 Tushare Token 无 fut_holding 访问权限` +
          `（该接口需 2000 积分；权限不足时 Tushare 可能静默返回空数据）`
        );
      }

      const text = formatFuturesHolding(data, args.trade_date, args.symbol);
      return { content: [{ type: 'text', text }] };
    } catch (error) {
      console.error('期货持仓数据查询错误:', error);
      return failed(error, {
        content: [{
          type: 'text',
          text: `查询期货持仓数据时发生错误: ${error instanceof Error ? error.message : '未知错误'}`
        }]
      });
    }
  }
};

function formatFuturesHolding(data: Record<string, any>[], tradeDate: string, symbol?: string): string {
  const symbols = symbol ? [symbol] : [...new Set(data.map(r => r.symbol))].sort();

  let out = `# 📊 期货持仓数据 — ${tradeDate}`;
  if (symbol) out += ` (${symbol})`;
  out += `\n\n`;

  for (const sym of symbols) {
    const rows = data.filter(r => r.symbol === sym);
    if (!rows.length) continue;

    const totalLong = rows.reduce((s, r) => s + (parseFloat(r.long_hld) || 0), 0);
    const totalShort = rows.reduce((s, r) => s + (parseFloat(r.short_hld) || 0), 0);

    out += `## ${sym}\n\n`;
    out += `多头合计: ${totalLong.toFixed(0)} 手 | 空头合计: ${totalShort.toFixed(0)} 手\n\n`;
    out += `| 期货公司 | 多头持仓 | 多头变化 | 空头持仓 | 空头变化 |\n`;
    out += `|---------|---------|---------|---------|--------|\n`;
    rows.forEach(r => {
      const n = (v: any) => v != null && v !== '' ? String(v) : 'N/A';
      const chg = (v: any) => {
        const num = parseFloat(v);
        if (isNaN(num)) return 'N/A';
        return num > 0 ? `+${num}` : String(num);
      };
      out += `| ${n(r.broker)} | ${n(r.long_hld)} | ${chg(r.long_chg)} | ${n(r.short_hld)} | ${chg(r.short_chg)} |\n`;
    });
    out += `\n`;
  }

  out += `---\n*数据来源: Tushare fut_holding*`;
  return out;
}
