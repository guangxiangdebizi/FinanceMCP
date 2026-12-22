import { ColumnMeta, DataTable, ProviderError } from '../types.js';
import { UpstreamResult, UpstreamTool } from './client.js';
import { CATEGORY_RULES, ColumnRule, CURRENCY_ALIASES, SeriesRule, ToolMapping } from './mappings.js';

type Row = Readonly<Record<string, unknown>>;

const MAX_CANDIDATE_DESCRIPTION = 120;
const REST_PRIORITY = 100;

function isMissing(value: unknown): boolean {
  return value === undefined || value === null || value === '' || value === '-' || value === '--';
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.replace(/,/g, '').trim();
  return /^[+-]?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(text) ? Number(text) : null;
}

/** Drops the binary noise that scaling introduces, e.g. 0.07 * 10000 = 700.0000000000001. */
function scaled(value: number, scale: number): number {
  return scale === 1 ? value : Number((value * scale).toPrecision(15));
}

function convert(value: unknown, rule: ColumnRule): unknown {
  if (isMissing(value)) return null;
  if (rule.type !== 'number') return String(value).replace(/\s+/g, ' ').trim();
  const number = toNumber(value);
  return number === null ? null : scaled(number, rule.scale ?? 1);
}

function lookup(names: Iterable<string>): Map<string, string> {
  return new Map([...names].map(name => [name.toLowerCase(), name]));
}

function columnNames(result: UpstreamResult): string[] {
  const rows = result.rows ?? [];
  return [...new Set([...Object.keys(result.columns ?? {}), ...rows.flatMap(row => Object.keys(row))])];
}

/** The currency column decides. Column labels say "元" for USD data too, so they are never consulted. */
function currencyOf(result: UpstreamResult): string | undefined {
  const column = lookup(columnNames(result)).get('currency');
  if (!column) return undefined;
  const codes = new Set((result.rows ?? [])
    .map(row => row[column])
    .filter(value => !isMissing(value))
    .map(value => String(value).trim())
    .map(value => CURRENCY_ALIASES[value] ?? value.toUpperCase()));
  return codes.size === 1 ? [...codes][0] : undefined;
}

/** Splits "注册资本(万元)" into a label and a unit; a known currency replaces the generic "元". */
function parseLabel(raw: string, currency?: string): { label: string; unit?: string } {
  const match = /^(.+?)[(（]([^()（）]{1,8})[)）]$/.exec(raw.trim());
  if (!match || !/[%元股手点笔人倍户天家张份吨]$/.test(match[2])) return { label: raw.trim() };
  const unit = currency && match[2].endsWith('元') ? `${match[2].slice(0, -1)}${currency}` : match[2];
  return { label: match[1], unit };
}

function inferType(rows: readonly Row[], key: string): ColumnMeta['type'] {
  const values = rows.map(row => row[key]).filter(value => !isMissing(value));
  if (values.length === 0) return 'string';
  if (values.every(value => typeof value === 'number')) return 'number';
  if (values.every(value => typeof value === 'boolean')) return 'boolean';
  if (values.every(value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value))) return 'date';
  return 'string';
}

function restColumns(result: UpstreamResult, skip: ReadonlySet<string>, currency?: string): ColumnMeta[] {
  const rows = result.rows ?? [];
  return columnNames(result)
    .filter(name => !skip.has(name))
    .map((name, index) => ({
      key: name,
      ...parseLabel(result.columns?.[name] ?? name, currency),
      type: inferType(rows, name),
      priority: REST_PRIORITY + index,
    }));
}

function buildRow(entries: readonly (readonly [string, unknown])[]): Row {
  return Object.fromEntries(entries);
}

export function totalOf(result: UpstreamResult): number | undefined {
  return typeof result.requested === 'number' ? result.requested : undefined;
}

