/**
 * Optional registration details that the frozen contract in types.ts has no
 * field for. Every member is optional, so a plain DataProvider can be
 * registered as is.
 */
import type { Capability } from './capabilities.js';
import type { BarSource } from '../quotes/types.js';
import type { ToolResult } from '../toolResult.js';
import type { DataProvider, ProviderErrorKind, ProviderResult } from './types.js';

export { matchesCapability, matchesConditions, type Capability } from './capabilities.js';

/** Extra places a credential is accepted from, tried after CredentialSpec.header. */
export interface CredentialAliases {
  /** Lower-case header names. Redacted and allowed by CORS like the main header. */
  readonly headers?: readonly string[];
  /** Accept `Authorization: Bearer <credential>`. At most one provider may claim it. */
  readonly bearer?: boolean;
  /** Query parameter names. Their values are redacted from logged URLs. */
  readonly query?: readonly string[];
}

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: { readonly properties?: unknown; readonly [key: string]: unknown };
}

export interface SourceProvider extends DataProvider {
  /** Parameter combinations available without calling the upstream service. */
  readonly capabilities?: readonly Capability[];
  /** Prefer concise tool schemas when this source is configured. */
  readonly preferLeanSchema?: boolean;
  /** Keyed by CredentialSpec.field. */
  readonly credentialAliases?: Readonly<Record<string, CredentialAliases>>;
  /** User-facing reasons that differ from the router defaults. */
  readonly failureReasons?: Readonly<Partial<Record<ProviderErrorKind, string>>>;
  /**
   * List this source as "unsupported" in the route line when it is configured
   * but cannot serve the request. By default such a source is skipped silently.
   */
  readonly reportsUnsupported?: boolean;
  /** Adjust a tool definition while this source is the first choice for the tool. */
  describeTool?(tool: ToolDefinition): ToolDefinition;
  /** Returns `tables`, so callers may pick a view while this source is the first choice. */
  readonly returnsTables?: boolean;
  /** Price history in a common shape, for features that work across sources. */
  readonly quotes?: BarSource;
  /** Wraps the tools shipped with FinanceMCP; see routeToolCall's third argument. */
  readonly builtin?: boolean;
}

/**
 * A `text` result that also carries the original MCP result, because some
 * existing formatters return several content blocks and `text` holds only one.
 */
export type BuiltinResult = Extract<ProviderResult, { kind: 'text' }> & { readonly original: ToolResult };
