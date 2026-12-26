import { recordResult } from '../../toolResult.js';
import { barNotices, factorsOf, quoteTable, shownTime } from '../../quotes/table.js';
import { until } from '../../quotes/transform.js';
import { minutesFailure, prepareMinutesRequest, type StockDataMinutesArgs } from '../../tools/stockDataDetail/minutesRequest.js';
import { ProviderError } from '../types.js';
import { candleColumns } from './daily.js';
import { haltNotice, parseBinanceSymbol, readCryptoBars } from './klines.js';

/** Minute candles, labelled with their opening time in UTC. */
export async function runCryptoMinutes(args: StockDataMinutesArgs) {
  try {
    const { plan, request, start, end } = prepareMinutesRequest(args);
    const found = await readCryptoBars(request);
    const symbol = found?.symbol ?? parseBinanceSymbol(request.code);
    const bars = found && until(found.bars, end);
    const title = `# ${symbol} 分钟K线（${request.timeframe}，Binance）\n\n查询区间: ${shownTime(start)} 至 ${shownTime(end)}（UTC）\n`;
    const notice = await haltNotice(symbol, bars?.times.at(-1), request.end);
    if (!found || !bars || bars.times.length === 0) return recordResult(`${title}返回条数: 0\n\n${notice || '这段时间没有K线。\n'}`, false);

    const factors = await factorsOf(plan, bars, request, start, found.quotes);
    const { text, count } = quoteTable(bars, candleColumns(bars, '开始时间(UTC)'), start, factors);
    return { content: [{ type: 'text', text: `${title}返回条数: ${count}\n\n${notice}${barNotices(bars, request.timeframe)}${text}${factors.legend}` }] };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    return minutesFailure(error);
  }
}
