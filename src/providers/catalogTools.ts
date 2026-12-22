import { VIEW_PROPERTY } from '../render/views.js';
import { isBlank, validateAgainstSchema } from '../utils/jsonSchemaLite.js';
import { DataProvider, ProviderCatalog, ProviderContext, ProviderError, ProviderResult, ToolRequest } from './types.js';

export const TOOL_PROFILES = ['auto', 'core', 'full'] as const;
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

const SOURCE = { type: 'string', maxLength: 40, description: '数据源 ID，仅在有多个目录数据源时需要' };
const NAME = { type: 'string', maxLength: 120, description: '接口名称，取自 data_api_search 的结果' };

export const CATALOG_TOOLS = [
  {
    name: 'data_api_search',
    description: '在数据源的完整接口目录中搜索，返回接口名称和一句话说明。常用工具覆盖不到需求时，先用它找接口，再用 data_api_describe 查看入参',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 200, description: "要找的数据，用中文描述，非 A 股请写明市场，如'股东增减持'、'港股利润表'" },
        category: { type: 'string', maxLength: 40, description: '可选，只看某个分类，取自搜索结果的 category' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `返回条数，默认 ${DEFAULT_LIMIT}` },
        source: SOURCE,
      },
      required: ['query'],
    },
  },
  {
    name: 'data_api_describe',
    description: '查看目录中单个接口的完整入参说明。调用 data_api_call 之前先看一次',
    inputSchema: { type: 'object', properties: { name: NAME, source: SOURCE }, required: ['name'] },
  },
  {
    name: 'data_api_call',
    description: '调用目录中的只读接口。参数会先按接口入参说明校验，不通过则不会发出请求；没有数据时会明确报错',
    inputSchema: {
      type: 'object',
      properties: {
        name: NAME,
        arguments: { type: 'object', description: '接口参数，字段和类型以 data_api_describe 的结果为准' },
        source: SOURCE,
        view: VIEW_PROPERTY,
      },
      required: ['name', 'arguments'],
    },
  },
] as const;

export function isCatalogTool(name: string): boolean {
  return CATALOG_TOOLS.some(tool => tool.name === name);
}

/** A provider's own view of the request, so that no catalog can read another source's credential. */
export type ContextOf = (provider: DataProvider) => ProviderContext;

/** Providers that offer a catalog and whose every credential is present in this request. */
function catalogSources(providers: readonly DataProvider[], contextOf: ContextOf, profile: ToolProfile): CatalogSource[] {
  if (profile === 'core') return [];
  return providers.filter((provider): provider is CatalogSource => provider.catalog !== undefined
    && provider.credentials.every(spec => Boolean(contextOf(provider).credential(spec.field)?.trim())));
}

/** Entries to append to tools/list: all three tools, or none. */
export function listCatalogTools(
  providers: readonly DataProvider[],
  contextOf: ContextOf,
  profile: ToolProfile = 'auto',
): readonly (typeof CATALOG_TOOLS)[number][] {
  return catalogSources(providers, contextOf, profile).length > 0 ? CATALOG_TOOLS : [];
}

function selectSource(sources: readonly CatalogSource[], id: unknown): CatalogSource {
  const ids = sources.map(source => source.id).join('、');
  if (isBlank(id)) {
    if (sources.length === 1) return sources[0];
    throw new ProviderError('invalid_input', `有多个目录数据源，请用 source 指定：${ids}`);
  }
  const source = sources.find(item => item.id === id);
  if (!source) throw new ProviderError('invalid_input', `没有这个目录数据源，可用：${ids}`);
  return source;
}

const HANDLERS: Readonly<Record<string, (source: CatalogSource, args: Readonly<Record<string, unknown>>, ctx: ProviderContext) => Promise<ProviderResult>>> = {
  async data_api_search({ catalog }, args, ctx) {
    const category = isBlank(args.category) ? undefined : String(args.category).trim();
    const entries = await catalog.search(String(args.query), { category, limit: Number(args.limit ?? DEFAULT_LIMIT) }, ctx);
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
        ],
        rows: entries.map(entry => ({ ...entry })),
      }],
      notes: ['用 data_api_describe 查看入参，再用 data_api_call 调用'],
    };
  },
  async data_api_describe({ catalog }, args, ctx) {
    const { entry, inputSchema } = await catalog.describe(String(args.name).trim(), ctx);
    return { kind: 'text', text: `# ${entry.name}（${entry.title}）\n\n${entry.summary}\n\n入参 JSON Schema：\n${JSON.stringify(inputSchema)}` };
  },
  data_api_call({ catalog }, args, ctx) {
    return catalog.call(String(args.name).trim(), args.arguments as Record<string, unknown>, ctx);
  },
};

/** Runs one of the three catalog tools. Refuses when no provider with a catalog is configured. */
export async function executeCatalogTool(
  request: ToolRequest,
  providers: readonly DataProvider[],
  contextOf: ContextOf,
  profile: ToolProfile = 'auto',
): Promise<{ readonly provider: DataProvider; readonly result: ProviderResult }> {
  const tool = CATALOG_TOOLS.find(item => item.name === request.tool);
  if (!tool) throw new ProviderError('unsupported', '不是目录工具');
  if (profile === 'core') throw new ProviderError('unsupported', '当前展示档位为 core，目录工具不可用');
  const sources = catalogSources(providers, contextOf, profile);
  if (sources.length === 0) throw new ProviderError('not_configured', '没有已配置凭证的目录数据源，目录工具不可用');

  const errors = validateAgainstSchema(request.args, tool.inputSchema);
  if (errors.length > 0) throw new ProviderError('invalid_input', `${tool.name} 参数有误：${errors.join('；')}`);
  const provider = selectSource(sources, request.args.source);
  return { provider, result: await HANDLERS[tool.name](provider, request.args, contextOf(provider)) };
}
