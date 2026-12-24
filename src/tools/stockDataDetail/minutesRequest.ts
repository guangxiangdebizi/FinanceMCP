import { failed } from '../../utils/failure.js';
/** stock_data_minutes 的来源无关部分：时间、频率、市场的归一化与校验，以及失败文案。 */
export type StockDataMinutesArgs = {
  code: string;
  market_type: string;
  start_datetime: string;
  end_datetime: string;
  freq: string;
};

export function toStockDataMinutesArgs(args: Readonly<Record<string, any>>): StockDataMinutesArgs {
  return {
    code: String(args?.code),
    market_type: String(args?.market_type),
    start_datetime: String(args?.start_datetime),
    end_datetime: String(args?.end_datetime),
    freq: String(args?.freq),
  };
}

export function prepareMinutesRequest(args: StockDataMinutesArgs) {
  // 归一化时间：转为 YYYYMMDDHHmmss（剔除非数字）
  const normalizeDT = (v: string) => v.replace(/[^0-9]/g, '').padEnd(14, '0').slice(0, 14);
  const startTime = normalizeDT(args.start_datetime);
  const endTime = normalizeDT(args.end_datetime);
  if (startTime.length !== 14 || endTime.length !== 14) {
    throw new Error('起止时间格式不正确，请使用 YYYYMMDDHHmmss 或 YYYY-MM-DD HH:mm:ss');
  }
  if (endTime <= startTime) {
    throw new Error('结束时间必须大于起始时间');
  }

  // 归一化频率
  const rawFreq = String(args.freq || '').trim().toLowerCase();
  const freqMap: Record<string, string> = {
    '1min': '1min', '1m': '1min',
    '5min': '5min', '5m': '5min',
    '15min': '15min', '15m': '15min',
    '30min': '30min', '30m': '30min',
    '60min': '60min', '60m': '60min', '1h': '60min'
  };
  // 兼容 1MIN/5MIN 等写法（统一转小写再映射）
  const normalizedFreq = freqMap[rawFreq] || freqMap[rawFreq.replace('min', 'min')] || freqMap[rawFreq.replace('minute', 'min')] || rawFreq;
  const freq = normalizedFreq;
  const allowed = new Set(['1min', '5min', '15min', '30min', '60min']);
  if (!allowed.has(freq)) {
    throw new Error(`不支持的频率：${args.freq}，允许值：1MIN/5MIN/15MIN/30MIN/60MIN`);
  }

  // 市场分支
  const market = String(args.market_type || '').trim().toLowerCase();
  if (!['cn', 'crypto'].includes(market)) {
    throw new Error(`不支持的 market_type: ${args.market_type}，仅支持 'cn' 或 'crypto'`);
  }

  return { startTime, endTime, freq, market };
}

export function minutesFailure(err: unknown) {
  return failed(err, {
    content: [{
      type: 'text',
      text: `获取分钟K线失败：${err instanceof Error ? err.message : String(err)}`
    }],
    isError: true
  });
}

export function safeNum(v: any): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
export function fmt(n: number | null, d = 2): string {
  return n == null ? 'N/A' : n.toFixed(d);
}