/** Applies a mapping's column rules: canonical keys, base units and the currency of the data. */
export function normalizeMapped(result: UpstreamResult, mapping: ToolMapping): { table: DataTable; notes: string[] } {
  const names = lookup(columnNames(result));
  const rows = result.rows ?? [];
  const currency = currencyOf(result) ?? (names.has('currency') ? undefined : mapping.fallbackCurrency);
  const rules = mapping.columns.flatMap(rule => {
    const source = names.get(rule.from.toLowerCase());
    return source === undefined ? [] : [{ rule, source }];
  });
  const absent = mapping.columns.filter(rule => rule.required && !names.has(rule.from.toLowerCase()));
  if (absent.length > 0 || (mapping.columns.length > 0 && rules.length === 0)) {
    const detail = absent.length > 0 ? `，缺少 ${absent.map(rule => rule.from).join('、')}` : '';
    throw new ProviderError('invalid_response', `聚源接口 ${mapping.api} 的返回列与预期不符${detail}`);
  }

  const mapped: ColumnMeta[] = rules.map(({ rule }) => ({
    key: rule.key,
    label: rule.label,
    ...(rule.unit === 'currency' ? currency && { unit: currency } : rule.unit && { unit: rule.unit }),
    type: rule.type,
    priority: rule.priority,
  }));
  const rest = mapping.rest === 'keep' ? restColumns(result, new Set(rules.map(item => item.source)), currency) : [];
  const usesCurrency = rules.some(({ rule }) => rule.unit === 'currency');
  return {
    table: {
      title: mapping.title,
      columns: [...mapped, ...rest],
      rows: rows.map(row => buildRow([
        ...rules.map(({ rule, source }) => [rule.key, convert(row[source], rule)] as const),
        ...rest.map(column => [column.key, isMissing(row[column.key]) ? null : row[column.key]] as const),
      ])),
      total: totalOf(result),
    },
    notes: usesCurrency && !currency ? ['上游没有给出唯一币种，价格和金额未标注币种'] : [],
  };
}

function candidateRows(result: UpstreamResult): Row[] {
  return (result.candidates ?? []).map(item => ({
    keyword: result.keyword,
    caption: item.caption,
    code: item.code,
    ref_code: item.ref_code,
    group_name: item.group_name,
    description: String(item.description ?? '').replace(/\s+/g, ' ').slice(0, MAX_CANDIDATE_DESCRIPTION),
  }));
}

const CANDIDATE_LABELS = {
  keyword: '关键词', caption: '名称', code: '内码', ref_code: '市场代码', group_name: '分组', description: '说明',
};

/** Keeps upstream columns, units and values as they are. Used for interfaces without a mapping. */
export function normalizeGeneric(result: UpstreamResult, options: { title?: string; hidden?: readonly string[] } = {}): DataTable {
  const source: UpstreamResult = result.candidates
    ? { ...result, columns: CANDIDATE_LABELS, rows: candidateRows(result) }
    : result;
  const columns = restColumns(source, new Set(options.hidden), currencyOf(source));
  return {
    title: options.title ?? result.api_name,
    columns,
    rows: (source.rows ?? []).map(row => buildRow(columns.map(column => [column.key, row[column.key] ?? null] as const))),
    total: totalOf(result),
  };
}

export function isTabular(result: UpstreamResult): boolean {
  return Array.isArray(result.rows) || Array.isArray(result.candidates);
}

/**
 * Indicators whose every name segment is accounted for by the rule. A leftover
 * segment such as "居住类" marks a sub-item, so the row is not the headline series.
 */
export function matchSeries(rows: readonly Row[], rule: SeriesRule, allow: readonly RegExp[], frequency: string): Row[] {
  return rows.filter(row => {
    if (String(row.frequency ?? '').trim() !== frequency) return false;
    const segments = String(row.indicName ?? '').normalize('NFKC').split(':').map(part => part.trim()).filter(Boolean);
    return rule.require.every(pattern => segments.some(segment => pattern.test(segment)))
      && segments.every(segment => [...rule.require, ...allow].some(pattern => pattern.test(segment)));
  });
}

export function describeTool(tool: UpstreamTool): { title: string; summary: string; category: string } {
  const lines = (tool.description ?? '')
    .split(/\n+/)
    .map(line => line.replace(/[*#>`]/g, '').trim())
    .filter(Boolean);
  const title = tool.annotations?.title?.trim() || lines[0] || tool.name;
  const body = lines.find(line => line !== title && line !== '核心能力') ?? title;
  const summary = body.length > 100 ? `${body.slice(0, 100)}…` : body;
  return { title, summary, category: CATEGORY_RULES.find(rule => rule.pattern.test(title))?.category ?? '其他' };
}
