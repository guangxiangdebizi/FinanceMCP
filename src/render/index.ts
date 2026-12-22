import type { BuiltinResult } from '../providers/extension.js';
import type { ProviderResult } from '../providers/types.js';
import type { ToolResult } from '../toolResult.js';
import { renderTables } from './tables.js';

function isBuiltinResult(result: ProviderResult): result is BuiltinResult {
  return result.kind === 'text' && 'original' in result;
}

/** The single place where a provider result becomes MCP content. */
export function renderResult(result: ProviderResult): ToolResult {
  if (isBuiltinResult(result)) return result.original;
  const text = result.kind === 'text' ? result.text : renderTables(result.tables, result.notes);
  return { content: [{ type: 'text', text }] };
}
