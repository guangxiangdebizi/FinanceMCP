import { getConfiguredCredentialSources, getSourcePriority } from './config.js';
import type { ToolDefinition } from './providers/extension.js';
import { listProviders } from './providers/registry.js';
import { isToolBacked } from './toolAvailability.js';
import { toolList } from './tools/index.js';
import type { ToolResult } from './toolResult.js';
import { routeToolCall } from './utils/dataSourceRouter.js';

export { toolList };

/** Lets the source that will be tried first adjust the schema, e.g. a lower row limit. */
function contextualizeTool(tool: ToolDefinition): ToolDefinition {
  const configured = new Set(getConfiguredCredentialSources());
  const candidates = listProviders()
    .filter(provider => configured.has(provider.id) && provider.tools.includes(tool.name));
  const firstId = getSourcePriority().find(id => candidates.some(provider => provider.id === id));
  const first = candidates.find(provider => provider.id === firstId);
  return first?.describeTool?.(tool) ?? tool;
}

export function isToolAvailable(name: string): boolean {
  return toolList.some(tool => tool.name === name) && isToolBacked(name);
}

export function getAvailableToolList(): ToolDefinition[] {
  return toolList
    .filter(tool => isToolBacked(tool.name))
    .map(contextualizeTool);
}

export function assertToolAvailable(name: string): void {
  if (!toolList.some(tool => tool.name === name)) {
    throw new Error(`Unknown tool: ${name}`);
  }
  if (!isToolAvailable(name)) {
    throw new Error(`Tool ${name} is not available for the configured API credentials`);
  }
}

export async function dispatchTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  assertToolAvailable(name);
  return routeToolCall(name, args);
}
