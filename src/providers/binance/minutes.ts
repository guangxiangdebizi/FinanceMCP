import {
  fmt, minutesFailure, prepareMinutesRequest, safeNum, type StockDataMinutesArgs,
} from '../../tools/stockDataDetail/minutesRequest.js';
import { fetchKlines, klineNotice, parseBinanceSymbol } from './klines.js';

/** 加密币对分钟K线（Binance /api/v3/klines）。 */
export async function runCryptoMinutes(args: StockDataMinutesArgs) {
  try {
    const { startTime, endTime, freq } = prepareMinutesRequest(args);

    // 频率映射到 Binance interval
    const binanceIntervalMap: Record<string, string> = {
      '1min': '1m',
      '5min': '5m',
      '15min': '15m',
      '30min': '30m',
      '60min': '1h'
    };
    const interval = binanceIntervalMap[freq];
    if (!interval) {
      throw new Error(`不支持的频率：${args.freq}（Binance）`);
    }

    // 时间转换为毫秒（UTC）
    const toMs = (s: string): number => {
      const y = parseInt(s.slice(0, 4));
      const m = parseInt(s.slice(4, 6));
      const d = parseInt(s.slice(6, 8));
      const hh = parseInt(s.slice(8, 10));
      const mm = parseInt(s.slice(10, 12));
      const ss = parseInt(s.slice(12, 14));
      return Date.UTC(y, m - 1, d, hh, mm, ss, 0);
    };
    const startMs = toMs(startTime);
    const endMs = toMs(endTime);

    const symbol = parseBinanceSymbol(args.code);

    const allKlines = await fetchKlines({ symbol, interval, startMs, endMs, maxPages: 500 });

    // 转换为统一对象
    const toYMDHMS = (ms: number): string => {
      const d = new Date(ms);
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const mm = String(d.getUTCMinutes()).padStart(2, '0');
      const ss = String(d.getUTCSeconds()).padStart(2, '0');
      return `${y}-${m}-${dd} ${hh}:${mm}:${ss}`;
    };
    const rows = allKlines.map(row => {
      const openTime = Number(row[0]);
      return {
        trade_time: toYMDHMS(openTime),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        vol: Number(row[5])
      } as Record<string, any>;
    });

    rows.sort((a, b) => String(b.trade_time).localeCompare(String(a.trade_time)));

    // 输出
    let out = `# ${args.code} 分钟K线（${freq}，Binance）\n\n`;
    out += `查询区间: ${startTime} - ${endTime}\n`;
    out += `返回条数: ${rows.length}\n\n`;
    out += await klineNotice(symbol, allKlines, endMs);
    const headers = ['时间', '开盘', '最高', '最低', '收盘', '成交量'];
    out += `| ${headers.join(' | ')} |\n`;
    out += `|${headers.map(() => '--------').join('|')}|\n`;
    for (const r of rows) {
      out += `| ${r.trade_time} | ${fmt(safeNum(r.open))} | ${fmt(safeNum(r.high))} | ${fmt(safeNum(r.low))} | ${fmt(safeNum(r.close))} | ${r.vol == null ? 'N/A' : String(r.vol)} |\n`;
    }

    return { content: [{ type: 'text', text: out }] };
  } catch (err) {
    return minutesFailure(err);
  }
}
