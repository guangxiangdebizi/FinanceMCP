/**
 * Provider contract for FinanceMCP v5.
 *
 * Every data source (Tushare, Qveris, Twingly, Binance, public web, Gildata, ...)
 * implements DataProvider and is added to the registry once. Tool visibility,
 * credential extraction, header redaction, CORS headers, source priority and
 * routing are all derived from the descriptor, never from per-provider branches.
 */

import type { BarService } from '../quotes/types.js';
import type { DailyQuote } from '../quotes/contract.js';

export type ProviderErrorKind =
  | 'not_configured'
  | 'auth'
  | 'quota'
  | 'rate_limit'
  | 'timeout'
  | 'unavailable'
  | 'invalid_response'
  | 'invalid_input'
  | 'unsupported'
  | 'empty';

/** The router maps `kind` to a user-facing reason; `message` must never contain a credential. */
export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly retryAfterMs?: number,
    /** Replaces the generic wording for `kind`. Must be safe to show to the caller. */
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface CredentialSpec {
  /** Key inside the per-request credential scope, e.g. "gildataToken". */
  readonly field: string;
  /** Environment fallback, also accepted as a key of the X-Config JSON header. */
  readonly env: string;
  /** Lower-case request header. Redacted from logs and allowed by CORS automatically. */
  readonly header: string;
}

export interface ToolRequest {
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
}

export interface ProviderContext {
  /** Price history from whichever source serves it, for features that work across sources. */
  readonly quotes?: BarService;
  /** Resolved for this request only. Never read process.env inside a provider. */
  credential(field: string): string | undefined;
  readonly signal?: AbortSignal;
}

export interface ColumnMeta {
  readonly key: string;
  readonly label: string;
  /** Physical unit after normalization, e.g. "CNY", "HKD", "share", "%". */
  readonly unit?: string;
  readonly type?: 'string' | 'number' | 'date' | 'boolean';
  /** Lower number = kept first when the renderer has to drop columns. */
  readonly priority?: number;
  /** The caller asked for this column by name, so no view leaves it out. */
  readonly requested?: true;
}

export interface DataTable {
  readonly title?: string;
  readonly columns: readonly ColumnMeta[];
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  /** Total rows upstream, when known. The renderer must disclose total > rows.length. */
  readonly total?: number;
}

/** Only an adapter can confirm a complete, empty event search. Unknown coverage is retryable. */
export type ResultStatus = 'data' | 'no_records' | 'uncovered';
export type ProviderResult = { readonly status?: ResultStatus; readonly quote?: DailyQuote } & (
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tables'; readonly tables: readonly DataTable[]; readonly notes?: readonly string[] }
);

export interface CatalogEntry {
  readonly name: string;
  readonly title: string;
  readonly summary: string;
  readonly category?: string;
}

/** Optional progressive disclosure for providers with far more endpoints than tools/list can carry. */
export interface ProviderCatalog {
  search(query: string, options: { category?: string; limit: number }, ctx: ProviderContext): Promise<readonly CatalogEntry[]>;
  describe(name: string, ctx: ProviderContext): Promise<{ entry: CatalogEntry; inputSchema: Readonly<Record<string, unknown>> }>;
  call(name: string, args: Readonly<Record<string, unknown>>, ctx: ProviderContext): Promise<ProviderResult>;
}

export interface DataProvider {
  readonly id: string;
  readonly label: string;
  /** Default position when the caller gives no priority; lower is tried first. */
  readonly defaultPriority: number;
  /** Empty for public or local providers. */
  readonly credentials: readonly CredentialSpec[];
  /** Tools this provider can back. Drives tools/list together with credentials. */
  readonly tools: readonly string[];
  /** Cheap and synchronous: may this exact argument combination be served? */
  supports(request: ToolRequest): boolean;
  /** Throw ProviderError on failure. Mark confirmed empty results explicitly as no_records. */
  execute(request: ToolRequest, ctx: ProviderContext): Promise<ProviderResult>;
  readonly catalog?: ProviderCatalog;
}
