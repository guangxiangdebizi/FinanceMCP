import { isIsoDay } from '../financial/time.js';
import { describeFailure } from '../utils/failure.js';
import { isBlank, validateAgainstSchema } from '../utils/jsonSchemaLite.js';
import { convertUnit, parseNumber } from '../utils/units.js';
import { CatalogSearchIndex, type LocalCatalog, type SearchDocument } from './catalogSearch.js';
import type { SourceProvider } from './extension.js';
import { getJson, getText, type OpenRequestOptions } from './openHttp.js';
import { type ColumnMeta, type DataTable, type ProviderContext, ProviderError, type ProviderResult } from './types.js';

export interface OpenClient {
  json(url: string, options?: Pick<OpenRequestOptions, 'ttlMs' | 'headers'>): Promise<any>;
  text(url: string, options?: Pick<OpenRequestOptions, 'ttlMs' | 'headers'>): Promise<string>;
}

/** One read-only interface of a credential-free source. */
export interface OpenEndpoint extends Pick<SearchDocument, 'market' | 'appliesTo' | 'notFor'> {
  /** Without the source prefix, which is added on registration. */
  readonly name: string;
  readonly title: string;
  readonly summary: string;
  readonly category: string;
  /** Other words people use for this data. */
  readonly aliases: string;
  readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly required?: readonly string[];
  run(args: Readonly<Record<string, any>>, client: OpenClient, ctx: ProviderContext): Promise<{ readonly table: DataTable; readonly notes?: readonly string[] }>;
}

/**
 * Expected failures are ProviderErrors already. Anything else tripped over an answer
 * that does not look as documented, such as a maintenance notice sent with HTTP 200.
 */
function guarded(label: string, endpoint: OpenEndpoint): OpenEndpoint['run'] {
  return async (...args) => {
    try {
      return await endpoint.run(...args);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      const { kind, reason } = describeFailure(error) ?? {};
      const failure = kind && reason
        ? new ProviderError(kind, reason, undefined, reason)
        : new ProviderError('invalid_response', `${label} 返回的内容无法识别，请稍后再试`);
      throw Object.assign(failure, { cause: error });
    }
  };
}

export function createOpenCatalog(id: string, label: string, endpoints: readonly OpenEndpoint[]): LocalCatalog {
  const items = new Map(endpoints.map(endpoint => {
    const { title, summary, category, properties, required = [] } = endpoint;
    const name = `${id}.${endpoint.name}`;
    return [name, { endpoint: { ...endpoint, run: guarded(label, endpoint) }, entry: { name, title, summary, category }, inputSchema: { type: 'object', properties, required } }] as const;
  }));
  const documents = [...items.values()].map(({ endpoint: { aliases, market, appliesTo, notFor }, entry }) => (
    { entry, aliases, market, appliesTo, notFor }
  ));
  const index = new CatalogSearchIndex(documents);
  const find = (name: string) => {
    const item = items.get(name);
    if (!item) throw new ProviderError('unsupported', `${label} 没有接口 ${name.slice(0, 80)}，可用：${[...items.keys()].join('、')}`);
    return item;
  };

  return {
    documents,
    excluding(disabled) {
      const visible = endpoints.filter(endpoint => !disabled.has((id + '.' + endpoint.name).toLowerCase()));
      return visible.length === endpoints.length ? this : { ...createOpenCatalog(id, label, visible), mentions: this.mentions };
    },
    async search(query, options) {
      return index.search(query, options);
    },
    async describe(name) {
      const { entry, inputSchema } = find(name);
      return { entry, inputSchema };
    },
    async call(name, args, ctx): Promise<ProviderResult> {
      const { endpoint, inputSchema } = find(name);
      const errors = validateAgainstSchema(args, inputSchema);
      if (errors.length > 0) throw new ProviderError('invalid_input', `${name} 参数有误：${errors.slice(0, 10).join('；')}`);
      const base = { label, signal: ctx.signal };
      const { table, notes } = await endpoint.run(args, {
        json: (url, options) => getJson(url, { ...base, ...options }),
        text: (url, options) => getText(url, { ...base, ...options }),
      }, ctx);
      if (table.rows.length === 0) throw new ProviderError('empty', `${name} 没有符合条件的数据`);
      return { kind: 'tables', tables: [table], notes };
    },
  };
}

