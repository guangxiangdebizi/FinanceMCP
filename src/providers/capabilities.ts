import type { ToolRequest } from './types.js';

/** One row is a conjunction. Never combine fields from two rows to approve a call. */
export interface Capability {
  readonly tool: string;
  readonly when: Readonly<Record<string, readonly (string | undefined)[]>>;
  readonly input?: { readonly arg: string; readonly pattern: RegExp; readonly example: string };
}

export function matchesConditions(rule: Capability, { tool, args }: ToolRequest): boolean {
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
