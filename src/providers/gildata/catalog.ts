import { CatalogSearchIndex } from '../catalogSearch.js';
import { CatalogEntry, ProviderCatalog, ProviderContext, ProviderError, ProviderResult } from '../types.js';
import { validateAgainstSchema } from '../../utils/jsonSchemaLite.js';
import { TtlCache } from '../../utils/ttlCache.js';
import { credentialFingerprint, GildataClient, UpstreamTool } from './client.js';
import { describeTool, isTabular, normalizeGeneric } from './normalize.js';

export interface CatalogOptions {
  readonly ttlMs?: number;
  readonly maxEntries?: number;
  /** Ceiling on cached schema and description text, in characters. */
  readonly maxCharacters?: number;
  readonly now?: () => number;
}

interface CatalogItem {
  readonly entry: CatalogEntry;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

interface Snapshot {
  readonly items: ReadonlyMap<string, CatalogItem>;
  readonly index: CatalogSearchIndex;
  readonly characters: number;
}

const DEFAULTS = { ttlMs: 60 * 60 * 1000, maxEntries: 32, maxCharacters: 24_000_000 };
const MAX_JSON_CHARACTERS = 100_000;
/** These answers mean the cached view of what this credential may call is out of date. */
const STALE_KINDS: ReadonlySet<string> = new Set(['auth', 'unsupported']);

function buildSnapshot(tools: readonly UpstreamTool[]): Snapshot {
  const readable = tools.filter(tool => tool.annotations?.readOnlyHint === true);
  const items = new Map(readable.map(tool => [tool.name, {
    entry: { name: tool.name, ...describeTool(tool) },
    inputSchema: tool.inputSchema ?? { type: 'object', properties: {} },
  }]));
  const documents = [...items.values()].map(({ entry, inputSchema }) => ({
    entry,
    details: Object.entries((inputSchema.properties ?? {}) as Record<string, { description?: string }>)
      .map(([name, property]) => `${name} ${property?.description ?? ''}`).join(' '),
  }));
  return { items, index: new CatalogSearchIndex(documents), characters: JSON.stringify([...items.values()]).length };
}

/** Lets one caller give up without cancelling a load that others wait for. */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new ProviderError('unavailable', '聚源请求已取消'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    if (signal.aborted) onAbort();
  });
}

export class GildataCatalog implements ProviderCatalog {
  private readonly cache: TtlCache<Snapshot>;
  private readonly loading = new Map<string, Promise<Snapshot>>();

  constructor(private readonly client: GildataClient, options: CatalogOptions = {}) {
    this.cache = new TtlCache({
      ttlMs: options.ttlMs ?? DEFAULTS.ttlMs,
      maxEntries: options.maxEntries ?? DEFAULTS.maxEntries,
      maxWeight: options.maxCharacters ?? DEFAULTS.maxCharacters,
      now: options.now,
    });
  }

  async search(query: string, options: { category?: string; limit: number }, ctx: ProviderContext): Promise<readonly CatalogEntry[]> {
    const { index, items } = await this.snapshot(ctx);
    const categories = [...new Set([...items.values()].map(item => item.entry.category))];
    if (options.category && !categories.includes(options.category)) {
      throw new ProviderError('invalid_input', `没有分类“${options.category.slice(0, 40)}”，可用分类：${categories.join('、')}`);
    }
    return index.search(query, options);
  }

  async describe(name: string, ctx: ProviderContext): Promise<CatalogItem> {
    const item = (await this.snapshot(ctx)).items.get(name);
    if (!item) throw new ProviderError('unsupported', `目录中没有可调用的只读接口 ${name.slice(0, 80)}，请先用 data_api_search 搜索`);
    return item;
  }

  async call(name: string, args: Readonly<Record<string, unknown>>, ctx: ProviderContext): Promise<ProviderResult> {
    const { inputSchema } = await this.describe(name, ctx);
    const errors = validateAgainstSchema(args, { type: 'object', ...inputSchema });
    if (errors.length > 0) throw new ProviderError('invalid_input', `${name} 参数有误：${errors.slice(0, 10).join('；')}`);

    const results = await this.client.callTool(name, args, ctx).catch((error: unknown) => {
      if (error instanceof ProviderError && STALE_KINDS.has(error.kind)) this.cache.delete(credentialFingerprint(ctx));
      throw error;
    });
    if (results.length === 0) throw this.empty(name);
    if (!results.every(isTabular)) {
      const text = JSON.stringify(results);
      if (text.length > MAX_JSON_CHARACTERS) throw new ProviderError('invalid_response', `${name} 返回内容过长，请缩小查询范围`);
      return { kind: 'text', text };
    }
    const tables = results.map(result => normalizeGeneric(result)).filter(table => table.rows.length > 0);
    if (tables.length === 0) throw this.empty(name);
    return { kind: 'tables', tables };
  }

  private empty(name: string): ProviderError {
    return new ProviderError('empty', `${name} 没有返回数据。参数取值无效时上游也返回空表：证券、科目、行业等参数请先用 ParamCandidateRecall 换成内码`);
  }

  private async snapshot(ctx: ProviderContext): Promise<Snapshot> {
    const key = credentialFingerprint(ctx);
    const cached = this.cache.get(key);
    if (cached) return cached;

    let pending = this.loading.get(key);
    if (!pending) {
      pending = this.client.listTools({ credential: field => ctx.credential(field) })
        .then(tools => {
          const snapshot = buildSnapshot(tools);
          if (snapshot.items.size === 0) throw new ProviderError('empty', '聚源目录中没有可用的只读接口');
          this.cache.set(key, snapshot, snapshot.characters);
          return snapshot;
        })
        .finally(() => this.loading.delete(key));
      this.loading.set(key, pending);
    }
    return abortable(pending, ctx.signal);
  }
}