/** A source that is reached only through the catalog tools, so it adds nothing to tools/list. */
export function createOpenProvider(id: string, label: string, endpoints: readonly OpenEndpoint[]): SourceProvider {
  return {
    id,
    label,
    defaultPriority: 1100,
    credentials: [],
    tools: [],
    supports: () => false,
    async execute() {
      throw new ProviderError('unsupported', `${label} 只通过目录工具提供数据`);
    },
    catalog: createOpenCatalog(id, label, endpoints),
  };
}

/** A number, or a blank cell when upstream sent nothing usable. */
export const num = parseNumber;

/** A 0–1 share as percent. */
export function percent(value: unknown): number | undefined {
  const share = parseNumber(value);
  return share === undefined ? undefined : convertUnit(share, '小数', '%');
}

function isoTime(value: unknown, unit: '秒' | '毫秒'): string | undefined {
  const time = parseNumber(value);
  return time === undefined ? undefined : new Date(convertUnit(time, unit, '毫秒')).toISOString();
}

/** The caller states the unit of the timestamp: seconds read as milliseconds land in 1970. */
export function utcDay(value: unknown, unit: '秒' | '毫秒'): string | undefined {
  return isoTime(value, unit)?.slice(0, 10);
}

export function utcMinute(value: unknown, unit: '秒' | '毫秒'): string | undefined {
  return isoTime(value, unit)?.slice(0, 16).replace('T', ' ');
}

export function query(params: Readonly<Record<string, unknown>>): string {
  return new URLSearchParams(Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => [key, String(value)])).toString();
}

/** Columns in order of importance: the renderer drops the last ones first. */
export function columns(...specs: readonly (readonly [key: string, label: string, type?: ColumnMeta['type'], unit?: string])[]): ColumnMeta[] {
  return specs.map(([key, label, type = 'string', unit], priority) => ({ key, label, type, priority, ...(unit && { unit }) }));
}

export function limitProperty(fallback: number, maximum: number) {
  return { type: 'integer', minimum: 1, maximum, description: `返回条数，默认 ${fallback}` } as const;
}

/** Rejects text that would change the meaning of the upstream request. */
export function matching(value: unknown, pattern: RegExp, message: string): string {
  const text = String(value).trim();
  if (!pattern.test(text)) throw new ProviderError('invalid_input', message);
  return text;
}

export const DATE_PROPERTY = (description: string) => ({ type: 'string', description: `${description}，格式 YYYY-MM-DD` });

/** The pattern alone lets 2026-02-30 through, and upstreams answer that with anything from an error to an empty list. */
export function isoDate(value: unknown): string {
  const text = matching(value, /^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD');
  if (!isIsoDay(text)) throw new ProviderError('invalid_input', `日期 ${text} 不存在`);
  return text;
}

export function shiftDays(date: string, days: number): string {
  return new Date(Date.parse(date) + convertUnit(days, '天', '毫秒')).toISOString().slice(0, 10);
}

/** Both ends checked and in order. The end defaults to today, the start to `days` before the end. */
export function isoRange(start: unknown, end: unknown, days: number): { readonly start: string; readonly end: string } {
  const last = isBlank(end) ? new Date().toISOString().slice(0, 10) : isoDate(end);
  const first = isBlank(start) ? shiftDays(last, -days) : isoDate(start);
  if (first > last) throw new ProviderError('invalid_input', `起始日 ${first} 晚于结束日 ${last}${isBlank(end) ? '（按 UTC 的今天）' : ''}`);
  return { start: first, end: last };
}
