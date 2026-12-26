import type { Universe } from '../../quotes/types.js';
import { getJson } from '../openHttp.js';
import { num } from '../openCatalog.js';
import type { BarSource } from '../extension.js';
import { ProviderError } from '../types.js';
import { MARKET_DATA_HOST, readCryptoBars } from './klines.js';

const QUOTE = 'USDT';
const DEFAULT_SIZE = 50;

/** Hardly moves and trades at one dollar. This also catches the stablecoins that did not exist when it was written. */
function isPegged(item: { lastPrice: unknown; highPrice: unknown; lowPrice: unknown }): boolean {
  const [last, high, low] = [item.lastPrice, item.highPrice, item.lowPrice].map(num);
  return !last || !high || !low || (Math.abs(last - 1) < 0.02 && high / low - 1 < 0.01);
}

/** The pairs with the highest turnover of the last 24 hours. */
async function mostTraded(size: number, signal?: AbortSignal): Promise<Universe> {
  const items: any[] = await getJson(`${MARKET_DATA_HOST}/api/v3/ticker/24hr?type=MINI`, { label: 'Binance', ttlMs: 600_000, signal });
  const pairs = items.filter(item => String(item.symbol).endsWith(QUOTE) && !isPegged(item))
    .sort((a, b) => (num(b.quoteVolume) ?? 0) - (num(a.quoteVolume) ?? 0))
    .slice(0, size);
  return { label: `Binance 成交额前 ${pairs.length} 的 ${QUOTE} 交易对（不含稳定币）`, market: 'crypto', codes: pairs.map(item => String(item.symbol)) };
}

export const binanceQuotes: BarSource = {
  markets: ['crypto'],
  supports: ({ market, adjust }) => market === 'crypto' && (adjust ?? 'none') === 'none',
  async bars(request) {
    const found = await readCryptoBars(request);
    if (!found) throw new ProviderError('empty', `Binance 在所查区间没有 ${request.code} 的K线`);
    return found.bars;
  },
  universes: 'crypto:50（24 小时成交额前 50 的 USDT 交易对，数字可改）',
  async universe(name, _date, ctx) {
    const size = /^crypto(?::(\d{1,3}))?$/i.exec(name.trim());
    return size ? mostTraded(Number(size[1] ?? DEFAULT_SIZE), ctx.signal) : undefined;
  },
};
