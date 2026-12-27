import { marketFit, type MarketName } from './marketScope.js';
import { CatalogEntry, ProviderCatalog } from './types.js';

export interface SearchDocument {
  readonly entry: CatalogEntry;
  /** Lower-weight text such as parameter names and descriptions. */
  readonly details?: string;
  /** Other words people use for the same data. */
  readonly aliases?: string;
  /** The only market this interface covers. */
  readonly market?: MarketName;
  /** For narrow instruments where a shared term such as "rate" is insufficient. */
  readonly appliesTo?: (query: string) => boolean;
  /** Questions that share its words but ask for something it does not have. */
  readonly notFor?: RegExp;
}

/** A catalog written in this repository. Its entries are known without a request and named "<source>.<interface>". */
export interface LocalCatalog extends ProviderCatalog {
  readonly documents: readonly SearchDocument[];
  readonly excluding?: (disabled: ReadonlySet<string>) => LocalCatalog;
  /** Whether the question names something this source computes, e.g. supertrend. Its descriptions cannot list hundreds of names. */
  readonly mentions?: (query: string) => boolean;
}

export interface ScoredEntry {
  readonly entry: CatalogEntry;
  /** Share of the question's own terms found in the entry, 0 to 1. */
  readonly coverage: number;
}

type IndexedDocument = Pick<SearchDocument, 'entry' | 'market' | 'appliesTo' | 'notFor'> & {
  readonly terms: ReadonlyMap<string, number>;
  readonly length: number;
};

const FIELD_WEIGHTS = { title: 4, aliases: 3, name: 2, summary: 1.5, category: 1, details: 0.25 } as const;
const K1 = 1.2;
const B = 0.6;
const EXPANSION_WEIGHT = 0.7;

/** Question words that would otherwise match unrelated descriptions. */
const FILLER = /请问|请|帮我|帮忙|我想|想要|想|看看|看一下|看|查一下|查询|查找|查|找一下|找|获取|一下|有没有|有哪些|哪些|哪个|怎么样|怎么|如何|什么|多少|是|的|了|吗|呢|吧|最近|目前|现在|给我|数据|接口|上市公司/g;

const DAILY_TURNOVER = /(?:每天|每日|逐日).*?成交[额量]/;
const TIME_MODIFIERS = new Set(tokenize('历史走势 history historical'));

/** Everyday wording on the left, wording used in interface titles on the right. */
const SYNONYMS: readonly { readonly pattern: RegExp; readonly terms: string }[] = [
  { pattern: DAILY_TURNOVER, terms: '日行情' },
  { pattern: /股价|k\s*线|日线|收盘|开盘|涨跌|走势|点位/i, terms: '日行情' },
  { pattern: /股东(?:人|户|总)数|持股户数/, terms: '股东户数' },
  { pattern: /实时|盘中|盘口|现价|最新价|多少钱|什么价/, terms: '实时行情' },
  { pattern: /分时|分钟/, terms: '分时行情' },
  { pattern: /大盘|上证|深证|沪深\s*300|创业板指|中证/, terms: '指数日行情' },
  { pattern: /财报|三大报表|资产负债|利润表|现金流量表|营收|营业收入|净利润/, terms: '财务报表' },
  { pattern: /毛利率|净利率|净资产收益率|roe|roa|周转率|流动比率|偿债|盈利能力/i, terms: '财务分析' },
  { pattern: /新闻|资讯|报道|消息|舆论|负面|利好|利空/, terms: '舆情' },
  { pattern: /gdp|cpi|ppi|pmi|通胀|物价|货币供应|社融|经济指标/i, terms: '宏观经济' },
  { pattern: /内码|代码转换|换码|枚举/, terms: '入参枚举值召回' },
  { pattern: /正文|全文|原文|明细/, terms: '正文明细' },
  { pattern: /公司(资料|信息|介绍|概况|背景)|注册(地|资本)|主营|法人/, terms: '公司简介' },
  { pattern: /香港/, terms: '港股' },
  { pattern: /美国|纳斯达克|纽交所/, terms: '美股' },
  { pattern: /沪深|上海|深圳|a\s*股/i, terms: 'A股' },
];

