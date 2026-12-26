import { recordResult } from '../../toolResult.js';
import { barNotices, factorsOf, numberColumn, quoteTable, shownTime, TIMEFRAME_LABELS, type QuoteColumn } from '../../quotes/table.js';
import type { Bars } from '../../quotes/types.js';
import { prepareStockDataRequest, stockDataFailure, type StockDataArgs } from '../../tools/stockDataDetail/request.js';
import { ProviderError } from '../types.js';
import { haltNotice, parseBinanceSymbol, readCryptoBars } from './klines.js';

export function candleColumns({ times, fields, units }: Bars, timeLabel: string): QuoteColumn[] {
  return [
    { label: timeLabel, cell: index => shownTime(times[index]) },
    numberColumn('开盘', fields.open),
    numberColumn('收盘', fields.close),
    numberColumn('最高', fields.high),
    numberColumn('最低', fields.low),
    numberColumn(`成交量(${units.volume})`, fields.volume),
    numberColumn(`成交额(${units.amount})`, fields.amount, 2),
  ];
}

/** Daily, weekly and monthly candles; a day is a UTC day. */
export async function runCryptoDaily(input: StockDataArgs) {
  try {
    const { plan, request, start } = prepareStockDataRequest(input);
    const found = await readCryptoBars(request);
    const symbol = found?.symbol ?? parseBinanceSymbol(request.code);
    const notice = await haltNotice(symbol, found?.bars.times.at(-1), request.end);
    const title = `# ${symbol} 加密货币行情数据（${TIMEFRAME_LABELS[request.timeframe]}，按 UTC 划分）\n\n${notice}`;
    if (!found) return recordResult(title, false);

    const factors = await factorsOf(plan, found.bars, request, start, found.quotes);
    const { text } = quoteTable(found.bars, candleColumns(found.bars, '交易日期'), start, factors);
    return { content: [{ type: 'text', text: `${title}${barNotices(found.bars, request.timeframe)}${text}${factors.legend}` }] };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    return stockDataFailure(error);
  }
}
