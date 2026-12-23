import type { SourceProvider, ToolDefinition } from '../extension.js';
import { runTwinglyForExistingTool, TWINGLY_MAX_RESULTS } from './client.js';
import { TWINGLY_CREDENTIAL, withTwinglyKey } from './config.js';

/** Twingly 一次最多返回 250 条，低于工具默认声明的上限。 */
function describeTool(tool: ToolDefinition): ToolDefinition {
  if (tool.name !== 'hot_news_7x24') return tool;
  const properties = tool.inputSchema.properties as Record<string, unknown> | undefined;
  const limit = properties?.limit as Record<string, unknown> | undefined;
  return {
    ...tool,
    description: `${tool.description}。当前请求将优先使用 Twingly，因此 limit 最大为${TWINGLY_MAX_RESULTS}`,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...properties,
        limit: {
          ...limit,
          description: `返回条数，默认100；当前首选数据源为 Twingly，最大${TWINGLY_MAX_RESULTS}`,
          maximum: TWINGLY_MAX_RESULTS,
        },
      },
    },
  };
}

export const twinglyProvider: SourceProvider = {
  id: 'twingly',
  label: 'Twingly',
  defaultPriority: 20,
  credentials: [TWINGLY_CREDENTIAL],
  // HTTP 4xx 表示 Twingly 不接受这次查询，映射为 unsupported，文案沿用 v4。
  failureReasons: { unsupported: '请求不可用' },
  tools: ['finance_news', 'hot_news_7x24'],
  supports: () => true,
  describeTool,
  async execute({ tool, args }, ctx) {
    return { kind: 'text', text: await withTwinglyKey(ctx, () => runTwinglyForExistingTool(tool, args)) };
  },
};