/**
 * Catalogs label every market except the default one: "股票日行情" is A-share, "港股日行情" is not.
 * A title limited to a scope the question never mentions is therefore probably the wrong variant.
 */
type Scope = { readonly title: RegExp; readonly query: RegExp };
const MARKET_SCOPES: readonly Scope[] = [
  { title: /港股|香港|港交所/, query: /港|\.hk\b/i },
  { title: /美股|美国|纳斯达克/, query: /美|纳斯达克|纽交所/ },
];
const ASSET_SCOPES: readonly Scope[] = [
  { title: /三板/, query: /三板/ },
  { title: /基金|ETF|私募|理财|REIT/i, query: /基金|etf|私募|理财|reit|净值/i },
  { title: /债|存单/, query: /债|存单/ },
  { title: /期货|期权/, query: /期货|期权|合约/ },
  { title: /指数/, query: /指数|大盘|上证|深证|沪深\s*300|创业板指|中证/ },
  { title: /概念|(?<!宏观)行业|板块|地域/, query: /概念|行业|板块|地域|题材/ },
];
const SCOPES = [...MARKET_SCOPES, ...ASSET_SCOPES];
const OUT_OF_SCOPE_WEIGHT = 0.65;

function scopeWeight(title: string, query: string): number {
  return SCOPES.some(scope => scope.title.test(title) && !scope.query.test(query)) ? OUT_OF_SCOPE_WEIGHT : 1;
}

/** Only explicit single-market names constrain recall. Cross-border products are not exclusive. */
const MARKETS = [
  /(?:^|[^a-z])a\s*股|沪深股票|\d{6}\.(?:sh|sz|bj)\b/i,
  /港股(?!通)|港交所|\d{1,5}\.hk\b/i,
  /美股|纳斯达克|纽交所/,
];

function marketOf(text: string): RegExp | undefined {
  if (/股通|互联互通|跨境|南向|北向/.test(text)) return undefined;
  const hits = MARKETS.filter(pattern => pattern.test(text));
  return hits.length === 1 ? hits[0] : undefined;
}

/** Chinese runs become bigrams, Latin identifiers split at case changes, and "A股" stays one term. */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const normalized = text.normalize('NFKC').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase();
  for (const [run] of normalized.matchAll(/\b[abh]股|[\u3400-\u9fff]+|[a-z0-9]+/g)) {
    if (run.length === 1 || /^[a-z0-9]/.test(run)) tokens.push(run);
    else for (let index = 0; index < run.length - 1; index++) tokens.push(run.slice(index, index + 2));
  }
  return tokens;
}

function queryTerms(query: string): Map<string, number> {
  const terms = new Map<string, number>();
  const add = (text: string, weight: number) => {
    for (const term of tokenize(text)) terms.set(term, Math.max(terms.get(term) ?? 0, weight));
  };
  const normalized = query.normalize('NFKC');
  add(normalized.replace(FILLER, ' '), 1);
  if (terms.size === 0) add(normalized, 1);
  for (const { pattern, terms: expansion } of SYNONYMS) {
    if (pattern.test(normalized)) add(expansion, EXPANSION_WEIGHT);
  }
  return terms;
}

/** BM25 over weighted fields, held in memory next to the catalog it was built from. */
export class CatalogSearchIndex {
  private readonly documents: readonly IndexedDocument[];
  private readonly documentFrequency = new Map<string, number>();
  private readonly averageLength: number;

