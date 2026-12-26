import { recordResult } from '../../../toolResult.js';
import { failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { parseNumber } from '../../../utils/units.js';
import { callTushare, incompleteNotice, type TushareResult, type TushareRow } from '../client.js';
import { MISSING, shown, sumOf } from '../figures.js';
import { groupBy } from '../rows.js';

type Args = { trade_date?: string; symbol?: string; broker?: string };

export const futuresData = {
  async run(input: Args) {
    try {
      console.log('期货持仓数据查询参数:', input);
      const date = normalizeOptionalDate(input.trade_date, 'trade_date');
      if (!date) throw invalidInput('请填写 trade_date，格式 YYYYMMDD');
      const symbol = input.symbol?.trim().toUpperCase() || undefined;

      // broker 不是 fut_holding 的入参，只能取回后按名称筛选
      const result = await callTushare(
        'fut_holding',
        { trade_date: date, ...(symbol && { symbol }) },
        'trade_date,symbol,broker,vol,vol_chg,long_hld,long_chg,short_hld,short_chg'
      );

      const broker = input.broker?.trim() || undefined;
      const text = result.data.length
        ? formatFuturesHolding(result, date, symbol, broker)
        : `# 📊 期货持仓数据 — ${date}${symbol ? ` (${symbol})` : ''}\n\n暂无数据。可能原因：查询条件无匹配、` +
          `非交易日或数据尚未更新，或当前 Tushare Token 无 fut_holding 访问权限` +
          `（该接口需 2000 积分；权限不足时 Tushare 可能静默返回空数据）。`;
      return recordResult(text, result.data.length > 0);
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

/** 接口给的是会员简称，用户可能写全称，所以任一方包含另一方就算同一家。 */
const isSameBroker = (listed: unknown, wanted: string) => {
  const name = String(listed ?? '');
  return name !== '' && (name.includes(wanted) || wanted.includes(name));
};

const byLongHolding = (a: TushareRow, b: TushareRow) => (parseNumber(b.long_hld) ?? -1) - (parseNumber(a.long_hld) ?? -1);

function formatFuturesHolding(result: TushareResult, date: string, symbol?: string, broker?: string): string {
  const rows = broker ? result.data.filter(row => isSameBroker(row.broker, broker)) : result.data;
  let output = `# 📊 期货持仓数据 — ${date}${symbol ? ` (${symbol})` : ''}${broker ? ` · ${broker}` : ''}\n\n${incompleteNotice(result)}`;
  if (!rows.length) output += `“${broker}”没有进入当日的会员排名。榜上共有 ${new Set(result.data.map(row => row.broker)).size} 家会员。\n\n`;

  // 品种以返回的数据为准：查合约代码时，接口可能按品种返回
  for (const [name, holdings] of [...groupBy(rows, row => String(row.symbol))].sort(([a], [b]) => a.localeCompare(b))) {
    output += `## ${name}\n\n`;
    if (!broker) {
      const [long, short] = ['long_hld', 'short_hld'].map(field => sumOf(holdings.map(row => row[field])));
      output += `上榜会员多头合计: ${long?.toFixed(0) ?? MISSING} 手 | 上榜会员空头合计: ${short?.toFixed(0) ?? MISSING} 手（只含排名内的会员，不是全市场持仓量）\n\n`;
    }
    output += `| 期货公司 | 多头持仓 | 多头变化 | 空头持仓 | 空头变化 | 成交量 | 成交量变化 |\n`;
    output += `|---------|---------|---------|---------|--------|--------|--------|\n`;
    for (const row of [...holdings].sort(byLongHolding)) {
      output += `| ${shown(row.broker)} | ${shown(row.long_hld)} | ${change(row.long_chg)} | ${shown(row.short_hld)} | ${change(row.short_chg)} | ${shown(row.vol)} | ${change(row.vol_chg)} |\n`;
    }
    output += `\n`;
  }
  if (rows.length) output += `N/A 表示该会员没有进入这一项的排名。\n\n`;
  return `${output}---\n*数据来源: Tushare fut_holding*`;
}

function change(value: unknown): string {
  const number = parseNumber(value);
  return number === undefined ? MISSING : number > 0 ? `+${number}` : String(number);
}
