/**
 * Why a builtin tool failed, in words that are safe to show.
 *
 * Upstream messages can quote request details, so they never reach the client.
 * The reason is picked from a fixed list; the only variable parts are a Node
 * error code and an HTTP status, both checked against a strict pattern.
 */
import type { ProviderErrorKind } from '../providers/types.js';

export type Failure = { readonly kind: ProviderErrorKind; readonly reason: string };

/** A symbol key, so the marker is not serialized into the MCP response. */
const FAILURE = Symbol('failure');

const NETWORK_CODE = /^(?:E[A-Z_]{2,30}|UND_ERR_[A-Z_]{2,40}|CERT_[A-Z_]{2,40}|[A-Z_]{0,20}SELF_SIGNED[A-Z_]{0,30}|UNABLE_TO_[A-Z_]{2,40})$/;
const TIMEOUT_CODE = /TIMEDOUT|TIMEOUT/;

/** Matched against the upstream message, first hit wins. */
const UPSTREAM_MESSAGES: ReadonlyArray<readonly [RegExp, ProviderErrorKind, string]> = [
  [/token\s*(?:不对|无效|错误|过期|失效)|(?:invalid|expired)\s+token/i, 'auth', 'Token 无效，请检查是否填写正确'],
  [/每(?:分钟|小时|天|日)[^\n]{0,20}(?:访问|次)|频次|访问[^\n]{0,10}超限/, 'rate_limit', '访问频次超限，请稍后再试'],
  [/权限|积分/, 'quota', '账号积分或权限不足'],
  [/无效交易对/, 'unsupported', '交易对不存在或已下线'],
];

/** `fetch failed` keeps the useful code one or two `cause` levels down. */
function networkCode(error: unknown): string | undefined {
  let current: any = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current.code === 'string' && NETWORK_CODE.test(current.code)) return current.code;
    current = current.cause ?? current.errors?.[0];
  }
  return undefined;
}

export function describeFailure(error: unknown): Failure | undefined {
  if (!(error instanceof Error)) return undefined;
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return { kind: 'timeout', reason: '请求超时' };

  const code = networkCode(error);
  if (code) {
    return TIMEOUT_CODE.test(code)
      ? { kind: 'timeout', reason: `连接超时（${code}），请检查网络或代理` }
      : { kind: 'unavailable', reason: `网络连接失败（${code}），请检查网络或代理` };
  }
  if (error.message === 'fetch failed') return { kind: 'unavailable', reason: '网络连接失败，请检查网络或代理' };

  for (const [pattern, kind, reason] of UPSTREAM_MESSAGES) {
    if (pattern.test(error.message)) return { kind, reason };
  }

  const status = /请求失败\s*[:：]\s*([1-5]\d\d)\b/.exec(error.message)?.[1];
  if (!status) return undefined;
  if (status === '401' || status === '403') return { kind: 'auth', reason: `上游拒绝访问（HTTP ${status}）` };
  if (status === '429') return { kind: 'rate_limit', reason: '访问频次超限（HTTP 429）' };
  return { kind: 'unavailable', reason: `上游返回 HTTP ${status}` };
}

/** Marks a failure result with its cause, so the router can report it. */
export function failed<T extends object>(error: unknown, result: T): T {
  const failure = describeFailure(error);
  return failure ? Object.assign(result, { [FAILURE]: failure }) : result;
}

export function failureOf(result: object): Failure | undefined {
  return (result as { [FAILURE]?: Failure })[FAILURE];
}
