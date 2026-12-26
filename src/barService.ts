/** Lets one feature read prices from every configured source, in the caller's own order. */
import { getEnabledProviders, getSourcePriority } from './config.js';
import { createProviderContext, hasCredentials } from './providers/credentials.js';
import { listProviders } from './providers/registry.js';
import type { BarSource, SourceProvider } from './providers/extension.js';
import { ProviderError, type ProviderContext } from './providers/types.js';
import type { BarRequest, Bars, BarService, Groups, PanelResult } from './quotes/types.js';
import { inParallel } from './utils/parallel.js';

type Source = SourceProvider & { readonly quotes: BarSource };

/** Requests to one source at a time; every free source here allows several hundred a minute. */
const PARALLEL = 6;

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
  const markets = [...new Set(sources.flatMap(({ quotes }) => quotes.markets))];
  /** Names the sources that could serve the request if they were configured. */
  const noSource = (market: string) => {
    const able = listProviders().filter(({ quotes, credentials }) => credentials.length > 0 && quotes?.markets.includes(market)).map(({ label }) => label);
    return `现在没有数据源能提供 ${market} 行情${able.length > 0 ? `，可以配置 ${able.join(' 或 ')} 的凭证` : ''}。可用的市场：${markets.join('、') || '无'}`;
  };

  return {
    markets,
    universes: sources.flatMap(({ quotes }) => quotes.universes ?? []),
    bars: request => first(serving(request), async (source, ctx) => ({ bars: await source.bars(request, ctx) }), noSource(request.market)),
    panel: (requests, deadline) => first(serving(requests[0]), async (source, ctx): Promise<PanelResult> => {
      const whole = await source.panel?.(requests, deadline, ctx);
      if (whole) return whole;
      // One security without data must not stop the others.
      const { results, done } = await inParallel(requests, PARALLEL, deadline, (request): Promise<Bars | undefined> => (
        source.bars(request, ctx).catch(error => { if (isMissing(error)) return undefined; throw error; })
      ));
      return { bars: results, ...(done < requests.length && { unfinished: `还差 ${requests.length - done} 只` }) };
    }, noSource(requests[0].market)),
    async groups(codes, market, date) {
      const { source: _, ...groups } = await first(sources, async (source, ctx) => source.groups?.(codes, market, date, ctx), `公式要按行业比较，没有数据源能提供 ${market} 的行业分类`);
      return groups as Groups;
    },
    universe: (name, date) => first(sources, async (source, ctx) => source.universe?.(name, date, ctx), `不认识股票池 ${name.slice(0, 40)}，可用：${sources.flatMap(({ quotes }) => quotes.universes ?? []).join('；') || '当前没有'}`),
  };
}
