import { getEnabledProviders, getSourcePriority, getView } from '../config.js';
import { fromBuiltinResult } from '../providers/builtin.js';
import { createProviderContext, hasCredentials } from '../providers/credentials.js';
import type { SourceProvider } from '../providers/extension.js';
import {
  type DataProvider,
  ProviderError,
  type ProviderErrorKind,
  type ProviderResult,
  type ToolRequest,
} from '../providers/types.js';
import { renderResult } from '../render/index.js';
import type { ToolResult } from '../toolResult.js';

/** `failure` is the user-facing reason; absent on success. */
type SourceAttempt = { provider: SourceProvider; failure?: string };

const DEFAULT_REASONS: Record<ProviderErrorKind, string> = {
  not_configured: '未配置凭证',
  auth: '凭证不可用',
  quota: '额度不足',
  rate_limit: '限流',
  timeout: '超时',
  unavailable: '服务不可用',
  invalid_response: '响应无效',
  invalid_input: '请求参数无效',
  unsupported: '接口未覆盖',
  empty: '无匹配数据',
};

function reasonFor(provider: SourceProvider, kind: ProviderErrorKind): string {
  return provider.failureReasons?.[kind] ?? DEFAULT_REASONS[kind];
}

/** Caller priority first, then everything it did not mention, in default order. */
function orderedProviders(): SourceProvider[] {
  const providers = getEnabledProviders();
  const preferred = getSourcePriority().flatMap(id => providers.filter(provider => provider.id === id));
  return [...new Set([...preferred, ...providers])];
}

function canServe(provider: SourceProvider, request: ToolRequest): boolean {
  return provider.tools.includes(request.tool) && provider.supports(request);
}

function assertNotEmpty(result: ProviderResult): ProviderResult {
  if (result.kind === 'tables' && result.tables.every(table => table.rows.length === 0)) {
    throw new ProviderError('empty', '数据源返回了空表');
  }
  return result;
}

function attemptLabel({ provider, failure }: SourceAttempt): string {
  return `${provider.label}（${failure ?? '成功'}）`;
}

/** States which source answered and, when more than one was tried, the way there. */
export function annotateResult(result: ToolResult, provider: Pick<DataProvider, 'label'>, attempts: readonly SourceAttempt[] = []): ToolResult {
  const route = attempts.length > 1
    ? `\n数据源路由: ${attempts.map(attemptLabel).join(' → ')}`
    : '';
  const header = `数据来源: ${provider.label}${route}\n\n`;
  const content = [...(result.content ?? [])];
  const firstTextIndex = content.findIndex(item => typeof item.text === 'string');
  if (firstTextIndex >= 0) {
    content[firstTextIndex] = {
      ...content[firstTextIndex],
      text: `${header}${content[firstTextIndex].text}`,
    };
  } else {
    content.unshift({ type: 'text', text: `${header}${JSON.stringify(result)}` });
  }
  return { ...result, content };
}

/**
 * Tries each registered source in order and returns the first success. Every
 * failure moves on to the next source, except `invalid_input`: the request
 * itself is wrong, so the caller gets the provider's message.
 *
 * `runBuiltin` replaces the execution of builtin providers; callers that
 * already hold the native tool function use it. Normal dispatch omits it.
 */
export async function routeToolCall(
  name: string,
  args: Record<string, unknown>,
  runBuiltin?: () => Promise<ToolResult>,
): Promise<ToolResult> {
  const request: ToolRequest = { tool: name, args };
  const attempts: SourceAttempt[] = [];

  for (const provider of orderedProviders()) {
    if (!hasCredentials(provider)) continue;
    if (!canServe(provider, request)) {
      if (provider.reportsUnsupported) attempts.push({ provider, failure: reasonFor(provider, 'unsupported') });
      continue;
    }

    try {
      const result = assertNotEmpty(provider.builtin && runBuiltin
        ? fromBuiltinResult(await runBuiltin())
        : await provider.execute(request, createProviderContext(provider)));
      const rendered = renderResult(result, getView(args.view));
      attempts.push({ provider });
      return annotateResult(rendered, provider, attempts);
    } catch (error) {
      if (error instanceof ProviderError && error.kind === 'invalid_input') throw error;
      attempts.push({
        provider,
        failure: error instanceof ProviderError ? error.reason ?? reasonFor(provider, error.kind) : '调用失败',
      });
    }
  }

  const route = attempts.length
    ? attempts.map(attemptLabel).join(' → ')
    : '没有已配置且支持该请求的数据源';
  return {
    isError: true,
    content: [{
      type: 'text',
      text: `数据来源: 无\n数据源路由: ${route}\n\n# 数据查询失败\n\n没有可用的数据源完成本次请求。`,
    }],
  };
}
