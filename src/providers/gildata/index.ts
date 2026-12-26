import { matchesCapability, matchesConditions, type SourceProvider } from '../extension.js';
import { DataTable, ProviderContext, ProviderError, ProviderResult, ToolRequest } from '../types.js';
import { InvalidToolInputError, normalizeOptionalDate } from '../../utils/inputValidation.js';
import { isBlank } from '../../utils/jsonSchemaLite.js';
import { describeFailure } from '../../utils/failure.js';
import { CatalogOptions, GildataCatalog } from './catalog.js';
import { GILDATA_CREDENTIAL, GildataClient, GildataClientOptions, UpstreamResult } from './client.js';
import { ParamSpec, REQUIRED_PARAMS, SERIES_COLUMNS, TOOL_MAPPINGS, ToolMapping } from './mappings.js';
import { matchSeries, normalizeMapped, totalOf } from './normalize.js';
import { createGildataQuotes } from './quotes.js';
import { SymbolResolver } from './symbols.js';

export interface GildataProviderOptions extends GildataClientOptions {
  readonly catalog?: CatalogOptions;
  readonly now?: () => number;
}

type Inputs = Readonly<Partial<Record<'code' | 'innerCode' | 'seriesName' | 'begin' | 'end', string>>> & { readonly subjects?: readonly string[] };

const DETAIL_TOOL = 'ItemDetailQuery';
const DAY_MS = 24 * 60 * 60 * 1000;
const CHINA_OFFSET_MS = 8 * 60 * 60 * 1000;
const MAX_TEXT_LENGTH = 200;
const LIST_PARAMS: ReadonlySet<string> = new Set(['stockObject', 'indexObject', 'finStatementSubject']);

function textArg(request: ToolRequest, name: string): string | undefined {
  const value = request.args[name];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function rejection(request: ToolRequest): ProviderError {
  const input = TOOL_MAPPINGS.find(row => matchesConditions(row, request))?.input;
  if (!input) return new ProviderError('unsupported', `聚源未覆盖 ${request.tool} 的这组参数`);
  return textArg(request, input.arg) === undefined
    ? new ProviderError('invalid_input', `缺少必填参数 ${input.arg}，示例：${input.example}`)
    : new ProviderError('unsupported', `聚源未覆盖这个 ${input.arg}，支持的写法示例：${input.example}`);
}

function dateArg(request: ToolRequest, name: string): string | undefined {
  try {
    return normalizeOptionalDate(request.args[name], name);
  } catch (error) {
    if (!(error instanceof InvalidToolInputError)) throw error;
    throw new ProviderError('invalid_input', `${name} 应为有效的 YYYYMMDD 日期`);
  }
}

function dashed(date: string): string {
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
}

/** Exact period first, then the given range, then a default window ending today in China. */
function dateRange(request: ToolRequest, mapping: ToolMapping, now: number): Inputs {
  if (!mapping.period) return {};
  const exact = mapping.period.exactArg && dateArg(request, mapping.period.exactArg);
  if (exact) return { begin: dashed(exact), end: dashed(exact) };

  const endArg = dateArg(request, 'end_date');
  const beginArg = dateArg(request, 'start_date');
  const end = endArg ? dashed(endArg) : new Date(now + CHINA_OFFSET_MS).toISOString().slice(0, 10);
  const begin = beginArg
    ? dashed(beginArg)
    : new Date(Date.parse(end) - mapping.period.defaultDays * DAY_MS).toISOString().slice(0, 10);
  if (begin > end) throw new ProviderError('invalid_input', 'start_date 不能晚于 end_date');
  return { begin, end };
}

function buildParams(mapping: ToolMapping, request: ToolRequest, inputs: Inputs): Record<string, unknown> {
  const resolve = (name: string, spec: ParamSpec): unknown => {
    if ('value' in spec) return spec.value;
    if (spec.from === 'text') return textArg(request, spec.arg)?.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH);
    const value = inputs[spec.from];
    return LIST_PARAMS.has(name) && typeof value === 'string' ? [value] : value;
  };
  return Object.fromEntries(Object.entries(mapping.params).map(([name, spec]) => [name, resolve(name, spec)]));
}

