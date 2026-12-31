import { VIEW_PROPERTY } from '../render/views.js';
import { isBlank, validateAgainstSchema } from '../utils/jsonSchemaLite.js';
import { CatalogSearchIndex, type LocalCatalog } from './catalogSearch.js';
import { marketFit } from './marketScope.js';
import { bySubject } from './catalogSubjects.js';
import { CatalogEntry, DataProvider, ProviderCatalog, ProviderContext, ProviderError, ProviderResult, ToolRequest } from './types.js';

export const TOOL_PROFILES = ['auto', 'core', 'full', 'lean'] as const;
export type ToolProfile = typeof TOOL_PROFILES[number];

/** Same shape as a credential spec, so config, headers and CORS can read it the same way. */
export const TOOL_PROFILE_SETTING = { env: 'FINANCE_TOOL_PROFILE', header: 'x-finance-tool-profile' } as const;

/** Unknown values fall back to `auto`, so a typo cannot hide or reveal tools by surprise. */
export function parseToolProfile(value?: string | string[]): ToolProfile {
  const requested = [value].flat()[0]?.trim().toLowerCase();
  return TOOL_PROFILES.find(profile => profile === requested) ?? 'auto';
}

type CatalogSource = DataProvider & { readonly catalog: ProviderCatalog };

const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 20;

const SOURCE = { type: 'string', maxLength: 40, description: '数据源ID' };
const NAME = { type: 'string', maxLength: 120, description: '搜索结果中的接口名' };

export const CATALOG_TOOLS = [
  {
    name: 'data_api_search',
    description: '常用工具未覆盖时搜索只读接口，返回名称与摘要',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 200, description: "中文需求，注明市场，如港股利润表" },
        detail: { type: 'string', enum: ['summary', 'schema'], description: 'schema附首选入参，可直接调用' },
        category: { type: 'string', maxLength: 40, description: '按结果分类筛选' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `返回条数，默认 ${DEFAULT_LIMIT}` },
        source: SOURCE,
      },
      required: ['query'],
    },
  },
  {
    name: 'data_api_describe',
    description: '查看一个或多个接口入参，供data_api_call使用',
    inputSchema: {
      type: 'object',
      properties: {
        name: { ...NAME, type: ['string', 'array'], items: NAME, minItems: 1 },
        source: SOURCE,
      },
      required: ['name'],
    },
  },
  {
    name: 'data_api_call',
    description: '按搜索或描述返回的入参调用只读接口',
    inputSchema: {
      type: 'object',
      properties: {
        name: NAME,
        arguments: { type: 'object' },
        source: SOURCE,
        view: VIEW_PROPERTY,
      },
      required: ['name', 'arguments'],
    },
  },
] as const;

type CatalogTool = Omit<(typeof CATALOG_TOOLS)[number], 'description'> & { readonly description: string };

export function isCatalogTool(name: string): boolean {
  return CATALOG_TOOLS.some(tool => tool.name === name);
}

/** A provider's own view of the request, so that no catalog can read another source's credential. */
export type ContextOf = (provider: DataProvider) => ProviderContext;

/** Providers that offer a catalog and whose every credential is present in this request. */
function catalogSources(providers: readonly DataProvider[], contextOf: ContextOf, profile: ToolProfile): CatalogSource[] {
  if (profile === 'core') return [];
  return providers.filter((provider): provider is CatalogSource => provider.catalog !== undefined
    && provider.credentials.every(spec => Boolean(contextOf(provider).credential(spec.field)?.trim())))
    .filter(source => localCatalog(source)?.documents.length !== 0);
}

function localCatalog(source: CatalogSource): LocalCatalog | undefined {
  return 'documents' in source.catalog ? source.catalog as LocalCatalog : undefined;
}

