import { columns, createOpenProvider, limitProperty, matching, num, type OpenClient, type OpenEndpoint, percent, query, utcMinute } from '../openCatalog.js';
import { ProviderError } from '../types.js';

const GAMMA = 'https://gamma-api.polymarket.com';
const DATA = 'https://data-api.polymarket.com/v2';
const CLOB = 'https://clob.polymarket.com';
const CATEGORY = '预测市场';
const NOTE = '概率由成交价换算，反映交易者押注，不是官方预测；成交稀少的市场参考价值低';

const MARKET = [
  ['question', '问题'], ['odds', '各结果概率'], ['volume24h', '24小时成交额', 'number', 'USD'], ['endDate', '截止日（美东）', 'date'],
  ['volume', '累计成交额', 'number', 'USD'], ['liquidity', '流动性', 'number', 'USD'], ['slug', '市场 slug'], ['eventSlug', '事件 slug'],
] as const;
const MARKET_COLUMNS = columns(...MARKET);
/** Only an event also contains markets that are settled or not open yet. */
const EVENT_COLUMNS = columns(...MARKET.slice(0, 2), ['status', '状态'], ...MARKET.slice(2));
const SLUG = { type: 'string', maxLength: 200, description: '市场 slug，取自本数据源其他接口结果的“市场 slug”列' };
const OUTCOME = { type: 'string', maxLength: 100, description: '结果名称，如 Yes；不填取第一个结果' };

/** Twenty busy events already weigh over a megabyte. */
const SEARCHED_EVENTS = 20;

const slugOf = (value: unknown) => matching(value, /^[\w.-]{1,200}$/, 'slug 只能包含字母、数字、连字符、点和下划线');

