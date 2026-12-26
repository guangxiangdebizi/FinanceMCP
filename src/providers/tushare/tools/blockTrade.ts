import { recordResult } from '../../../toolResult.js';
import { failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { parseNumber } from '../../../utils/units.js';
import { callTushare, incompleteNotice, type TushareResult, type TushareRow } from '../client.js';
import { MISSING, shown, sumOf } from '../figures.js';
import { groupBy } from '../rows.js';
import { resolveStockCodes } from '../stockCodeResolver.js';

type Args = { code?: string; start_date?: string; end_date?: string };

export const blockTrade = {
  async run(input: Args) {
    try {
      console.log('大宗交易查询参数:', input);
      const code = input.code?.trim().toUpperCase() || undefined;
      const start = normalizeOptionalDate(input.start_date, 'start_date');
      const end = normalizeOptionalDate(input.end_date, 'end_date');
      if (!start || !end) throw invalidInput('请填写 start_date 和 end_date，格式 YYYYMMDD');

      const result = await callTushare('block_trade', { start_date: start, end_date: end, ...(code && { ts_code: code }) });
      const target = code ?? '全市场';
      const heading = `# 📊 ${target} 大宗交易数据\n\n查询期间: ${start} - ${end}\n`;
      if (!result.data.length && result.truncated) return recordResult(heading + '未能取全，无法确认是否有交易记录。', false);
      const text = result.data.length
        ? heading + await formatTrades(result, !code)
        : `${heading}\n暂无大宗交易记录\n\n在指定时间范围内，${code ? '该股票' : '全市场'}没有大宗交易数据。`;
      return recordResult(text, result.data.length > 0, 'no_records');
    } catch (error) {
      console.error('大宗交易查询错误:', error);
      return failed(error, {
        content: [{
          type: 'text',
          text: `查询大宗交易数据时发生错误: ${error instanceof Error ? error.message : '未知错误'}`
        }]
      });
    }
  }
};

/** 成交量（万股）和成交额（万元）的合计。均价只用两项都有的成交，否则分子分母对不上。 */
function summarize(trades: readonly TushareRow[]) {
  const priced = trades.filter(trade => parseNumber(trade.vol) !== undefined && parseNumber(trade.amount) !== undefined);
  const [volume, amount] = [sumOf(priced.map(trade => trade.vol)), sumOf(priced.map(trade => trade.amount))];
  return {
    volume: sumOf(trades.map(trade => trade.vol)),
    amount: sumOf(trades.map(trade => trade.amount)),
    average: volume && amount !== undefined ? amount / volume : undefined,
    incomplete: trades.length - priced.length,
  };
}

async function formatTrades(result: TushareResult, isWholeMarket: boolean): Promise<string> {
  const { data, truncated } = result;
  const partial = truncated ? '（只含已取得的部分）' : '';
  const total = summarize(data);
  let output = `交易记录: ${truncated ? '已取得' : '共'} ${data.length} 条\n\n${incompleteNotice(result)}`;

  output += `## 📈 统计摘要${partial}\n\n`;
  output += `- 累计成交量: ${formatNumber(total.volume)} 万股\n`;
  output += `- 累计成交金额: ${formatNumber(total.amount)} 万元\n`;
  output += `- 平均成交价: ${total.average?.toFixed(2) ?? MISSING} 元/股\n`;
  if (total.incomplete) output += `- 缺少成交量或成交额: ${total.incomplete} 笔，未计入平均成交价\n`;
  output += `- 交易天数: ${new Set(data.map(trade => trade.trade_date)).size} 天\n`;
  output += `- 涉及股票: ${new Set(data.map(trade => trade.ts_code)).size} 只\n\n`;

  const byDate = groupBy(data, trade => String(trade.trade_date || 'unknown'));
  output += `## 📋 交易明细\n\n`;
  for (const [date, trades] of [...byDate].sort(([a], [b]) => b.localeCompare(a))) {
    const day = summarize(trades);
    output += `### 📅 ${date}\n\n`;
    output += `当日汇总: ${trades.length} 笔交易，成交量 ${formatNumber(day.volume)} 万股，成交额 ${formatNumber(day.amount)} 万元\n\n`;
    output += `| 股票代码 | 成交价(元) | 成交量(万股) | 成交金额(万元) | 买方营业部 | 卖方营业部 |\n`;
    output += `|---------|-----------|------------|-------------|-----------|----------|\n`;
    for (const trade of trades) {
      output += `| ${shown(trade.ts_code)} | ${parseNumber(trade.price)?.toFixed(2) ?? MISSING} | ${formatNumber(trade.vol)} | ${formatNumber(trade.amount)} | ${shorten(shown(trade.buyer), 20)} | ${shorten(shown(trade.seller), 20)} |\n`;
    }
    output += '\n';
  }

  // 股票活跃度统计（仅在查询全市场时显示）
  if (isWholeMarket) {
    const byStock = groupBy(data.filter(trade => trade.ts_code), trade => String(trade.ts_code));
    output += `## 📈 最活跃股票统计${partial}\n\n`;
    output += `### 🔥 大宗交易次数 TOP5\n\n`;
    output += `| 排名 | 股票代码 | 交易次数 | 累计成交量(万股) |\n`;
    output += `|-----|---------|--------|--------------|\n`;
    topFive(byStock).forEach(([code, trades], index) => {
      output += `| ${index + 1} | ${code} | ${trades.length} 次 | ${formatNumber(sumOf(trades.map(trade => trade.vol)))} |\n`;
    });
    output += '\n';
  }

  // 买卖营业部统计
  output += `## 🏆 活跃营业部统计${partial}\n\n`;
  for (const [title, side] of [['### 🟢 买方营业部 TOP5', 'buyer'], ['### 🔴 卖方营业部 TOP5', 'seller']] as const) {
    const top = topFive(groupBy(data.filter(trade => trade[side]), trade => String(trade[side])));
    if (!top.length) continue;
    output += `${title}\n\n`;
    output += `| 排名 | 营业部名称 | 交易次数 |\n`;
    output += `|-----|-----------|--------|\n`;
    top.forEach(([name, trades], index) => {
      output += `| ${index + 1} | ${shorten(name, 30)} | ${trades.length} 次 |\n`;
    });
    output += '\n';
  }

  output += `---\n\n*数据来源: Tushare Pro*`;
  return output + await resolveStockCodes(data.map(trade => trade.ts_code).filter(Boolean).map(String));
}

const topFive = (groups: ReadonlyMap<string, TushareRow[]>) =>
  [...groups].sort(([, a], [, b]) => b.length - a.length).slice(0, 5);

const shorten = (name: string, length: number) => (name.length > length ? `${name.slice(0, length - 3)}...` : name);

function formatNumber(value: unknown): string {
  return parseNumber(value)?.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) ?? MISSING;
}
