/** Candles from Binance's public market data, in UTC. */
import { readHistory } from '../../quotes/history.js';
import { addDays, isIntraday, isOpenDay, localTime, marketToday } from '../../quotes/sessions.js';
import { currentStore } from '../../quotes/store.js';
import { alignTo, resample, withVwap } from '../../quotes/transform.js';
import type { BarRequest, Bars, Timeframe } from '../../quotes/types.js';
import { getJson } from '../openHttp.js';
import { ProviderError } from '../types.js';

const LABEL = 'Binance';
/**
 * Binance's official market-data-only host. Same responses as api.binance.com, no account
 * endpoints, and it also answers in places where the main host is blocked or returns 451.
 */
export const MARKET_DATA_HOST = 'https://data-api.binance.vision';

const TICKERS: Readonly<Record<string, string>> = {
  bitcoin: 'BTC', ethereum: 'ETH', tether: 'USDT', 'usd-coin': 'USDC', solana: 'SOL',
  binancecoin: 'BNB', ripple: 'XRP', cardano: 'ADA', polkadot: 'DOT', chainlink: 'LINK',
  litecoin: 'LTC', 'shiba-inu': 'SHIB', tron: 'TRX', toncoin: 'TON', 'bitcoin-cash': 'BCH',
  'ethereum-classic': 'ETC', dogecoin: 'DOGE',
  // Binance renamed NANO to XNO; the old NANOUSDT pair still answers with a price of 0.
  nano: 'XNO',
};
const COINS = new Set(Object.values(TICKERS));
/** Only to name the units; which pairs exist is for Binance to say. */
const QUOTES = ['USDT', 'USDC', 'FDUSD', 'TUSD', 'BUSD', 'EUR', 'TRY', 'BRL', 'JPY', 'BTC', 'ETH', 'BNB'];

const tickerOf = (name: string) => TICKERS[name.toLowerCase()] ?? name;

/** BTCUSDT, BTC-USDT, BTC/USDT, bitcoin.USDT, BTC or bitcoin. USD means USDT here. */
export function parseBinanceSymbol(raw: string): string {
  const text = String(raw || '').trim().toUpperCase();
  const cut = Math.max(...['.', '/', '-'].map(separator => text.lastIndexOf(separator)));
  const whole = tickerOf(text);
  if (cut < 0 || whole !== text) return COINS.has(whole) && whole !== 'USDT' ? `${whole}USDT` : whole;
  const [base, quote] = [tickerOf(text.slice(0, cut)), text.slice(cut + 1)];
  if (!/^[A-Z0-9]+$/.test(base) || !/^[A-Z0-9]{2,6}$/.test(quote)) {
    throw new ProviderError('invalid_input', '交易对格式应类似 BTCUSDT、BTC-USDT 或 bitcoin.USDT', undefined, '交易对格式应类似 BTCUSDT、BTC-USDT 或 bitcoin.USDT');
  }
  return `${base}${quote === 'USD' ? 'USDT' : quote}`;
}

export function unitsOf(symbol: string): Bars['units'] {
  const quote = QUOTES.find(name => symbol.endsWith(name) && symbol.length > name.length);
  return quote ? { volume: symbol.slice(0, -quote.length), amount: quote } : { volume: '基础币', amount: '计价币' };
}

const INTERVALS: Readonly<Partial<Record<Timeframe, { name: string; ms: number }>>> = {
  '1min': { name: '1m', ms: 60_000 }, '5min': { name: '5m', ms: 300_000 }, '15min': { name: '15m', ms: 900_000 },
  '30min': { name: '30m', ms: 1_800_000 }, '60min': { name: '1h', ms: 3_600_000 },
};
const DAY = { name: '1d', ms: 86_400_000 };
const PAGE = 1000;

/** Prices stay text, because 0.00000317 and 63350.10 both have to come out as the exchange wrote them. */
type Candle = { readonly time: string; readonly values: readonly string[] };
const COLUMNS = { open: 0, high: 1, low: 2, close: 3, volume: 4, amount: 5 } as const;

const toMs = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)));

async function fetchCandles(symbol: string, interval: { name: string; ms: number }, from: string, to: string): Promise<Candle[]> {
  const end = toMs(addDays(to, 1)) - 1;
  const candles: Candle[] = [];
  for (let cursor = toMs(from); cursor <= end;) {
    const query = new URLSearchParams({ symbol, interval: interval.name, startTime: String(cursor), endTime: String(end), limit: String(PAGE) });
    // The local store keeps finished days; today's candle must be fresh.
    const batch = await getJson(`${MARKET_DATA_HOST}/api/v3/klines?${query}`, { label: LABEL, ttlMs: 5_000 }).catch(error => { throw unknownPair(error); });
    if (!Array.isArray(batch)) throw new ProviderError('invalid_response', 'Binance 返回的 K 线数据格式异常');
    for (const [open, ...rest] of batch) candles.push({ time: localTime('UTC', Number(open)), values: [...rest.slice(0, 5), rest[6]].map(String) });
    if (batch.length < PAGE) break;
    cursor = Number(batch[batch.length - 1][0]) + interval.ms;
  }
  return candles;
}