  constructor(documents: readonly SearchDocument[]) {
    this.documents = documents.map(({ entry, details, aliases, market, appliesTo, notFor }) => {
      const terms = new Map<string, number>();
      let length = 0;
      const fields = { ...entry, category: entry.category ?? '', details: details ?? '', aliases: aliases ?? '' };
      for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
        for (const term of tokenize(fields[field as keyof typeof FIELD_WEIGHTS])) {
          terms.set(term, (terms.get(term) ?? 0) + weight);
          length += weight;
        }
      }
      for (const term of terms.keys()) this.documentFrequency.set(term, (this.documentFrequency.get(term) ?? 0) + 1);
      return { entry, terms, length, market, appliesTo, notFor };
    });
    this.averageLength = this.documents.reduce((sum, item) => sum + item.length, 0) / Math.max(1, this.documents.length);
  }

  search(query: string, options: { category?: string; limit: number }): CatalogEntry[] {
    return this.searchScored(query, options).map(item => item.entry);
  }

  searchScored(query: string, options: { category?: string; limit: number; retainMarketEvidence?: boolean }): ScoredEntry[] {
    const exact = query.trim().toLowerCase();
    const terms = queryTerms(query);
    const own = [...terms].filter(([, weight]) => weight === 1).map(([term]) => term);
    // "History" alone cannot turn a question about a known asset into an unrelated time series.
    const subjects = own.some(term => TIME_MODIFIERS.has(term))
      ? [...terms.keys()].filter(term => !TIME_MODIFIERS.has(term) && this.documentFrequency.has(term)) : [];
    const normalized = query.normalize('NFKC').trim();
    const market = marketOf(normalized);
    // A statement or a daily series outranks a document that merely mentions the metric.
    const titleIntent = DAILY_TURNOVER.test(normalized) ? /日行情$/
      : /利润表|现金流量表|资产负债表/.test(normalized) && !/审计/.test(normalized)
        ? /(?:财务报表|利润表|现金流量表|资产负债表)$/ : undefined;
    // For an unspecified stock market, keep equity variants ahead of specialized
    // fund, bond or index reports. Do not infer a listing from an issuer's name.
    const intentRank = (entry: CatalogEntry) => {
      if (!titleIntent?.test(entry.title)) return 0;
      const specialized = ASSET_SCOPES.some(scope => scope.title.test(entry.title) && !scope.query.test(normalized));
      return specialized ? 1 : 2;
    };
    return this.documents
      .filter(({ entry, terms: indexed, market: declared, appliesTo, notFor }) => {
        if (entry.name.toLowerCase() === exact) return true;
        if (subjects.length && !subjects.some(term => indexed.has(term))) return false;
        // Enforce exclusions before ranking, including single-source searches and weak suggestions.
        if (notFor?.test(normalized) || (appliesTo && !appliesTo(normalized))) return false;
        if (declared && !options.retainMarketEvidence && marketFit(declared, normalized) === 'other') return false;
        if (!market) return true;
        const scope = marketOf(entry.title + ' ' + entry.summary);
        return !scope || scope === market;
      })
      .filter(item => !options.category || item.entry.category === options.category)
      .map(item => ({
        entry: item.entry,
        coverage: own.filter(term => item.terms.has(term)).length / Math.max(1, own.length),
        score: item.entry.name.toLowerCase() === exact ? Number.POSITIVE_INFINITY : this.score(item, terms) * scopeWeight(item.entry.title, normalized),
      }))
      .filter(item => item.score > 0)
      .sort((left, right) => {
        if (titleIntent && left.score !== Infinity && right.score !== Infinity) {
          const intent = intentRank(right.entry) - intentRank(left.entry);
          if (intent) return intent;
        }
        return left.score === right.score ? 0 : right.score - left.score;
      })
      .slice(0, options.limit);
  }

  private score(document: IndexedDocument, terms: ReadonlyMap<string, number>): number {
    let score = 0;
    for (const [term, weight] of terms) {
      const frequency = document.terms.get(term);
      if (!frequency) continue;
      const matching = this.documentFrequency.get(term) ?? 0;
      const rarity = Math.log(1 + (this.documents.length - matching + 0.5) / (matching + 0.5));
      const saturation = K1 * (1 - B + B * (document.length / this.averageLength));
      score += weight * rarity * ((frequency * (K1 + 1)) / (frequency + saturation));
    }
    return score;
  }
}
