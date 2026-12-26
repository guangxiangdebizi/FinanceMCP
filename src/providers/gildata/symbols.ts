import { ProviderContext, ProviderError } from '../types.js';
import { TtlCache } from '../../utils/ttlCache.js';
import { credentialFingerprint, GildataClient } from './client.js';

interface Candidate {
  readonly code: string;
  readonly caption: string;
  readonly refCode: string;
  /** Every spelling upstream lists for this entity, normalized. */
  readonly aliases: ReadonlySet<string>;
}

export interface RecallQuery {
  readonly api: string;
  readonly param: string;
  readonly keyword: string;
}

const RECALL_TOOL = 'ParamCandidateRecall';
const RECALL_TOP_K = 20;
const MAX_LISTED_CANDIDATES = 10;
/** The route line of an answer from another source repeats the reason, so it stays short. */
const MAX_CANDIDATES_IN_REASON = 3;

const US_EXCHANGE_SUFFIX = /\.(N|O|OQ|NYSE|NASDAQ)$/;

function normalizeName(value: unknown): string {
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, '').toUpperCase();
}

/** Spellings to try, most specific first. A later one is used only when the earlier ones match nothing. */
const SPELLINGS: Readonly<Record<'hk' | 'us', (code: string) => readonly string[]>> = {
  hk: code => {
    const digits = code.replace(/\.HK$/, '').padStart(5, '0');
    return [`${digits}.HK`, digits];
  },
  us: code => [...new Set([code, code.replace('-', '.'), code.replace(US_EXCHANGE_SUFFIX, '')])],
};

function toCandidate(raw: Readonly<Record<string, unknown>>): Candidate | undefined {
  const code = String(raw.code ?? '').trim();
  if (!code) return undefined;
  const refCode = String(raw.ref_code ?? '').trim();
  const names = [refCode, normalizeName(refCode).replace(US_EXCHANGE_SUFFIX, ''), raw.caption, ...String(raw.keywords ?? '').split(/[，,]/)];
  return {
    code,
    refCode,
    caption: String(raw.caption ?? '').trim(),
    aliases: new Set(names.map(normalizeName).filter(Boolean)),
  };
}

function uniqueByCode(candidates: readonly Candidate[]): Candidate[] {
  return [...new Map(candidates.map(item => [item.code, item])).values()];
}

function listCandidates(candidates: readonly Candidate[], limit: number): string {
  const shown = candidates.slice(0, limit)
    .map(item => `${item.caption.replace(/\s+/g, ' ').slice(0, 40)}（${item.refCode.slice(0, 20) || '无代码'}，内码 ${item.code.slice(0, 20)}）`);
  const rest = candidates.length - shown.length;
  return shown.join('；') + (rest > 0 ? `；另有 ${rest} 个` : '');
}

/** Turns exchange codes and subject names into the internal codes that query interfaces accept. */
export class SymbolResolver {
  private readonly cache: TtlCache<string>;

  constructor(private readonly client: GildataClient, now?: () => number) {
    this.cache = new TtlCache({ ttlMs: 24 * 60 * 60 * 1000, maxEntries: 2000, now });
  }

  /**
   * Never guesses: anything but exactly one matching entity is an error that lists
   * the candidates. It is not the caller's mistake, because another source may know
   * the code, so the router goes on.
   */
  async resolveSymbol(
    market: 'hk' | 'us',
    query: RecallQuery,
    ctx: ProviderContext,
  ): Promise<string> {
    const cacheKey = this.cacheKey(query, ctx);
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const spellings = SPELLINGS[market](normalizeName(query.keyword));
    const found = uniqueByCode((await this.recall(spellings.map(keyword => ({ ...query, keyword })), ctx)).flat());
    if (found.length === 0) throw new ProviderError('empty', `聚源没有找到代码 ${query.keyword}`);

    const matches = spellings
      .map(spelling => found.filter(item => item.aliases.has(spelling)))
      .find(items => items.length > 0) ?? [];
    if (matches.length !== 1) {
      const problem = matches.length > 1 ? '对应多个标的' : '没有完全匹配的标的';
      const describe = (limit: number) => `${problem}，候选：${listCandidates(matches.length > 1 ? matches : found, limit)}`;
      throw new ProviderError(
        'unsupported', `代码 ${query.keyword} 在聚源${describe(MAX_LISTED_CANDIDATES)}`, undefined, `代码 ${query.keyword} ${describe(MAX_CANDIDATES_IN_REASON)}`,
      );
    }
    this.cache.set(cacheKey, matches[0].code);
    return matches[0].code;
  }

  /** Resolves names that upstream wants as dictionary codes. Names without a unique match are reported back. */
  async resolveNames(
    queries: readonly RecallQuery[],
    ctx: ProviderContext,
  ): Promise<{ codes: string[]; unresolved: string[] }> {
    const known = new Map<string, string>();
    for (const query of queries) {
      const cached = this.cache.get(this.cacheKey(query, ctx));
      if (cached) known.set(query.keyword, cached);
    }

    const missing = queries.filter(query => !known.has(query.keyword));
    const groups = missing.length > 0 ? await this.recall(missing, ctx) : [];
    missing.forEach((query, index) => {
      const name = normalizeName(query.keyword);
      const group = uniqueByCode(groups[index] ?? []);
      const byCaption = group.filter(item => normalizeName(item.caption) === name);
      const matches = byCaption.length > 0 ? byCaption : group.filter(item => item.aliases.has(name));
      if (matches.length !== 1) return;
      this.cache.set(this.cacheKey(query, ctx), matches[0].code);
      known.set(query.keyword, matches[0].code);
    });
    return {
      codes: queries.flatMap(query => known.get(query.keyword) ?? []),
      unresolved: queries.map(query => query.keyword).filter(name => !known.has(name)),
    };
  }

  private cacheKey(query: RecallQuery, ctx: ProviderContext): string {
    return [credentialFingerprint(ctx), query.api, query.param, normalizeName(query.keyword)].join('|');
  }

  /** One request for all keywords. Groups are matched by the echoed keyword, or by position without one. */
  private async recall(queries: readonly RecallQuery[], ctx: ProviderContext): Promise<Candidate[][]> {
    const results = await this.client.callTool(RECALL_TOOL, {
      recall_list: queries.map(query => ({
        api_name: query.api, param_name: query.param, keyword: query.keyword, top_k: RECALL_TOP_K,
      })),
    }, ctx);
    return queries.map((query, index) => results
      .filter((result, position) => (result.keyword === undefined ? position === index : result.keyword === query.keyword))
      .flatMap(result => result.candidates ?? [])
      .flatMap(raw => toCandidate(raw) ?? []));
  }
}