/** The only parameter a caller controls is the pair, so a refused request means that it does not exist. */
function unknownPair(error: unknown): unknown {
  if (!(error instanceof ProviderError) || error.kind !== 'invalid_input') return error;
  const message = '交易对不存在或已下线，写法如 BTCUSDT、BTC-USDT 或 bitcoin.USDT';
  return new ProviderError('unsupported', message, undefined, message);
}

const BENCHMARK = 'BTCUSDT';

async function readCandles(symbol: string, timeframe: Timeframe, start: string, end: string): Promise<readonly Candle[]> {
  const interval = INTERVALS[timeframe] ?? DAY;
  const { rows } = await readHistory<Candle>(currentStore(), {
    key: ['binance', 'klines', symbol, interval.name].join('|'),
    start,
    end,
    finalUntil: addDays(marketToday('crypto'), -1),
    fetch: async (from, to) => ({ rows: await fetchCandles(symbol, interval, from, to) }),
  });
  return rows;
}

const series = (candles: readonly Candle[], name: keyof typeof COLUMNS) => Float64Array.from(candles, ({ values }) => Number(values[COLUMNS[name]]));

export interface CryptoBars {
  readonly symbol: string;
  readonly bars: Bars;
  /** Close prices as the exchange wrote them. */
  readonly quotes: readonly string[];
}

/** Undefined when there is no candle in the range. */
export async function readCryptoBars(request: BarRequest): Promise<CryptoBars | undefined> {
  const { timeframe, start, end } = request;
  const symbol = parseBinanceSymbol(request.code);
  const wanted = ['index_open', 'index_close', 'index500_open', 'index500_close'].filter(name => request.fields?.has(name));
  const [candles, reference] = await Promise.all([
    readCandles(symbol, timeframe, start, end),
    wanted.length > 0 ? readCandles(BENCHMARK, timeframe, start, end) : [],
  ]);
  if (candles.length === 0) return undefined;

  const intraday = isIntraday(timeframe);
  const shorten = (time: string) => (intraday ? time : time.slice(0, 8));
  const times = candles.map(candle => shorten(candle.time));
  const dates = reference.map(candle => shorten(candle.time));
  const fields = withVwap(Object.fromEntries(Object.keys(COLUMNS).map(name => [name, series(candles, name as keyof typeof COLUMNS)])));
  const benchmark = Object.fromEntries(wanted.map(name => (
    [name, alignTo(times, { times: dates, values: series(reference, name.endsWith('open') ? 'open' : 'close') })]
  )));
  const newest = candles[candles.length - 1].time;
  const live = intraday
    ? localTime('UTC', Date.now() - INTERVALS[timeframe]!.ms) < newest
    : isOpenDay('crypto', newest.slice(0, 8));
  const bars: Bars = {
    code: symbol, times, fields: { ...fields, ...benchmark }, units: unitsOf(symbol), adjust: 'none', live,
    notes: wanted.length > 0 ? [`基准：${BENCHMARK}`] : [],
  };
  return { symbol, bars: resample(bars, timeframe), quotes: candles.map(candle => candle.values[COLUMNS.close]) };
}

const STALE_DAYS = 2;

/**
 * A halted pair keeps serving its old candles, or none, without saying so. Returns
 * the line that tells the caller, or '' when the candles reach the requested end.
 */
export async function haltNotice(symbol: string, newest: string | undefined, end: string): Promise<string> {
  const expected = [end, marketToday('crypto')].sort()[0];
  if (newest !== undefined && newest.slice(0, 8) >= addDays(expected, -STALE_DAYS)) return '';

  let halted = false;
  try {
    const info = await getJson(`${MARKET_DATA_HOST}/api/v3/exchangeInfo?${new URLSearchParams({ symbol })}`, { label: LABEL, ttlMs: 600_000 });
    const status = info?.symbols?.[0]?.status;
    halted = typeof status === 'string' && status !== 'TRADING';
  } catch {
    // The status only improves the wording; the candles already in hand still stand.
  }

  const lastDay = newest === undefined ? '' : newest.slice(0, 8).replace(/(....)(..)(..)/, '$1-$2-$3');
  if (halted) return `> ⚠️ ${symbol} 在 Binance 已停止交易${lastDay ? `，最后一根K线是 ${lastDay}，之后没有行情` : ''}。\n\n`;
  return newest === undefined ? `Binance 在所查区间没有 ${symbol} 的K线。\n\n` : '';
}


