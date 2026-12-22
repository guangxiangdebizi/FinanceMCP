/** MCP tools/call result as produced by the formatters and sent to clients. */
export type ToolContent = { type?: string; text?: string; [key: string]: unknown };
export type ToolResult = { content?: ToolContent[]; [key: string]: unknown };

export function resultText(result: ToolResult): string {
  return (result.content ?? [])
    .map(item => typeof item.text === 'string' ? item.text : '')
    .join('\n')
    .trim();
}
