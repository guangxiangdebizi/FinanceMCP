import type { ToolRequest } from './types.js';

/** One row is a conjunction. Never combine fields from two rows to approve a call. */
export interface Capability {
  readonly tool: string;
  readonly when: Readonly<Record<string, readonly (string | undefined)[]>>;
  /** Historical filings require explicit opt-in; a latest-only source must not silently serve a cutoff. */
  readonly asOf?: true;
  readonly input?: { readonly arg: string; readonly pattern: RegExp; readonly example: string };
}

export function matchesConditions(rule: Capability, { tool, args }: ToolRequest): boolean {
  if (tool === 'company_performance' && args.as_of !== undefined && !rule.asOf) return false;
  return rule.tool === tool && Object.entries(rule.when).every(([name, allowed]) => {
    const value = args[name];
    if (value != null && typeof value !== 'string') return false;
    return allowed.includes(value?.trim().toLowerCase() || undefined);
  });
}

export function matchesCapability(rule: Capability, request: ToolRequest): boolean {
  if (!matchesConditions(rule, request)) return false;
  const { input } = rule;
  if (!input) return true;
  const value = request.args[input.arg];
  return typeof value === 'string' && input.pattern.test(value.trim().toUpperCase());
}

/** A named tool without restrictions accepts the full schema. Unregistered tools never match. */
export function declareCapabilities(rows: readonly Capability[], tools = [...new Set(rows.map(row => row.tool))],
  validate?: (request: ToolRequest) => boolean) {
  const capabilities = tools.flatMap(tool => {
    const variants = rows.filter(row => row.tool === tool);
    return variants.length ? variants : [{ tool, when: {} }];
  });
  return {
    tools, capabilities,
    supports: (request: ToolRequest) => capabilities.some(row => matchesCapability(row, request)) && (!validate || validate(request)),
  };
}