function assertRequired(api: string, params: Readonly<Record<string, unknown>>): void {
  const missing = (REQUIRED_PARAMS[api] ?? []).filter(name => isBlank(params[name]));
  if (missing.length > 0) throw new ProviderError('invalid_input', `调用聚源 ${api} 缺少必填参数 ${missing.join('、')}`);
}

/** Upstream adds the children of a requested subject, sorted by code. Keep what was asked for, in that order. */
function onlySubjects(result: UpstreamResult, subjects: readonly string[]): UpstreamResult {
  const rank = (row: Readonly<Record<string, unknown>>) => subjects.indexOf(String(row.finstatementcode));
  const rows = (result.rows ?? []).filter(row => rank(row) >= 0)
    .sort((left, right) => String(right.date).localeCompare(String(left.date)) || rank(left) - rank(right));
  const dropped = (result.rows ?? []).length - rows.length;
  return { ...result, rows, ...(result.requested !== undefined && { requested: result.requested - dropped }) };
}

/** A series states its unit once, in the indicator list. An index has "-" there. */
function withUnit(table: DataTable, unit: unknown): DataTable {
  const name = String(unit ?? '').trim();
  if (!name || name === '-') return table;
  return { ...table, columns: table.columns.map(column => (column.key === 'value' ? { ...column, unit: name } : column)) };
}