/** Tells the model what can be searched right now. Derived from the sources, so it is never out of date. */
function coverage(sources: readonly CatalogSource[]): string {
  const open = sources.filter(source => source.credentials.length === 0)
    .flatMap(source => localCatalog(source)?.documents ?? []);
  const topics = [...new Set(open.map(({ entry }) => entry.category))].join('、');
  const keyed = sources.filter(source => source.credentials.length > 0).map(source => source.label).join('、');
  return [...(topics ? [`免费公开数据：${topics}`] : []), ...(keyed ? [`已配置凭证：${keyed}`] : [])].join('；');
}

/** Entries to append to tools/list: all three tools, or none. */
export function listCatalogTools(
  providers: readonly DataProvider[],
  contextOf: ContextOf,
  profile: ToolProfile = 'auto',
): readonly CatalogTool[] {
  const sources = catalogSources(providers, contextOf, profile);
  if (sources.length === 0) return [];
  return CATALOG_TOOLS.map(tool => (
    tool.name === 'data_api_search' ? { ...tool, description: `${tool.description}。当前可搜索：${coverage(sources)}` } : tool
  ));
}

/** An explicit source wins. Otherwise the name decides, because local interfaces carry their source in it. */
function selectSource(sources: readonly CatalogSource[], id: unknown, name: string): CatalogSource {
  if (!isBlank(id)) {
    const source = sources.find(item => item.id === id);
    if (!source) throw new ProviderError('invalid_input', `没有这个目录数据源，可用：${sources.map(item => item.id).join('、')}`);
    return source;
  }
  const owner = sources.find(source => localCatalog(source) && name.startsWith(`${source.id}.`));
  const remote = sources.filter(source => !localCatalog(source));
  const candidates = owner ? [owner] : remote.length > 0 ? remote : sources;
  if (candidates.length === 1) return candidates[0];
  throw new ProviderError('invalid_input', owner || remote.length > 0
    ? `有多个目录数据源，请用 source 指定：${candidates.map(item => item.id).join('、')}`
    : `没有接口 ${name.slice(0, 80)}，请先用 data_api_search 搜索`);
}

type FoundEntry = CatalogEntry & { readonly source: string; readonly access: string };

/** A public interface has to match this much of the question to count as an answer to it. */
const MIN_COVERAGE = 0.34;
/** A company name or a short question leaves less, so when nothing else is found the nearest ones are offered as such. */
const MAX_WEAK_MATCHES = 3;
const WEAK_NOTE = '没有完全对应的接口，以下只有部分字词相符，请先核对说明是否适用';

/**
 * Free interfaces share one ranking and go first; keyed catalogs rank themselves and
 * fill in alternately. A free interface limited to a market the question does not
 * name goes after them, and one for a different market is left out.
 */
