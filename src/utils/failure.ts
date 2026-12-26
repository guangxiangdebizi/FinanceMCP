/**
 * Why a builtin tool failed, in words that are safe to show.
 *
 * Upstream messages can quote request details, so they never reach the client.
 * The reason is picked from a fixed list; the only variable parts are a Node
 * error code and an HTTP status, both checked against a strict pattern. The two
 * exceptions are invalidInput() and the reason of a ProviderError, which this
 * project writes itself.
 */
import { ProviderError, type ProviderErrorKind } from '../providers/types.js';
import { INDEX_DATA_TYPES, InvalidToolInputError, MACRO_INDICATORS, STOCK_MARKET_TYPES } from './inputValidation.js';

/** Without a `reason` the cause is unknown, and the source's general wording applies. */
export type Failure = { readonly kind: ProviderErrorKind; readonly reason?: string };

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

/**
 * The arguments are wrong, so no source can help and none is asked. Throw it from
 * a builtin tool; the router returns the message to the caller as it is. Say what
 * to change, and never quote upstream text or the refused value.
 */
class InvalidInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidInputError';
  }
}

export function invalidInput(message: string): Error {
  return new InvalidInputError(message);
}

/** What a field should look like. InvalidToolInputError names only the field, first hit wins. */
const FIELD_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/_date$|^period$/, '应为有效的日期，格式 YYYYMMDD，如 20260131'],
  [/code$/, '格式不正确，示例：600519.SH、00700.HK、AAPL、BTCUSDT'],
  [/^market_type$/, `应为 ${STOCK_MARKET_TYPES.join('、')} 之一`],
  [/^data_type$/, `应为 ${INDEX_DATA_TYPES.join('、')} 之一`],
  [/^indicator$/, `应为 ${MACRO_INDICATORS.join('、')} 之一`],
  [/^indicators$/, '应写成 macd(12,26,9) rsi(14) 这样，多个指标用空格分隔'],
  [/^timeframe$/, '应为 daily、weekly 或 monthly'],
];

function fieldReason({ message }: InvalidToolInputError): string {
  const field = /^Invalid (\w{1,40})$/.exec(message)?.[1];
  if (!field) return '参数取值无效，请核对工具说明';
  return `参数 ${field} ${FIELD_HINTS.find(([pattern]) => pattern.test(field))?.[1] ?? '取值无效，请核对工具说明'}`;
}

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
  if (error instanceof ProviderError) return { kind: error.kind, reason: error.reason };
  if (error instanceof InvalidInputError) return { kind: 'invalid_input', reason: error.message };
  if (error instanceof InvalidToolInputError) return { kind: 'invalid_input', reason: fieldReason(error) };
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

/**
 * Marks a result as failed. The marker decides, never the wording: a result
 * without it is a success, whatever its text says. "No records" is an answer
 * and stays unmarked.
 */
export function failed<T extends object>(error: unknown, result: T): T {
  const failure: Failure = describeFailure(error) ?? { kind: 'unavailable' };
  return Object.assign(result, { [FAILURE]: failure });
}

export function failureOf(result: object): Failure | undefined {
  return (result as { [FAILURE]?: Failure })[FAILURE];
}
