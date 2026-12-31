import { isIsoDay } from '../../financial/time.js';
import { describeFailure } from '../../utils/failure.js';
import { columns, createOpenCatalog, matching, type OpenEndpoint, query } from '../openCatalog.js';
import type { SourceProvider } from '../extension.js';
import { ProviderError, type ProviderErrorKind } from '../types.js';
import { ASSETFEED_CREDENTIAL } from './config.js';

const API_URL = 'https://api.assetfeed.com/api/v2/get_chart_data';
const DAYS = [3, 7, 14, 30, 90, 180, 365];
const ASSET_CLASSES = ['stock', 'etf', 'crypto', 'forex', 'commodity'];

const FAILURES: Readonly<Record<number, readonly [ProviderErrorKind, string]>> = {
  401: ['auth', 'AssetFeed 拒绝了 API key'],
  402: ['quota', 'AssetFeed 请求额度已用完'],
  403: ['auth', '这个 AssetFeed key 不支持这么长的历史，请减小 days'],
  422: ['invalid_input', 'AssetFeed 没有这个标的的数据，请核对 symbol 和 asset_class；加密货币和大宗商品要用 slug，如 bitcoin'],
  429: ['rate_limit', 'AssetFeed 请求过于频繁，请稍后再试'],
};

/** Credits run out with the same 429 as the hourly limit; only the error code tells them apart. */
async function refusal(response: Response): Promise<ProviderError> {
  const error = await response.json().then(body => body?.error, () => undefined);
  if (response.status === 429 && error?.code === 'credits_exhausted') {
    const reset = /^\d{4}-\d{2}-\d{2}/.exec(String(error.resets_at))?.[0];
    const message = `AssetFeed 请求额度已用完${reset ? `，${reset}（UTC）恢复` : ''}`;
    return new ProviderError('quota', message, undefined, message);
  }
  const [kind, message] = FAILURES[response.status] ?? ['unavailable', `AssetFeed 返回 HTTP ${response.status}`];
  return new ProviderError(kind, message, undefined, message);
}

/** Coins and commodities go by lower-case slug, everything else by upper-case ticker or pair. */
function identifierOf(symbol: unknown, assetClass: string): string {
  const text = matching(symbol, /^[A-Za-z0-9][A-Za-z0-9./-]{0,63}$/, 'symbol 格式不对');
  if (assetClass === 'crypto' || assetClass === 'commodity') return text.toLowerCase();
  return (assetClass === 'forex' ? text.replace('/', '-') : text).toUpperCase();
}

type ChartRequest = { class: string; identifier: string; kind: 'mentions' | 'index'; days: number };
type ChartData = {
  kind?: unknown;
  asset?: { class?: unknown; identifier?: unknown };
  series?: { date?: unknown; value?: unknown }[];
};

function readSeries(data: ChartData | undefined, request: ChartRequest): Map<string, number> {
  if (!Array.isArray(data?.series) || (data.kind !== undefined && data.kind !== request.kind)
    || (data.asset !== undefined && (data.asset?.class !== request.class || data.asset?.identifier !== request.identifier))) {
    throw new ProviderError('invalid_response', 'AssetFeed 返回的序列与请求不符');
  }
  const seen = new Set<string>();
  const values = new Map<string, number>();
  for (const point of data.series) {
    const { date, value } = point ?? {};
    if (!isIsoDay(date) || seen.has(date)) {
      throw new ProviderError('invalid_response', 'AssetFeed 返回了无效或重复的日期');
    }
    seen.add(date);
    if (value === null) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0
      || (request.kind === 'mentions' ? !Number.isSafeInteger(value) : value > 100)) {
      throw new ProviderError('invalid_response', 'AssetFeed 返回了无效的提及次数或情绪指数');
    }
    values.set(date, value);
  }
  return values;
}

/**
 * One keyed GET. It does not use openHttp: that cache is shared by all callers and is
 * meant for credential-free data, and a redirect must never resend the key.
 */
