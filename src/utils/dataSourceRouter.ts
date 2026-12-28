import { getEnabledProviders, getSourcePriority, getView } from '../config.js';
import { fromBuiltinResult } from '../providers/builtin.js';
import { createProviderContext, hasCredentials } from '../providers/credentials.js';
import { matchesCapability, type SourceProvider } from '../providers/extension.js';
import {
  type DataProvider,
  ProviderError,
  type ProviderErrorKind,
  type ProviderResult,
  type ResultStatus,
  type ToolRequest,
} from '../providers/types.js';
import { renderResult } from '../render/index.js';
import { applyQuoteContract } from './quoteContract.js';
import type { ToolResult } from '../toolResult.js';

/** `failure` is the user-facing reason; absent on success. */
type RouteStatus = ResultStatus | 'failed';
type SourceAttempt = { provider: SourceProvider; status: RouteStatus; failure?: string };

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
  if (request.tool === 'company_performance' && request.args.as_of !== undefined &&
    !provider.capabilities?.some(row => row.asOf && matchesCapability(row, request))) return false;
  return provider.tools.includes(request.tool) && provider.supports(request);
}

function outcome(result: ProviderResult): ResultStatus {
  const empty = result.kind === 'tables' ? result.tables.every(table => table.rows.length === 0) : !result.text.trim();
  if (result.status === 'no_records' && result.kind === 'tables' && !empty) throw new ProviderError('invalid_response', '无记录状态与返回数据冲突');
  if (empty && result.status !== 'no_records') throw new ProviderError('empty', '数据源返回了空结果');
  return result.status ?? 'data';
}

function attemptLabel({ provider, failure, status }: SourceAttempt): string {
  return `${provider.label}（${failure ?? (status === 'no_records' ? '确认无记录' : '成功')}）`;
}

function withRoute(result: ToolResult, attempts: SourceAttempt[], status: RouteStatus, source?: string): ToolResult {
  const route = attempts.map(({ provider, status, failure }) => ({
    source: provider.id, status, ...(failure && { reason: failure }),
  }));
  return {
    ...result,
    structuredContent: { ...result.structuredContent as object, status, source: source ?? null, route },
  };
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
  let explanation: { provider: SourceProvider; result: ToolResult } | undefined;

  for (const provider of orderedProviders()) {
    if (name === 'company_performance' && args.source !== undefined && args.source !== provider.id) continue;
    if (!hasCredentials(provider)) continue;
    if (!canServe(provider, request)) {
      if (provider.reportsUnsupported) attempts.push({ provider, status: 'uncovered', failure: reasonFor(provider, 'unsupported') });
      continue;
    }

    try {
      const result = provider.builtin && runBuiltin
        ? fromBuiltinResult(await runBuiltin())
        : await provider.execute(request, createProviderContext(provider));
      const status = outcome(result);
      const rendered = renderResult(result, getView(args.view));
      if (status === 'uncovered') {
        attempts.push({ provider, status, failure: reasonFor(provider, 'empty') });
        explanation ??= { provider, result: rendered };
        continue;
      }
      const answer = status === 'data' ? applyQuoteContract(request, result.quote, rendered, attempts.length > 0) : rendered;
      attempts.push({ provider, status });
      return withRoute(annotateResult(answer, provider, attempts), attempts, status, provider.id);
    } catch (error) {
      if (error instanceof ProviderError && error.kind === 'invalid_input') throw error;
      attempts.push({
        provider,
        status: error instanceof ProviderError && ['empty', 'unsupported'].includes(error.kind) ? 'uncovered' : 'failed',
        failure: error instanceof ProviderError ? error.reason ?? reasonFor(provider, error.kind) : '调用失败',
      });
    }
  }

  const status = attempts.some(item => item.status === 'failed') ? 'failed' : 'uncovered';
  // Keep the source's actionable explanation for old callers, after trying every alternative.
  if (explanation && status === 'uncovered') {
    const { result, provider } = explanation;
    return withRoute(annotateResult(result, provider, attempts), attempts, status, provider.id);
  }
  const route = attempts.length
    ? attempts.map(attemptLabel).join(' → ')
    : '没有已配置且支持该请求的数据源';
  const message = name === 'company_performance' && args.as_of !== undefined && status === 'uncovered'
    ? '当前来源未覆盖该 as_of 查询。需支持历史版本的来源、三大正式报表、单个 ts_code 和 period；未改用最新版。'
    : '没有可用的数据源完成本次请求。';
  return withRoute({
    isError: true,
    content: [{
      type: 'text',
      text: `数据来源: 无\n数据源路由: ${route}\n\n# 数据查询失败\n\n${message}`,
    }],
  }, attempts, status);
}