async function searchAll(
  sources: readonly CatalogSource[], args: Readonly<Record<string, unknown>>, contextOf: ContextOf,
): Promise<{ entries: FoundEntry[]; notes: string[]; weakMatch?: boolean }> {
  const query = String(args.query);
  const limit = Number(args.limit ?? DEFAULT_LIMIT);
  const category = isBlank(args.category) ? undefined : String(args.category).trim();
  const found = (source: CatalogSource, entry: CatalogEntry): FoundEntry => (
    { ...entry, source: source.id, access: source.credentials.length > 0 ? '使用你的凭证' : '免费' }
  );
  const documents = new Map(sources.flatMap(source => (localCatalog(source)?.documents ?? [])
    .map(document => [document.entry.name, { source, document }] as const)));
  const matches = new CatalogSearchIndex([...documents.values()].map(item => item.document))
    .searchScored(query, { category, limit: documents.size, retainMarketEvidence: true })
    .map(({ entry, coverage }) => {
      const { source, document } = documents.get(entry.name)!;
      const answers = coverage >= MIN_COVERAGE;
      return { entry: found(source, entry), coverage, answers, fit: marketFit(document.market, query) };
    });
  const openWith = (fit: string) => matches.filter(item => item.answers && item.fit === fit).map(item => item.entry);

  const remote = sources.filter(source => !localCatalog(source));
  const answers = await Promise.allSettled(remote.map(source => source.catalog.search(query, { category, limit }, contextOf(source))));
  const failures = answers.flatMap((answer, index) => (answer.status === 'rejected' ? [{ source: remote[index], error: answer.reason as unknown }] : []));
  const unexpected = failures.find(({ error }) => !(error instanceof ProviderError));
  if (unexpected) throw unexpected.error;
  const keyed = answers.map((answer, index) => (answer.status === 'fulfilled' ? answer.value.map(entry => found(remote[index], entry)) : []));
  const lists = [openWith('named'), ...keyed, openWith('open')];
  const ranked = Array.from({ length: limit }, (_, rank) => lists.flatMap(list => list.slice(rank, rank + 1))).flat();
  // Stable partition keeps free-first and source ordering for equally relevant candidates.
  const entries = ranked.sort(bySubject(query)).slice(0, limit);
  const notes = failures.map(({ source, error }) => `${source.label} 的目录这次没有返回结果：${(error as ProviderError).message}`);
  if (entries.length > 0) return { entries, notes };
  // Nothing fits well, but an indicator named in the question tells which source is meant.
  const named = sources.flatMap(source => {
    const catalog = localCatalog(source);
    if (!catalog?.mentions?.(query)) return [];
    const own = matches.filter(item => item.entry.source === source.id && item.fit !== 'other').map(item => item.entry);
    return own.length > 0 ? own : catalog.documents.filter(doc => marketFit(doc.market, query) !== 'other')
      .map(document => found(source, document.entry));
  });
  if (named.length > 0) return { entries: named.slice(0, limit), notes };
  // A strong hit for a different market vetoes unrelated weak suggestions.
  const nearest = matches[0]?.fit === 'other' ? [] : matches.filter(item => item.coverage > 0 && item.fit !== 'other');
  const weak = nearest.slice(0, Math.min(limit, MAX_WEAK_MATCHES)).map(item => item.entry);
  if (weak.length === 0 && failures.length > 0) throw failures[0].error;
  return { entries: weak, notes: weak.length > 0 ? [WEAK_NOTE, ...notes] : notes, weakMatch: true };
}

function searchResult(entries: readonly (CatalogEntry | FoundEntry)[], notes: readonly string[]): ProviderResult {
  if (entries.length === 0) throw new ProviderError('empty', '没有匹配的接口，请换用更常见的说法或去掉分类');
  return {
    kind: 'tables',
    tables: [{
      title: '匹配的接口',
      columns: [
        { key: 'name', label: '接口名称', type: 'string', priority: 0 },
        { key: 'title', label: '标题', type: 'string', priority: 1 },
        { key: 'summary', label: '说明', type: 'string', priority: 2 },
        { key: 'category', label: 'category', type: 'string', priority: 3 },
        ...('source' in entries[0] ? [
          { key: 'source', label: 'source', type: 'string', priority: 4 } as const,
          { key: 'access', label: '费用', type: 'string', priority: 5 } as const,
        ] : []),
      ],
      rows: entries.map(entry => ({ ...entry })),
    }],
    notes: ['用 data_api_describe 查看入参，再用 data_api_call 调用', ...notes],
  };
}

/** Optional short path: supply one schema, never serialize it in both text and structuredContent. */
async function searchResponse(
  sources: readonly CatalogSource[], args: ToolRequest['args'], contextOf: ContextOf,
): Promise<{ provider: Pick<DataProvider, 'label'>; result: ProviderResult }> {
  const selected = sources.length === 1 || !isBlank(args.source) ? selectSource(sources, args.source, '') : undefined;
  const category = isBlank(args.category) ? undefined : String(args.category).trim();
  const { entries, notes, weakMatch } = selected
    ? {
        entries: await selected.catalog.search(String(args.query), { category, limit: Number(args.limit ?? DEFAULT_LIMIT) }, contextOf(selected)),
        notes: [],
        weakMatch: false,
      }
    : await searchAll(sources, args, contextOf);
  const provider = selected ?? { label: '数据接口目录' };
  const first = entries[0];
  // Keep approximate suggestions discoverable without offering a ready-to-call schema.
  if (args.detail !== 'schema' || !first || weakMatch) return { provider, result: searchResult(entries, notes) };

  const owner = selected ?? selectSource(sources, 'source' in first ? first.source : undefined, first.name);
  let inputSchema: Readonly<Record<string, unknown>>;
  try {
    ({ inputSchema } = await owner.catalog.describe(first.name, contextOf(owner)));
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    return { provider, result: searchResult(entries, [...notes, '未能读取首选接口入参，请重新确认接口。']) };
  }
  const alternatives = entries.slice(1).map(entry => ({
    name: entry.name, title: entry.title, source: 'source' in entry ? entry.source : owner.id,
  }));
  const text = JSON.stringify({ ...first, source: owner.id, inputSchema, alternatives, notes });
  return { provider, result: { kind: 'text', text } };
}

