/** Adapts the existing tool formatters, which report failures as text, to the provider contract. */
import { resultText, type ToolResult } from '../toolResult.js';
import { failureOf } from '../utils/failure.js';
import type { BuiltinResult } from './extension.js';
import { ProviderError, type ProviderErrorKind, type ToolRequest } from './types.js';

export type ToolRunner = (args: Readonly<Record<string, any>>) => Promise<ToolResult>;

/** Used when a builtin tool did not mark why it failed. */
export const BUILTIN_FAILURE_REASONS: Partial<Record<ProviderErrorKind, string>> = { unavailable: '调用失败' };

function isFailureText(text: string): boolean {
  if (!text) return false;
  if (/暂无数据|未找到相关数据|未获取到任何/.test(text)) return false;
  return /(^|\n)\s*❌(?!\s*未找到)|获取[^\n]{0,30}失败|查询[^\n]{0,30}(?:失败|发生错误)|搜索失败|错误信息\s*[:：]/m.test(text);
}

/** The upstream text stays out of the error, because it may quote request details. */
export function fromBuiltinResult(original: ToolResult): BuiltinResult {
  const text = resultText(original);
  if (isFailureText(text)) {
    const failure = failureOf(original);
    throw new ProviderError(failure?.kind ?? 'unavailable', '内置工具返回了失败结果', undefined, failure?.reason);
  }
  return { kind: 'text', text, original };
}

export async function runBuiltinTool(
  runners: Readonly<Record<string, ToolRunner>>,
  request: ToolRequest,
): Promise<BuiltinResult> {
  const run = Object.hasOwn(runners, request.tool) ? runners[request.tool] : undefined;
  if (!run) throw new ProviderError('unsupported', `不支持工具 ${request.tool}`);
  return fromBuiltinResult(await run(request.args));
}
