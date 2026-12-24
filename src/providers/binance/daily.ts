import { buildIndicators, filterDataToUserRange } from '../../tools/stockDataDetail/index.js';
import { prepareStockDataRequest, stockDataFailure, type StockDataArgs } from '../../tools/stockDataDetail/request.js';
import { fetchKlines, klineNotice, parseBinanceSymbol } from './klines.js';

/** 加密货币日线（Binance），输出样式与其他市场的默认表格一致。 */
export async function runCryptoDaily(input: StockDataArgs) {
  try {
    const {
      args, requestedIndicators, userStartDate, userEndDate, actualStartDate,
    } = prepareStockDataRequest(input);
    console.log(`使用 Binance 获取加密资产 ${args.code} 的逐日K线 (OHLCV)`);

    // 日期与符号解析
    const toYMD = (d: Date): string => {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      return `${y}${m}${day}`;
    };
    const ymdToStartMs = (s: string): number => Date.UTC(parseInt(s.slice(0,4)), parseInt(s.slice(4,6)) - 1, parseInt(s.slice(6,8)), 0, 0, 0, 0);
    const ymdToEndMs = (s: string): number => Date.UTC(parseInt(s.slice(0,4)), parseInt(s.slice(4,6)) - 1, parseInt(s.slice(6,8)), 23, 59, 59, 999);

    const symbol = parseBinanceSymbol(args.code);
    const startYmd = requestedIndicators.length > 0 ? actualStartDate : userStartDate;
    const allKlines = await fetchKlines({
      symbol, interval: '1d', startMs: ymdToStartMs(startYmd), endMs: ymdToEndMs(userEndDate), maxPages: 100,
    });

    let stockData = allKlines.map(row => {
      const openTime = Number(row[0]);
      const d = toYMD(new Date(openTime));
      return {
        trade_date: d,
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        vol: Number(row[5])
      } as Record<string, any>;
    });
    // 若未请求技术指标，才在此处严格按用户区间过滤；
    // 若请求了技术指标，需保留扩展区间用于计算，稍后再截回用户区间
    if (requestedIndicators.length === 0) {
      stockData = stockData.filter(r => r.trade_date >= userStartDate && r.trade_date <= userEndDate);
    }
    stockData.sort((a, b) => b.trade_date.localeCompare(a.trade_date));
    console.log(`Binance 分页返回 共${allKlines.length} 根K线，过滤后 ${stockData.length} 条记录`);
    
    // 计算技术指标
    const seriesOf = (field: string): number[] => stockData.map(row => Number(row[field])).reverse();
    const indicators = buildIndicators({ closes: seriesOf('close'), highs: seriesOf('high'), lows: seriesOf('low') }, requestedIndicators);
    if (requestedIndicators.length > 0) stockData = filterDataToUserRange(stockData, userStartDate, userEndDate);

    const notice = await klineNotice(symbol, allKlines, ymdToEndMs(userEndDate));

    // 表格输出（走默认分支样式）
    const fieldNameMap: Record<string, string> = {
      'trade_date': '交易日期',
      'open': '开盘',
      'close': '收盘',
      'high': '最高', 
      'low': '最低',
      'vol': '成交量'
    };
    let formattedData = '';
    if (stockData.length > 0) {
      const displayFields = ['trade_date', 'open', 'close', 'high', 'low', 'vol'];
      const headers = [...displayFields.map(field => fieldNameMap[field]), ...indicators.headers];
      formattedData = `| ${headers.join(' | ')} |\n|${headers.map(() => '--------').join('|')}|\n`;
      stockData.forEach((data, index) => {
        const cells = [...displayFields.map(field => data[field] ?? 'N/A'), ...indicators.cells(index)];
        formattedData += `| ${cells.join(' | ')} |\n`;
      });
    }
    return {
      content: [
        {
          type: "text",
          text: `# ${args.code} 加密货币行情数据\n\n${notice}${formattedData}${indicators.legend}`
        }
      ]
    };
  } catch (error) {
    console.error("获取股票数据失败:", error);
    return stockDataFailure(error);
  }
}
