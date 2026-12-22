import type { BuiltinResult } from '../providers/extension.js';
import type { ProviderResult } from '../providers/types.js';
import type { ToolResult } from '../toolResult.js';
import { renderTables } from './tables.js';
import type { View } from './views.js';

function isBuiltinResult(result: ProviderResult): result is BuiltinResult {
  return result.kind === 'text' && 'original' in result;
}

/** The single place where a provider result becomes MCP content. */
export function renderResult(result: ProviderResult, view: View = 'auto'): ToolResult {
  if (isBuiltinResult(result)) return result.original;
  if (result.kind === 'text') return { content: [{ type: 'text', text: result.text }] };
  const { text, structuredContent } = renderTables(result.tables, result.notes, view);
  return { content: [{ type: 'text', text }], structuredContent };
}
