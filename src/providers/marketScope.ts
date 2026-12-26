/**
 * An interface may cover one market only, while its title shares every other word
 * with a question about another one: "中国10年期国债收益率" is not answered by the
 * US yield curve. Such interfaces declare their market, and this table says how a
 * question names it or a different one.
 */
const COUNTRIES = '中国|国内|人民银行|LPR|SHIBOR|香港|HIBOR|台湾|日本|韩国|印度|越南|新加坡|欧洲|欧元区|欧央行|德国|法国|英国|意大利|俄罗斯|巴西|加拿大|澳大利亚|澳洲|瑞士';
const STOCK_MARKETS = 'A\\s*股|沪深|上证|深证|科创板|创业板|北交所|港股|港交所|日股|台股|\\d{6}\\.(?:SH|SZ|BJ)|\\d{4,5}\\.HK';
const words = (...alternatives: string[]) => new RegExp(alternatives.join('|'), 'i');

const MARKETS = {
  美国: {
    named: words('美国|美债|美联储|美元|美股|联邦基金|纳斯达克|标普|道琼斯|\\b(?:SOFR|EFFR|OBFR|CFTC|COT|VIX|FED)\\b'),
    others: words(COUNTRIES, STOCK_MARKETS),
  },
  美股: {
    named: words('美股|美国|纳斯达克|纽交所|\\b(?:SEC|EDGAR|10-?K|10-?Q|8-?K|20-?F|US)\\b'),
    others: words(STOCK_MARKETS),
  },
  加密货币: {
    named: words('加密|数字货币|虚拟货币|币圈|币安|币价|比特币|以太|狗狗币|稳定币|\\b(?:BTC|ETH|SOL|XRP|DOGE|BNB|USDT|USDC|AAVE|crypto)'),
    others: words(STOCK_MARKETS, '美股|股市|大盘|\\bVIX\\b'),
  },
} as const;

export type MarketName = keyof typeof MARKETS;

/** `named`: the question is about this market, or the interface has no limit. `open`: it names none. `other`: it names a different one. */
export function marketFit(market: MarketName | undefined, question: string): 'named' | 'open' | 'other' {
  const normalized = question.normalize('NFKC');
  if (!market || MARKETS[market].named.test(normalized)) return 'named';
  return MARKETS[market].others.test(normalized) ? 'other' : 'open';
}
