import { retryAfterMs } from '../utils/retryAfter.js';
import { describeFailure } from '../utils/failure.js';
import { TtlCache } from '../utils/ttlCache.js';
import { convertUnit } from '../utils/units.js';
import { SERVER_VERSION } from '../version.js';
import { ProviderError, type ProviderErrorKind } from './types.js';

export interface OpenRequestOptions {
  /** Shown in error messages, e.g. "Polymarket". */
  readonly label: string;
  readonly signal?: AbortSignal;
  /** How long an identical request may be answered from memory. */
  readonly ttlMs?: number;
  readonly headers?: Readonly<Record<string, string>>;
}

const TIMEOUT_MS = 20_000;
/** Before asking again when the server names no time. */
const RETRY_DELAY_MS = 500;
/** Two attempts and this wait fit into the 60 s after which MCP clients give up. A longer wait is reported instead. */
const MAX_RETRY_WAIT_MS = 10_000;
const MAX_BYTES = 6 * 1024 * 1024;
const DEFAULT_TTL_MS = 30_000;
const USER_AGENT = `finance-mcp/${SERVER_VERSION}`;

/** Public data only, so one cache can serve every tenant. Bodies are kept as text and weighed in characters. */
const cache = new TtlCache<{ readonly body: string; readonly staleAt: number }>({
  ttlMs: 24 * 60 * 60 * 1000, maxEntries: 200, maxWeight: 24_000_000,
});
const pending = new Map<string, Promise<string>>();

/** `transient` statuses mean "not now", so the request is sent once more. */
const STATUS_RULES: readonly { from: number; to: number; kind: ProviderErrorKind; message: string; transient?: true }[] = [
  { from: 400, to: 400, kind: 'invalid_input', message: '拒绝了请求参数，请核对代码、日期等取值' },
  { from: 403, to: 403, kind: 'unavailable', message: '拒绝访问，可能是本机网络所在地区受限或请求过于频繁' },
  { from: 404, to: 404, kind: 'invalid_input', message: '没有这个标的或指标，请核对代码' },
  { from: 408, to: 408, kind: 'timeout', message: '请求超时' },
  { from: 410, to: 410, kind: 'unavailable', message: '已下线这个接口，请升级 FinanceMCP' },
  { from: 418, to: 418, kind: 'rate_limit', message: '因请求过于频繁暂时封禁了本机网络' },
  { from: 422, to: 422, kind: 'invalid_input', message: '拒绝了请求参数，请核对代码、日期等取值' },
  { from: 429, to: 429, kind: 'rate_limit', message: '达到免费接口的频率限制', transient: true },
  { from: 451, to: 451, kind: 'unavailable', message: '不向本机网络所在地区提供数据' },
  { from: 504, to: 504, kind: 'timeout', message: '请求超时', transient: true },
  { from: 500, to: 599, kind: 'unavailable', message: '服务暂时不可用', transient: true },
];

/** `retryAfterMs` is set when asking again may help. */
function statusError(label: string, response: Response): ProviderError {
  const { status } = response;
  const rule = STATUS_RULES.find(item => status >= item.from && status <= item.to);
  const asked = retryAfterMs(response);
  const code = rule && rule.from === rule.to ? '' : `（HTTP ${status}）`;
  const when = !asked ? '稍后' : ` ${Math.ceil(convertUnit(asked, '毫秒', '秒'))} 秒后`;
  const advice = rule?.transient || asked !== undefined ? `，请${when}再试` : '';
  return new ProviderError(
    rule?.kind ?? 'unavailable', `${label} ${rule?.message ?? '没有正常返回'}${code}${advice}`, asked ?? (rule?.transient && RETRY_DELAY_MS),
  );
}

async function readLimited(response: Response, label: string): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new ProviderError('invalid_response', `${label} 返回内容过大，请缩小查询范围`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

type OpenResponse = { readonly body: string; readonly cacheable: boolean };

async function attempt(url: string, { label, headers }: OpenRequestOptions): Promise<OpenResponse> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, text/csv;q=0.9, */*;q=0.5', ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw statusError(label, response);
    }
    // This cache is shared across callers and cannot revalidate a stored response.
    const policy = response.headers.get('cache-control') ?? '';
    const cacheable = !/(?:^|,)\s*(?:no-store|private|no-cache)\s*(?:,|=|$)/i.test(policy);
    return { body: await readLimited(response, label), cacheable };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (error instanceof Error && error.name === 'TimeoutError') throw new ProviderError('timeout', `${label} 请求超时，请检查本机网络能否访问该服务`);
    const failure = describeFailure(error);
    throw new ProviderError(failure?.kind ?? 'unavailable', `${label} 连接失败，请检查本机网络能否访问该服务`, undefined, failure?.reason);
  }
}

/** A timeout is not repeated: it has already used up the wait. */
async function load(url: string, options: OpenRequestOptions): Promise<OpenResponse> {
  try {
    return await attempt(url, options);
  } catch (error) {
    const wait = error instanceof ProviderError ? error.retryAfterMs : undefined;
    if (wait === undefined || wait > MAX_RETRY_WAIT_MS) throw error;
    await new Promise(resolve => setTimeout(resolve, Math.max(wait, RETRY_DELAY_MS)));
    return attempt(url, options);
  }
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new ProviderError('unavailable', '请求已取消'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    if (signal.aborted) onAbort();
  });
}

/** Credential-free GET. Identical concurrent requests share one upstream call. */
export async function getText(url: string, options: OpenRequestOptions): Promise<string> {
  const cached = cache.get(url);
  if (cached && cached.staleAt > Date.now()) return cached.body;

  let request = pending.get(url);
  if (!request) {
    request = load(url, options)
      .then(({ body, cacheable }) => {
        const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
        if (cacheable && ttlMs > 0) cache.set(url, { body, staleAt: Date.now() + ttlMs }, body.length);
        return body;
      })
      .finally(() => pending.delete(url));
    pending.set(url, request);
  }
  return abortable(request, options.signal);
}

export async function getJson(url: string, options: OpenRequestOptions): Promise<any> {
  const body = await getText(url, options);
  try {
    return JSON.parse(body);
  } catch {
    throw new ProviderError('invalid_response', `${options.label} 返回的不是 JSON`);
  }
}

/** RFC 4180 rows keyed by the header line. */
export function parseCsv(text: string): Record<string, string>[] {
  const lines: string[][] = [[]];
  for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    lines[lines.length - 1].push(quoted === undefined ? plain : quoted.replace(/""/g, '"'));
    if (end === '') break;
    if (end !== ',') lines.push([]);
  }
  const [header, ...rows] = lines.filter(line => line.length > 1 || line[0]);
  return rows.map(row => Object.fromEntries((header ?? []).map((name, index) => [name, row[index] ?? ''])));
}

export function clearOpenCache(): void {
  for (const key of cache.keys()) cache.delete(key);
}
