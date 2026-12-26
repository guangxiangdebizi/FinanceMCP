import { createBarService } from './barService.js';
import { DISABLED_SETTING, getEnabledProviders, getSourcePriority, getToolProfile, getView, isDisabled } from './config.js';
import { executeCatalogTool, isCatalogTool, listCatalogTools } from './providers/catalogTools.js';
import { createProviderContext, hasCredentials } from './providers/credentials.js';
import type { SourceProvider, ToolDefinition } from './providers/extension.js';
import { ProviderError } from './providers/types.js';
import { renderResult } from './render/index.js';
import { VIEW_PROPERTY } from './render/views.js';
import { getCatalogProviders, isToolBacked } from './toolAvailability.js';
import { capabilityHint, scopedSchema } from './tools/leanSchema.js';
import { toolList } from './tools/index.js';
import type { ToolResult } from './toolResult.js';
import { annotateResult, routeToolCall } from './utils/dataSourceRouter.js';

export { toolList };

function withView(tool: ToolDefinition): ToolDefinition {
  const properties = tool.inputSchema.properties as Record<string, unknown> | undefined;
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...properties, view: VIEW_PROPERTY } } };
}

/** Source order controls presentation, never the set of reachable combinations. */
function contextualizeTool(tool: ToolDefinition, sources: readonly SourceProvider[]): ToolDefinition {
  const candidates = sources.filter(provider => provider.credentials.length && provider.tools.includes(tool.name));
  const firstId = getSourcePriority().find(id => candidates.some(provider => provider.id === id));
  const first = candidates.find(provider => provider.id === firstId);
  const described = first?.describeTool?.(tool) ?? tool;
  const definition = first?.returnsTables ? withView(described) : described;
  const profile = getToolProfile();
  const concise = profile === 'lean' || profile !== 'full' && candidates.some(p => p.preferLeanSchema);
  return scopedSchema(definition, sources, concise, profile === 'full');
}

export function isToolAvailable(name: string): boolean {
  return toolList.some(tool => tool.name === name) && isToolBacked(name);
}

/** Nothing here writes, places orders or changes an account. Clients may use this to skip a confirmation. */
const READ_ONLY = { annotations: { readOnlyHint: true } } as const;

export function getAvailableToolList(): (ToolDefinition & typeof READ_ONLY)[] {
  const sources = getEnabledProviders().filter(hasCredentials);
  return [
    ...toolList.filter(tool => isToolBacked(tool.name)).map(tool => contextualizeTool(tool, sources)),
    ...listCatalogTools(getCatalogProviders(), createProviderContext, getToolProfile()).filter(tool => !isDisabled(tool.name)),
  ].map(tool => ({ ...tool, ...READ_ONLY }));
}

export function assertToolAvailable(name: string): void {
  if (!toolList.some(tool => tool.name === name)) {
    throw new Error(`Unknown tool: ${name}`);
  }
  if (!isToolAvailable(name)) {
    throw new Error(`Tool ${name} is not available for the configured API credentials`);
  }
}

/** Comes back as a tool result, because the caller fixes it by searching again or changing arguments. */
function refusal(error: unknown): ToolResult {
  if (!(error instanceof ProviderError)) throw error;
  return { content: [{ type: 'text', text: error.message }], isError: true };
}

async function dispatchCatalogTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  try {
    const quotes = createBarService();
    const { provider, result } = await executeCatalogTool(
      { tool: name, args }, getCatalogProviders(), provider => ({ ...createProviderContext(provider), quotes }), getToolProfile(),
    );
    return annotateResult(renderResult(result, getView(args.view)), provider);
  } catch (error) {
    return refusal(error);
  }
}

export async function dispatchTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  if (isDisabled(name)) throw new Error(`Tool ${name} is switched off by ${DISABLED_SETTING.env}`);
  if (isCatalogTool(name)) return dispatchCatalogTool(name, args);
  assertToolAvailable(name);
  const hint = capabilityHint(toolList.find(tool => tool.name === name)!, args, getEnabledProviders().filter(hasCredentials));
  if (hint) return { isError: true, content: [{ type: 'text', text: hint }] };
  // The router throws only when the arguments are wrong; every other failure is worded in its route line.
  return routeToolCall(name, args).catch(refusal);
}