/** Runs one of the three catalog tools. Refuses when no provider with a catalog is configured. */
export async function executeCatalogTool(
  request: ToolRequest,
  providers: readonly DataProvider[],
  contextOf: ContextOf,
  profile: ToolProfile = 'auto',
): Promise<{ readonly provider: Pick<DataProvider, 'label'>; readonly result: ProviderResult }> {
  const tool = CATALOG_TOOLS.find(item => item.name === request.tool);
  if (!tool) throw new ProviderError('unsupported', '不是目录工具');
  if (profile === 'core') throw new ProviderError('unsupported', '当前展示档位为 core，目录工具不可用');
  const sources = catalogSources(providers, contextOf, profile);
  if (sources.length === 0) throw new ProviderError('not_configured', '没有已配置凭证的目录数据源，目录工具不可用');

  const { args } = request;
  const errors = validateAgainstSchema(args, tool.inputSchema);
  if (errors.length > 0) throw new ProviderError('invalid_input', `${tool.name} 参数有误：${errors.join('；')}`);

  if (tool.name === 'data_api_search') return searchResponse(sources, args, contextOf);
  if (tool.name === 'data_api_describe' && Array.isArray(args.name)) {
    const names = args.name.map(name => String(name).trim());
    if (names.some(name => !name || name.length > NAME.maxLength)) {
      throw new ProviderError('invalid_input', `接口名应为 1 至 ${NAME.maxLength} 个字符`);
    }
    // Resolve a remote catalog once per credential scope; never fan out network requests for a batch.
    const descriptions = [];
    for (const name of new Set(names)) {
      try {
        const provider = selectSource(sources, args.source, name);
        const { entry, inputSchema } = await provider.catalog.describe(name, contextOf(provider));
        descriptions.push({ source: provider.id, ...entry, inputSchema });
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        descriptions.push({ name, error: error.message });
      }
    }
    if (descriptions.every(item => 'error' in item)) throw new ProviderError('invalid_input', JSON.stringify(descriptions));
    return { provider: { label: '数据接口目录' }, result: { kind: 'text', text: JSON.stringify(descriptions) } };
  }
  const name = String(args.name ?? '').trim();
  const provider = selectSource(sources, args.source, name);
  const context = contextOf(provider);
  switch (tool.name) {
    case 'data_api_describe': {
      const { entry, inputSchema } = await provider.catalog.describe(name, context);
      return { provider, result: { kind: 'text', text: `# ${entry.name}（${entry.title}）\n\n${entry.summary}\n\n入参 JSON Schema：\n${JSON.stringify(inputSchema)}` } };
    }
    case 'data_api_call': {
      try {
        return { provider, result: await provider.catalog.call(name, args.arguments as Record<string, unknown>, context) };
      } catch (error) {
        if (!(error instanceof ProviderError) || error.kind !== 'invalid_input') throw error;
        // Never replay a failed call. Use only the schema visible to this same request.
        const description = await provider.catalog.describe(name, context).catch(() => undefined);
        if (!description) throw error;
        throw new ProviderError('invalid_input', `${error.message}\n入参 JSON Schema：\n${JSON.stringify(description.inputSchema)}`);
      }
    }
  }
}
