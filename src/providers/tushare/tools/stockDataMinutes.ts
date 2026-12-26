import { recordResult } from '../../../toolResult.js';
import { barNotices, factorsOf, numberColumn, quoteTable, shownTime, type QuoteColumn } from '../../../quotes/table.js';
import { until } from '../../../quotes/transform.js';
import { minutesFailure, prepareMinutesRequest, type StockDataMinutesArgs } from '../../../tools/stockDataDetail/minutesRequest.js';
import { convertUnit } from '../../../utils/units.js';
import { incompleteNotice } from '../client.js';
import { readMinuteQuotes } from '../quotes.js';
import { resolveStockCodes } from '../stockCodeResolver.js';

/** A 股分钟K线（stk_mins），时间是每根K线的收盘时刻。 */
export const stockDataMinutes = {
  async run(args: StockDataMinutesArgs) {
    try {
      const { plan, request, start, end } = prepareMinutesRequest(args);
      if (request.market !== 'cn') throw new Error('这个分钟线接口只有 A 股');
      const quotes = await readMinuteQuotes(request);
      const title = `# ${request.code} 分钟K线（${request.timeframe}，未复权）\n\n查询区间: ${shownTime(start)} 至 ${shownTime(end)}（北京时间）\n`;
      const bars = quotes && until(quotes.bars, end);
      if (!quotes || !bars || bars.times.length === 0) return recordResult(`${title}\n这段时间没有K线（非交易时段或停牌）。`, false);

      const { times, fields } = bars;
      const wan = fields.amount.map(value => (Number.isFinite(value) ? convertUnit(value, '元', '万元') : NaN));
      const columns: QuoteColumn[] = [
        { label: '时间', cell: index => shownTime(times[index]) },
        numberColumn('开盘', fields.open), numberColumn('最高', fields.high), numberColumn('最低', fields.low), numberColumn('收盘', fields.close),
        numberColumn('成交量(股)', fields.volume), numberColumn('成交额(万元)', wan, 2),
      ];
      const factors = await factorsOf(plan, bars, request, start, quotes.rows.map(row => row.close));
      const { text, count } = quoteTable(bars, columns, start, factors);
      const notices = incompleteNotice({ data: [...quotes.rows], truncated: quotes.truncated }, 'trade_time') + barNotices(bars, request.timeframe);
      const names = await resolveStockCodes([request.code]);
      return { content: [{ type: 'text', text: `${title}返回条数: ${count}\n\n${notices}${text}${factors.legend}${names}` }] };
    } catch (error) {
      console.error('获取分钟K线失败:', error);
      return minutesFailure(error);
    }
  },
};
