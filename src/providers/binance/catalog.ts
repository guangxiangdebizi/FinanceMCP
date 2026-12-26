import { columns, createOpenCatalog, limitProperty, num, type OpenEndpoint, query } from '../openCatalog.js';
import { ProviderError } from '../types.js';
import { MARKET_DATA_HOST, parseBinanceSymbol } from './klines.js';

const CATEGORY = '加密货币';

function symbolOf(value: unknown): string {
  let symbol = '';
  try {
    symbol = parseBinanceSymbol(String(value));
  } catch (error) {
    throw new ProviderError('invalid_input', (error as Error).message);
  }
  if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new ProviderError('invalid_input', '交易对格式应类似 BTCUSDT 或 BTC-USDT');
  return symbol;
}

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'ticker_24h',
    title: '币安现货 24 小时行情',
    summary: '一个或多个交易对的最新价、24 小时涨跌幅、最高最低价和成交额',
    category: CATEGORY,
    aliases: '比特币 以太坊 现价 最新价 实时 价格 涨跌 币价 btc eth 虚拟货币 数字货币 binance',
    market: '加密货币',
    properties: {
      symbols: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 30 }, description: "交易对列表，如 ['BTCUSDT','ETH-USDT']，最多 20 个" },
    },
    required: ['symbols'],
    async run(args, client) {
      if (args.symbols.length > 20) throw new ProviderError('invalid_input', '一次最多查询 20 个交易对');
      const symbols = [...new Set((args.symbols as unknown[]).map(symbolOf))];
      // Without the status filter a halted pair comes back with the price of its last trade, which may be years old.
      const body: any[] = await client.json(`${MARKET_DATA_HOST}/api/v3/ticker/24hr?${query({ symbols: JSON.stringify(symbols), symbolStatus: 'TRADING' })}`, { ttlMs: 5_000 });
      const halted = symbols.filter(symbol => !body.some(item => item.symbol === symbol));
      if (halted.length === symbols.length) throw new ProviderError('empty', `${halted.join('、')} 已在 Binance 停止交易，没有实时行情`);
      return {
        table: {
          title: '币安现货 24 小时行情',
          columns: columns(
            ['symbol', '交易对'], ['last', '最新价', 'number'], ['change', '涨跌幅', 'number', '%'], ['high', '最高', 'number'],
            ['low', '最低', 'number'], ['quoteVolume', '成交额（计价币）', 'number'], ['volume', '成交量（基础币）', 'number'],
          ),
          rows: body.map(item => ({
            symbol: item.symbol, last: num(item.lastPrice), change: num(item.priceChangePercent), high: num(item.highPrice),
            low: num(item.lowPrice), quoteVolume: num(item.quoteVolume), volume: num(item.volume),
          })),
        },
        notes: halted.length ? [`${halted.join('、')} 已在 Binance 停止交易，没有列出`] : [],
      };
    },
  },
  {
    name: 'order_book',
    title: '币安现货盘口深度',
    summary: '交易对当前的买卖挂单',
    category: CATEGORY,
    aliases: '盘口 深度 挂单 买一 卖一 流动性 binance depth',
    market: '加密货币',
    properties: { symbol: { type: 'string', maxLength: 30, description: '交易对，如 BTCUSDT' }, limit: limitProperty(10, 100) },
    required: ['symbol'],
    async run(args, client) {
      const symbol = symbolOf(args.symbol);
      const body = await client.json(`${MARKET_DATA_HOST}/api/v3/depth?${query({ symbol, limit: args.limit ?? 10 })}`, { ttlMs: 5_000 });
      const level = (side: string, items: any[]) => items.map(([price, size]) => ({ side, price: num(price), size: num(size) }));
      const rows = [...level('买', body.bids), ...level('卖', body.asks)];
      if (rows.length === 0) throw new ProviderError('empty', `${symbol} 没有挂单，这个交易对可能已在 Binance 停止交易`);
      return {
        table: { title: `${symbol} 盘口`, columns: columns(['side', '方向'], ['price', '价格', 'number'], ['size', '数量', 'number']), rows },
      };
    },
  },
];

export const binanceCatalog = createOpenCatalog('binance', 'Binance', ENDPOINTS);