export function createGildataProvider(options: GildataProviderOptions = {}): SourceProvider {
  const { catalog: catalogOptions, now = Date.now, ...clientOptions } = options;
  const client = new GildataClient(clientOptions);
  const symbols = new SymbolResolver(client, now);
  const quotes = createGildataQuotes({ call: (api, params, ctx) => client.callTool(api, params, ctx), symbols, now });

  /** Reads pages until the total is covered or the mapping's page limit is reached. */
  async function fetchRows(mapping: ToolMapping, params: Record<string, unknown>, ctx: ProviderContext): Promise<UpstreamResult> {
    assertRequired(mapping.api, params);
    let first: UpstreamResult | undefined;
    const rows: Readonly<Record<string, unknown>>[] = [];
    for (let pageNo = 1; pageNo <= mapping.maxPages; pageNo++) {
      const [result] = await client.callTool(mapping.api, { ...params, pageNo, pageSize: mapping.pageSize }, ctx);
      const page = result?.rows ?? [];
      const repeated = rows.length > 0 && JSON.stringify(page[0]) === JSON.stringify(rows[0]);
      if (page.length === 0 || repeated) break;
      first ??= result;
      rows.push(...page);
      if (rows.length >= (totalOf(result) ?? 0)) break;
    }
    if (!first) {
      throw new ProviderError('empty', `聚源${mapping.title}没有返回数据，请检查代码、日期或关键词是否有效`);
    }
    return { ...first, rows };
  }

  async function resolveInputs(mapping: ToolMapping, request: ToolRequest, ctx: ProviderContext): Promise<{ inputs: Inputs; notes: string[] }> {
    const range = dateRange(request, mapping, now());
    const code = mapping.input && textArg(request, mapping.input.arg)?.toUpperCase();
    if (mapping.recall && code) {
      const innerCode = await symbols.resolveSymbol(mapping.recall, { api: mapping.api, param: 'stockObject', keyword: code }, ctx);
      return { inputs: { ...range, innerCode }, notes: [] };
    }
    if (!mapping.subjects) return { inputs: { ...range, code }, notes: [] };

    const queries = mapping.subjects.map(keyword => ({ api: mapping.api, param: 'finStatementSubject', keyword }));
    const { codes, unresolved } = await symbols.resolveNames(queries, ctx);
    if (codes.length === 0) throw new ProviderError('unsupported', `聚源没有识别出${mapping.title}的科目`);
    return {
      inputs: { ...range, code, subjects: codes },
      notes: unresolved.length > 0 ? [`以下科目没有唯一匹配，未查询：${unresolved.join('、')}`] : [],
    };
  }

  /** The list interface returns indicator metadata only; values come from a second call per indicator. */
  async function readSeries(mapping: ToolMapping, { pick, frequency }: NonNullable<ToolMapping['series']>, request: ToolRequest, ctx: ProviderContext): Promise<ProviderResult> {
    const range = dateRange(request, mapping, now());
    const parts = await Promise.all(pick.map(async rule => {
      const { rows = [] } = await fetchRows(mapping, buildParams(mapping, request, { ...range, seriesName: rule.name }), ctx);
      const matches = matchSeries(rows, rule, frequency);
      if (matches.length !== 1) {
        const names = (matches.length > 1 ? matches : rows).slice(0, 5).map(row => String(row.indicName ?? '').slice(0, 80));
        throw new ProviderError('unsupported', `聚源${matches.length > 1 ? '有多个' : '没有'}与“${rule.title}”对应的指标（已检查 ${rows.length} 条），候选：${names.join('；')}`);
      }
      const [row] = matches;
      const params = { detailApiUrl: row.detailApiUrl, detailApiParams: row.detailApiParams };
      assertRequired(DETAIL_TOOL, params);
      const [detail] = await client.callTool(DETAIL_TOOL, params, ctx);
      if (!detail || (detail.rows ?? []).length === 0) throw new ProviderError('empty', `聚源没有返回“${rule.title}”的数值`);
      return {
        table: withUnit(normalizeMapped(detail, { ...mapping, api: DETAIL_TOOL, title: rule.title, columns: SERIES_COLUMNS, rest: 'drop' }).table, row.unit),
        note: `${rule.title}：${String(row.indicName)}，单位 ${String(row.unit || '-')}，来源 ${String(row.infoSource)}`,
      };
    }));
    return { kind: 'tables', tables: parts.map(part => part.table), notes: parts.map(part => part.note) };
  }

  return {
    id: 'gildata',
    label: '恒生聚源',
    defaultPriority: 50,
    credentials: [GILDATA_CREDENTIAL],
    tools: [...new Set(TOOL_MAPPINGS.map(mapping => mapping.tool))],
    capabilities: TOOL_MAPPINGS,
    preferLeanSchema: true,
    supports: request => TOOL_MAPPINGS.some(row => matchesCapability(row, request)),
    async execute(request, ctx) {
      const mapping = TOOL_MAPPINGS.find(row => matchesCapability(row, request));
      if (!mapping) throw rejection(request);

      if (mapping.series) return readSeries(mapping, mapping.series, request, ctx);
      if (mapping.quotes) {
        try {
          return await quotes.table(request, ctx);
        } catch (error) {
          const failure = describeFailure(error);
          if (error instanceof ProviderError || !failure) throw error;
          throw new ProviderError(failure.kind, failure.reason ?? mapping.title, undefined, failure.reason);
        }
      }

      const { inputs, notes } = await resolveInputs(mapping, request, ctx);
      const fetched = await fetchRows(mapping, buildParams(mapping, request, inputs), ctx);
      const result = inputs.subjects ? onlySubjects(fetched, inputs.subjects) : fetched;
      const normalized = normalizeMapped(result, mapping);
      return { kind: 'tables', tables: [normalized.table], notes: [...(mapping.notes ?? []), ...notes, ...normalized.notes] };
    },
    catalog: new GildataCatalog(client, { now, ...catalogOptions }),
    quotes,
  };
}

/** One instance per process: symbol and catalog caches live in it, keyed by credential. */
export const gildataProvider: SourceProvider = { ...createGildataProvider(), returnsTables: true };
