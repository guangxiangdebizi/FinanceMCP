import { DISABLED_SETTING, getConfiguredCredentialSources, getEnabledProviders, getSourcePriority, getToolProfile, getView, isDisabled } from './config.js';
import { executeCatalogTool, isCatalogTool, listCatalogTools } from './providers/catalogTools.js';
import { createProviderContext } from './providers/credentials.js';
import type { ToolDefinition } from './providers/extension.js';
import { ProviderError } from './providers/types.js';
import { renderResult } from './render/index.js';
import { VIEW_PROPERTY } from './render/views.js';
import { getCatalogProviders, isToolBacked } from './toolAvailability.js';
import { toolList } from './tools/index.js';
import type { ToolResult } from './toolResult.js';
import { annotateResult, routeToolCall } from './utils/dataSourceRouter.js';

export { toolList };

function withView(tool: ToolDefinition): ToolDefinition {
  const properties = tool.inputSchema.properties as Record<string, unknown> | undefined;
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...properties, view: VIEW_PROPERTY } } };
}

/** Lets the source that will be tried first adjust the schema, e.g. a lower row limit. */
function contextualizeTool(tool: ToolDefinition): ToolDefinition {
  const configured = new Set(getConfiguredCredentialSources());
  const candidates = getEnabledProviders()
    .filter(provider => configured.has(provider.id) && provider.tools.includes(tool.name));
  const firstId = getSourcePriority().find(id => candidates.some(provider => provider.id === id));
  const first = candidates.find(provider => provider.id === firstId);
  const described = first?.describeTool?.(tool) ?? tool;
  return first?.returnsTables ? withView(described) : described;
}

export function isToolAvailable(name: string): boolean {
  return toolList.some(tool => tool.name === name) && isToolBacked(name);
}

export function getAvailableToolList(): ToolDefinition[] {
  return [
    ...toolList.filter(tool => isToolBacked(tool.name)).map(contextualizeTool),
    ...listCatalogTools(getCatalogProviders(), createProviderContext, getToolProfile()).filter(tool => !isDisabled(tool.name)),
  ];
}

export function assertToolAvailable(name: string): void {
  if (!toolList.some(tool => tool.name === name)) {
    throw new Error(`Unknown tool: ${name}`);
  }
  if (!isToolAvailable(name)) {
    throw new Error(`Tool ${name} is not available for the configured API credentials`);
  }
}

/** Failures come back as tool results, because the caller fixes them by searching again or changing arguments. */
async function dispatchCatalogTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  try {
    const { provider, result } = await executeCatalogTool(
      { tool: name, args }, getCatalogProviders(), createProviderContext, getToolProfile(),
    );
    return annotateResult(renderResult(result, getView(args.view)), provider);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    return { content: [{ type: 'text', text: error.message }], isError: true };
  }
}

export async function dispatchTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  if (isDisabled(name)) throw new Error(`Tool ${name} is switched off by ${DISABLED_SETTING.env}`);
  if (isCatalogTool(name)) return dispatchCatalogTool(name, args);
  assertToolAvailable(name);
  return routeToolCall(name, args);
}