function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  try {
    const parsed: unknown = JSON.parse(String(value));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/** Upstream counts in millionths of a dollar. */
const dollars = (value: unknown) => {
  const amount = num(value);
  return amount === undefined ? undefined : Math.round(amount);
};

const NEW_YORK_DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' });

/** Midnight UTC stands for a plain date. Every other deadline is a New York time, and 00:00 there closes the day before. */
function deadline(value: unknown): string | undefined {
  const time = Date.parse(String(value));
  if (Number.isNaN(time)) return undefined;
  return String(value).includes('T00:00:00') ? String(value).slice(0, 10) : NEW_YORK_DAY.format(time - 1);
}

function statusOf(market: any): string {
  if (market.closed === true) return '已结算';
  if (market.active !== true) return '未开盘';
  return market.umaResolutionStatus ? '结果待确认' : '进行中';
}

function toRow(market: any, eventSlug?: string) {
  const prices = list(market.outcomePrices);
  return {
    question: market.question,
    odds: list(market.outcomes).map((name, index) => `${name} ${percent(prices[index]) ?? '-'}%`).join(' / '),
    volume24h: dollars(market.volume24hr),
    volume: dollars(market.volumeNum ?? market.volume),
    liquidity: dollars(market.liquidityNum ?? market.liquidity),
    endDate: deadline(market.endDate),
    status: statusOf(market),
    slug: market.slug,
    eventSlug: eventSlug ?? market.events?.[0]?.slug,
  };
}

const isOpen = (market: any) => market.active === true && market.closed !== true;

/** Newer markets are traded by position ID, older ones by CLOB token ID. */
async function resolveOutcome(args: Readonly<Record<string, any>>, client: OpenClient) {
  const market = await client.json(`${GAMMA}/markets/slug/${encodeURIComponent(slugOf(args.slug))}`);
  const outcomes = list(market.outcomes);
  if (outcomes.length === 0) throw new ProviderError('invalid_response', 'Polymarket 没有给出这个市场的结果列表，请稍后再试');
  const index = args.outcome ? outcomes.findIndex(name => name.toLowerCase() === String(args.outcome).trim().toLowerCase()) : 0;
  const token = list(market.version === 'v2' ? market.positionIds : market.clobTokenIds)[index];
  if (!token) throw new ProviderError('invalid_input', `没有这个结果，可用：${outcomes.join('、')}`);
  return { title: `${market.question} · ${outcomes[index]}`, token };
}

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'search',
    title: 'Polymarket 预测市场概率搜索',
    summary: '按关键词找进行中的预测市场，返回各结果的隐含概率和成交额',
    category: CATEGORY,
    aliases: '预测 预期 概率 赔率 押注 选举 大选 胜选 冠军 胜率 美联储 降息 加息 比特币 事件 polymarket prediction market odds',
    properties: {
      keyword: { type: 'string', maxLength: 100, description: '英文关键词，如 fed、bitcoin、recession' },
      limit: limitProperty(20, 50),
    },
    required: ['keyword'],
    async run(args, client) {
      const body = await client.json(`${GAMMA}/public-search?${query({ q: args.keyword, limit_per_type: SEARCHED_EVENTS, events_status: 'active' })}`);
      const { hasMore, totalResults } = body.pagination; // `events` is missing when nothing matches, this is not
      const rows = (body.events ?? [])
        .flatMap((event: any) => (event.markets ?? []).filter(isOpen).map((market: any) => toRow(market, event.slug)))
        .sort((left: any, right: any) => (right.volume24h ?? 0) - (left.volume24h ?? 0));
      return {
        table: { title: `Polymarket：${args.keyword}`, columns: MARKET_COLUMNS, rows: rows.slice(0, args.limit ?? 20), total: rows.length },
        notes: [NOTE, ...(hasMore ? [`只统计了最相关的 ${SEARCHED_EVENTS} 个事件，匹配的事件共有 ${totalResults} 个；换用更具体的关键词可以缩小范围`] : [])],
      };
    },
  },
  {
    name: 'top_markets',
    title: 'Polymarket 热门预测市场',
    summary: '进行中的预测市场，按 24 小时成交额排序',
    category: CATEGORY,
    aliases: '预测 热门 榜单 最火 大家在押什么 概率 polymarket trending',
    properties: { limit: limitProperty(20, 100) },
    async run(args, client) {
      const body = await client.json(`${GAMMA}/markets?${query({ limit: args.limit ?? 20, active: true, closed: false, order: 'volume24hr', ascending: false })}`);
      return { table: { title: 'Polymarket 24 小时成交额排名', columns: MARKET_COLUMNS, rows: body.map((market: any) => toRow(market)) }, notes: [NOTE] };
    },
  },
  {
    name: 'event',
    title: 'Polymarket 单个事件的全部结果',
    summary: '一个事件下所有市场的概率和状态，例如某次美联储会议的各种结果',
    category: CATEGORY,
    aliases: '预测 事件 概率分布 会议 选举 polymarket event',
    properties: { slug: { ...SLUG, description: '事件 slug，取自 polymarket.search 的“事件 slug”列，或网址 polymarket.com/event/ 后面的部分' } },
    required: ['slug'],
    async run(args, client) {
      const [event] = await client.json(`${GAMMA}/events?${query({ slug: slugOf(args.slug) })}`);
      if (!event) throw new ProviderError('invalid_input', '没有这个事件，请先用 polymarket.search 查 slug');
      const markets: any[] = event.markets ?? [];
      const priced = markets.filter(market => list(market.outcomePrices).length > 0);
      // Settled outcomes stay visible, but after the open ones: their 100% is a result, not a forecast.
      const chance = (market: any) => num(list(market.outcomePrices)[0]) ?? 0;
      const ranked = [...priced].sort((left, right) => Number(isOpen(right)) - Number(isOpen(left)) || chance(right) - chance(left));
      const settled = priced.filter(market => market.closed === true).length;
      return {
        table: { title: event.title, columns: EVENT_COLUMNS, rows: ranked.map(market => toRow(market, event.slug)) },
        notes: [
          NOTE,
          ...(settled ? [`${settled} 个市场已结算，它们的 100% 或 0% 是最终结果，不是概率`] : []),
          ...(priced.length < markets.length ? [`另有 ${markets.length - priced.length} 个市场还没有价格，没有列出`] : []),
        ],
      };
    },
  },
  {
    name: 'price_history',
    title: 'Polymarket 概率走势',
    summary: '某个预测市场中一个结果的历史概率',
    category: CATEGORY,
    aliases: '预测 概率 历史 走势 变化 曲线 polymarket history',
    properties: {
      slug: SLUG,
      outcome: OUTCOME,
      interval: { type: 'string', enum: ['1d', '1w', '1m'], description: '时间范围，默认 1w' },
      limit: limitProperty(50, 500),
    },
    required: ['slug'],
    async run(args, client) {
      const { title, token } = await resolveOutcome(args, client);
      const body = await client.json(`${DATA}/prices-history?${query({ token_id: token, interval: args.interval ?? '1w' })}`);
      const points: any[] = body.data;
      // Upstream leaves out quiet stretches, so equal steps in the list are not equal steps in time.
      const count = Math.min(points.length, args.limit ?? 50);
      const picked = Array.from({ length: count }, (_, index) => points[points.length - 1 - Math.floor(index * points.length / count)]);
      return {
        table: {
          title,
          columns: columns(['time', '时间(UTC)', 'date'], ['probability', '概率', 'number', '%']),
          rows: picked.map(point => ({ time: utcMinute(point.timestamp, '秒'), probability: percent(point.price) })),
        },
        notes: [NOTE, ...(count < points.length ? [`从 ${points.length} 个数据点中按先后顺序均匀抽取 ${count} 个，最新在前，相邻两行的时间间隔不一定相同`] : [])],
      };
    },
  },
  {
    name: 'order_book',
    title: 'Polymarket 盘口',
    summary: '某个结果当前的买卖挂单，用来判断概率背后有多少资金',
    category: CATEGORY,
    aliases: '预测 盘口 深度 挂单 polymarket order book',
    properties: { slug: SLUG, outcome: OUTCOME, limit: limitProperty(10, 50) },
    required: ['slug'],
    async run(args, client) {
      const { title, token } = await resolveOutcome(args, client);
      const book = await client.json(`${CLOB}/book?${query({ token_id: token })}`, { ttlMs: 5_000 });
      const level = (side: string, sign: number) => book[side === '买' ? 'bids' : 'asks']
        .map((item: any) => ({ side, price: percent(item.price), size: num(item.size) }))
        .sort((left: any, right: any) => sign * (left.price - right.price))
        .slice(0, args.limit ?? 10);
      return {
        table: {
          title,
          columns: columns(['side', '方向'], ['price', '价格', 'number', '%'], ['size', '份数', 'number']),
          rows: [...level('买', -1), ...level('卖', 1)],
        },
        notes: ['每份在结果成真时兑付 1 美元，价格即隐含概率'],
      };
    },
  },
];

export const polymarketProvider = createOpenProvider('polymarket', 'Polymarket', ENDPOINTS);
