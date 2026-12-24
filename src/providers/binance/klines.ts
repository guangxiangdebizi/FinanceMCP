const ID_TO_TICKER: Record<string, string> = {
  'bitcoin': 'BTC', 'ethereum': 'ETH', 'tether': 'USDT', 'usd-coin': 'USDC', 'solana': 'SOL',
  'binancecoin': 'BNB', 'ripple': 'XRP', 'cardano': 'ADA', 'polkadot': 'DOT', 'chainlink': 'LINK',
  'litecoin': 'LTC', 'shiba-inu': 'SHIB', 'tron': 'TRX', 'toncoin': 'TON', 'bitcoin-cash': 'BCH',
  'ethereum-classic': 'ETC',
  // Binance renamed NANO to XNO; the old NANOUSDT pair still answers with a price of 0.
  'nano': 'XNO'
};
/**
 * Binance's official market-data-only host. Same responses as api.binance.com, no account
 * endpoints, and it also answers in places where the main host is blocked or returns 451.
 */
export const MARKET_DATA_HOST = 'https://data-api.binance.vision';
const VALID_QUOTES = new Set(['USDT', 'USDC', 'FDUSD', 'TUSD', 'BUSD', 'BTC', 'ETH']);

/** 兼容 BTCUSDT / BTC-USDT / BTC/USDT / coinid.USDT，USD 自动映射为 USDT。 */
export function parseBinanceSymbol(raw: string): string {
  const upper = String(raw || '').trim().toUpperCase();
  if (!upper.includes('-') && !upper.includes('/') && !upper.includes('.')) return upper;

  let base = '';
  let quote = '';
  if (upper.includes('-') || upper.includes('/')) {
    [base, quote] = upper.split(upper.includes('-') ? '-' : '/');
  } else {
    const [id, vs] = upper.split('.');
    base = ID_TO_TICKER[id.toLowerCase()] || id;
    quote = vs;
  }
  if (quote === 'USD') quote = 'USDT';
  if (!VALID_QUOTES.has(quote)) {
    throw new Error(`不支持的报价资产: ${quote}。支持: ${Array.from(VALID_QUOTES).join(', ')}`);
  }
  return `${base}${quote}`;
}

async function klineError(response: Response, symbol: string): Promise<Error> {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await response.text();
    return new Error(`Binance K线请求失败: ${response.status}${text ? ` - ${text}` : ''}`);
  }
  const body: any = await response.json();
  const message = body?.msg || `HTTP ${response.status}`;
  if (Number(body?.code) === -1121 || /invalid symbol/i.test(String(message))) {
    return new Error(`Binance 无效交易对: ${symbol}。该币对在 Binance 不存在或已下线，请更换有效币对（例如：BTCUSDT、ETHUSDT、SOLUSDT）。也支持 BTC-USDT、BTC/USDT、或 coinid.USDT 写法。`);
  }
  return new Error(`Binance K线请求失败: ${response.status} - ${message}`);
}

/** 分页拉取 K 线；maxPages 是防止无限循环的安全上限。 */
export async function fetchKlines(options: {
  symbol: string;
  interval: string;
  startMs: number;
  endMs: number;
  maxPages: number;
}): Promise<any[]> {
  const { symbol, interval, endMs, maxPages } = options;
  const klines: any[] = [];
  let cursor = options.startMs;
  for (let page = 0; cursor < endMs && page < maxPages; page += 1) {
    const url = `${MARKET_DATA_HOST}/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&startTime=${cursor}&endTime=${endMs}&limit=1000`;
    const response = await fetch(url);
    if (!response.ok) throw await klineError(response, symbol);

    const batch = await response.json();
    if (!Array.isArray(batch)) throw new Error('Binance 返回的 K 线数据格式异常');
    if (batch.length === 0) break;
    klines.push(...batch);
    const lastOpenTime = Number(batch[batch.length - 1][0]);
    if (!(lastOpenTime > cursor) || batch.length < 1000) break;
    cursor = lastOpenTime + 1; // 下一页从最后一根K线的下一毫秒开始
  }
  return klines;
}

const STALE_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * A halted pair keeps serving its old candles, or none, without saying so. Returns
 * the line that tells the caller, or '' when the candles reach the requested end.
 */
export async function klineNotice(symbol: string, klines: readonly any[], endMs: number): Promise<string> {
  const newest = klines.length ? Number(klines[klines.length - 1][0]) : undefined;
  if (newest !== undefined && newest >= Math.min(endMs, Date.now()) - STALE_AFTER_MS) return '';

  let halted = false;
  try {
    const response = await fetch(`${MARKET_DATA_HOST}/api/v3/exchangeInfo?symbol=${encodeURIComponent(symbol)}`);
    const status = response.ok ? (await response.json() as any)?.symbols?.[0]?.status : undefined;
    halted = typeof status === 'string' && status !== 'TRADING';
  } catch {
    // The status only improves the wording; the candles already in hand still stand.
  }

  const lastDay = newest === undefined ? '' : new Date(newest).toISOString().slice(0, 10);
  if (halted) {
    return `> ⚠️ ${symbol} 在 Binance 已停止交易${lastDay ? `，最后一根K线是 ${lastDay}，之后没有行情` : ''}。\n\n`;
  }
  return newest === undefined ? `未找到相关数据：Binance 在所查区间没有 ${symbol} 的K线。\n\n` : '';
}
