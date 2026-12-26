/** Adapts the existing tool formatters, which mark failures with failed(), to the provider contract. */
import { resultText, statusOf, type ToolResult } from '../toolResult.js';
import { DAILY_QUOTE, type DailyQuote } from '../quotes/contract.js';
import { failureOf } from '../utils/failure.js';
import type { BuiltinResult } from './extension.js';
import { ProviderError, type ProviderErrorKind, type ToolRequest } from './types.js';

export type ToolRunner = (args: Readonly<Record<string, any>>) => Promise<ToolResult>;

/** Used when a builtin tool did not mark why it failed. */
export const BUILTIN_FAILURE_REASONS: Partial<Record<ProviderErrorKind, string>> = { unavailable: '调用失败' };

/**
 * Only the marker set by failed() counts, or MCP's own isError. The text is never
 * searched: a headline may say "获取…失败", and a partial answer names what is missing.
 * The upstream text stays out of the error, because it may quote request details.
 */
export function fromBuiltinResult(original: ToolResult): BuiltinResult {
  const failure = failureOf(original) ?? (original.isError === true ? { kind: 'unavailable' as const, reason: undefined } : undefined);
  if (failure) {
    throw new ProviderError(failure.kind, failure.reason ?? '内置工具返回了失败结果', undefined, failure.reason);
  }
  const quote = (original as { [DAILY_QUOTE]?: DailyQuote })[DAILY_QUOTE];
  return { kind: 'text', text: resultText(original), status: statusOf(original), original, ...(quote && { quote }) };
}

export async function runBuiltinTool(
  runners: Readonly<Record<string, ToolRunner>>,
  request: ToolRequest,
): Promise<BuiltinResult> {
  const run = Object.hasOwn(runners, request.tool) ? runners[request.tool] : undefined;
  if (!run) throw new ProviderError('unsupported', `不支持工具 ${request.tool}`);
  return fromBuiltinResult(await run(request.args));
}
