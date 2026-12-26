import type { ResultStatus } from './providers/types.js';

/** MCP tools/call result as produced by the formatters and sent to clients. */
export type ToolContent = { type?: string; text?: string; [key: string]: unknown };
export type ToolResult = { content?: ToolContent[]; [key: string]: unknown };

const STATUS = Symbol('resultStatus');

export function recordResult(text: string, hasRows: boolean, empty: Exclude<ResultStatus, 'data'> = 'uncovered') {
  return { content: [{ type: 'text', text }], [STATUS]: hasRows ? 'data' as const : empty };
}

export function statusOf(result: ToolResult): ResultStatus {
  return (result as { [STATUS]?: ResultStatus })[STATUS] ?? 'data';
}

export function resultText(result: ToolResult): string {
  return (result.content ?? [])
    .map(item => typeof item.text === 'string' ? item.text : '')
    .join('\n')
    .trim();
}
