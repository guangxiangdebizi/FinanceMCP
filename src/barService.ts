/** Lets one feature read prices from every configured source, in the caller's own order. */
import { getEnabledProviders, getSourcePriority } from './config.js';
import { createProviderContext, hasCredentials } from './providers/credentials.js';
import type { SourceProvider } from './providers/extension.js';
import { ProviderError, type ProviderContext } from './providers/types.js';
import type { BarRequest, Bars, BarService, BarSource, Groups, PanelResult } from './quotes/types.js';

type Source = SourceProvider & { readonly quotes: BarSource };

/** Requests to one source at a time; every free source here allows several hundred a minute. */
const PARALLEL = 6;

async function eachInParallel<T, R>(items: readonly T[], deadline: number, work: (item: T) => Promise<R>): Promise<(R | undefined)[]> {
  const results: (R | undefined)[] = new Array(items.length).fill(undefined);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (next < items.length && Date.now() < deadline) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }));
  if (next < items.length) results.length = next;
  return results;
}

const isMissing = (error: unknown) => error instanceof ProviderError && ['empty', 'unsupported'].includes(error.kind);

export function createBarService(signal?: AbortSignal): BarService {
  const order = getSourcePriority();
  const rank = (source: Source) => (order.includes(source.id) ? order.indexOf(source.id) : order.length);
  const sources = getEnabledProviders()
    .filter((provider): provider is Source => provider.quotes !== undefined && hasCredentials(provider))
    .sort((a, b) => rank(a) - rank(b));

  /** The first source that answers. A failure moves on; a mistake in the request does not. */
  async function first<T>(candidates: readonly Source[], ask: (source: BarSource, ctx: ProviderContext) => Promise<T | undefined>, otherwise: string): Promise<T & { source: string }> {
    let failure = new ProviderError('unsupported', otherwise);
    for (const provider of candidates) {
      try {
        const answer = await ask(provider.quotes, createProviderContext(provider, signal));
        if (answer !== undefined) return { ...answer, source: provider.label };
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        if (error.kind === 'invalid_input') throw error;
        failure = error;
      }
    }
    throw failure;
  }

  const serving = (request: BarRequest) => sources.filter(({ quotes }) => quotes.supports(request));
  const noSource = (market: string) => `没有数据源能提供 ${market} 行情${sources.length ? `，现在可用的市场：${[...new Set(sources.flatMap(({ quotes }) => quotes.markets))].join('、')}` : ''}。A 股、港股、美股需要配置 Tushare 或恒生聚源的凭证，加密货币免费`;

  return {
    markets: [...new Set(sources.flatMap(({ quotes }) => quotes.markets))],
    universes: sources.flatMap(({ quotes }) => quotes.universes ?? []),
    bars: request => first(serving(request), async (source, ctx) => ({ bars: await source.bars(request, ctx) }), noSource(request.market)),
    panel: (requests, deadline) => first(serving(requests[0]), async (source, ctx): Promise<PanelResult> => {
      const whole = await source.panel?.(requests, deadline, ctx);
      if (whole) return whole;
      // One security without data must not stop the others.
      const bars = await eachInParallel<BarRequest, Bars | undefined>(requests, deadline, request => (
        source.bars(request, ctx).catch(error => { if (isMissing(error)) return undefined; throw error; })
      ));
      const left = requests.length - bars.length;
      return { bars: [...bars, ...new Array(left).fill(undefined)], ...(left > 0 && { unfinished: `还差 ${left} 只` }) };
    }, noSource(requests[0].market)),
    async groups(codes, market, date) {
      const { source: _, ...groups } = await first(sources, async (source, ctx) => source.groups?.(codes, market, date, ctx), '公式要按行业比较，没有数据源能提供这个市场的行业分类。A 股需要 Tushare 凭证');
      return groups as Groups;
    },
    universe: (name, date) => first(sources, async (source, ctx) => source.universe?.(name, date, ctx), `不认识股票池 ${name.slice(0, 40)}，可用：${sources.flatMap(({ quotes }) => quotes.universes ?? []).join('；') || '当前没有'}`),
  };
}
