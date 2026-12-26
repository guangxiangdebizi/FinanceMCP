/**
 * Everyday names of the benchmark contracts, Chinese label first. CFTC's own names
 * mislead ("CRUDE OIL" is a small ICE contract, the benchmark is "WTI-PHYSICAL") and
 * change over time, while the codes stay. Checked against the report of 2026-12-21.
 */
const BENCHMARKS: readonly (readonly [code: string, label: string, ...names: string[]])[] = [
  ['088691', '黄金', 'gold'],
  ['084691', '白银', 'silver'],
  ['085692', '铜', 'copper'],
  ['076651', '铂金', 'platinum'],
  ['075651', '钯金', 'palladium'],
  ['067651', '原油', 'crude oil', 'wti', 'wti crude oil', 'wti原油', '美油', 'oil'],
  ['06765T', '布伦特原油', 'brent', 'brent crude oil', '布油'],
  ['023651', '天然气', 'natural gas', 'nat gas'],
  ['111659', '汽油', 'gasoline', 'rbob'],
  ['022651', '取暖油', 'heating oil', 'ulsd', '柴油'],
  ['098662', '美元指数', 'us dollar index', 'dollar index', 'usd index', 'dxy'],
  ['099741', '欧元', 'euro', 'euro fx', 'eur'],
  ['097741', '日元', 'japanese yen', 'yen', 'jpy'],
  ['096742', '英镑', 'british pound', 'pound', 'gbp'],
  ['092741', '瑞郎', 'swiss franc', 'chf', '瑞士法郎'],
  ['090741', '加元', 'canadian dollar', 'cad'],
  ['232741', '澳元', 'australian dollar', 'aud'],
  ['112741', '新西兰元', 'new zealand dollar', 'nzd', '纽元'],
  ['095741', '墨西哥比索', 'mexican peso', 'mxn'],
  ['13874A', '标普500', 's&p 500', 'e-mini s&p 500', 'sp500', '标普'],
  ['209742', '纳斯达克100', 'nasdaq 100', 'nasdaq-100', 'nasdaq', '纳指', '纳斯达克'],
  ['124603', '道琼斯', 'dow jones', 'djia', 'dow', '道指'],
  ['239742', '罗素2000', 'russell 2000', 'russell'],
  ['1170E1', 'VIX', 'vix futures', '恐慌指数'],
  ['042601', '2年期美债', 'ust 2y note', '2-year treasury', '两年期美债'],
  ['044601', '5年期美债', 'ust 5y note', '5-year treasury', '五年期美债'],
  ['043602', '10年期美债', 'ust 10y note', '10-year treasury', '十年期美债', '美债'],
  ['020601', '长期美债', 'ust bond', 'treasury bond', '30年期美债'],
  ['045601', '联邦基金利率', 'fed funds', 'federal funds'],
  ['134741', 'SOFR', 'sofr-3m', '3-month sofr'],
  ['133741', '比特币', 'bitcoin', 'btc'],
  ['146021', '以太坊', 'ether', 'ethereum', 'eth'],
  ['002602', '玉米', 'corn'],
  ['005602', '大豆', 'soybeans', 'soybean', '黄豆'],
  ['026603', '豆粕', 'soybean meal'],
  ['007601', '豆油', 'soybean oil'],
  ['001602', '小麦', 'wheat'],
  ['033661', '棉花', 'cotton'],
  ['080732', '糖', 'sugar', '白糖', '原糖'],
  ['083731', '咖啡', 'coffee'],
  ['073732', '可可', 'cocoa'],
  ['057642', '活牛', 'live cattle'],
  ['054642', '瘦肉猪', 'lean hogs', '生猪'],
];

export const BENCHMARK_LABELS = BENCHMARKS.map(([, label]) => label);

export function benchmarkOf(text: string): { readonly code: string; readonly label: string } | undefined {
  const asked = text.toLowerCase().replace(/\s+/g, ' ').replace(/\s?(期货|futures?)$/, '').trim();
  const found = BENCHMARKS.find(([, ...names]) => names.some(name => name.toLowerCase() === asked));
  return found && { code: found[0], label: found[1] };
}