async function series(key: string, params: ChartRequest, signal?: AbortSignal): Promise<Map<string, number>> {
  let response: Response;
  let body: { success?: unknown; data?: ChartData };
  try {
    const timeout = AbortSignal.timeout(20_000);
    response = await fetch(`${API_URL}?${query(params)}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw await refusal(response);
    body = await response.json();
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const kind = describeFailure(error)?.kind ?? 'unavailable';
    throw new ProviderError(kind, 'AssetFeed 请求失败');
  }
  if (body?.success !== true) {
    throw new ProviderError('invalid_response', 'AssetFeed 返回的内容无法识别');
  }
  return readSeries(body.data, params);
}

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'crowd_attention',
    title: '标的每日提及量与情绪指数',
    summary: '每次查询最多发出两次请求，消耗 AssetFeed 额度。股票、ETF、加密货币、外汇或商品的每日提及次数与情绪指数（0 极度看空，100 极度看多）。数据有延迟，不含价格，不是交易信号',
    category: '舆情情绪',
    aliases: '提及量 热度 讨论度 舆情 情绪 社交 散户 mentions buzz social sentiment crowd attention',
    properties: {
      symbol: { type: 'string', description: '股票和 ETF 用代码，如 NVDA、SPY；加密货币和大宗商品用英文 slug，如 bitcoin；外汇用货币对，如 EUR-USD' },
      asset_class: { type: 'string', enum: ASSET_CLASSES, description: '资产类别，默认 stock' },
      days: { type: 'integer', enum: DAYS, description: '回看天数，默认 7；能查多长取决于 AssetFeed 套餐，免费版 7 天' },
    },
    required: ['symbol'],
    async run(args, _client, ctx) {
      const key = ctx.credential(ASSETFEED_CREDENTIAL.field)?.trim();
      if (!key) throw new ProviderError('not_configured', '未配置 AssetFeed API key');
      const assetClass = args.asset_class ?? 'stock';
      const symbol = identifierOf(args.symbol, assetClass);
      const request = (kind: ChartRequest['kind']) => series(
        key,
        { class: assetClass, identifier: symbol, kind, days: args.days ?? 7 },
        ctx.signal,
      );
      const mentions = await request('mentions');
      // Posts can be too few for an index. The counts already paid for are still an answer.
      let indexMissing = false;
      const sentiment = await request('index').catch(error => {
        if (!(error instanceof ProviderError) || error.kind !== 'invalid_input') throw error;
        indexMissing = true;
        return new Map<string, number>();
      });
      const dates = [...new Set([...mentions.keys(), ...sentiment.keys()])].sort().reverse();
      return {
        table: {
          title: `${symbol} 提及量与情绪`,
          columns: columns(['date', '日期', 'date'], ['mentions', '提及次数', 'number'], ['sentiment', '情绪指数', 'number']),
          rows: dates.map(date => ({ date, mentions: mentions.get(date), sentiment: sentiment.get(date) })),
        },
        notes: [
          '数据来自 AssetFeed，有延迟，最新日期通常不是今天；缺失的日期不代表零',
          '情绪指数是当天和前两天的移动平均，当天结束（UTC）后才可知；与价格对照时只能解释之后的涨跌',
          '不含价格，不是交易信号',
          ...(indexMissing ? ['AssetFeed 没有这个标的的情绪指数，只列提及次数'] : []),
        ],
      };
    },
  },
];

/** Reached only through the catalog tools, and listed there only when the caller has a key. */
export const assetfeedProvider: SourceProvider = {
  id: 'assetfeed',
  label: 'AssetFeed',
  defaultPriority: 1100,
  credentials: [ASSETFEED_CREDENTIAL],
  tools: [],
  supports: () => false,
  async execute() {
    throw new ProviderError('unsupported', 'AssetFeed 只通过目录工具提供数据');
  },
  catalog: createOpenCatalog('assetfeed', 'AssetFeed', ENDPOINTS),
};
