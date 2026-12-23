import { createHmac, randomBytes } from 'node:crypto';
import { ProviderContext, ProviderError, ProviderErrorKind } from '../types.js';

export const GILDATA_CREDENTIAL = {
  field: 'gildataToken',
  env: 'GILDATA_TOKEN',
  header: 'x-gildata-token',
} as const;

export interface GildataClientOptions {
  readonly endpoint?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
  /** Extra attempts after an HTTP 429. */
  readonly maxRetries?: number;
  readonly retryBaseMs?: number;
  /** A longer wait than this is reported to the caller instead of being slept through. */
  readonly maxRetryWaitMs?: number;
}

export interface UpstreamResult {
  readonly api_name?: string;
  /** Rows matched upstream, which can exceed `returned`. */
  readonly requested?: number;
  readonly returned?: number;
  readonly columns?: Readonly<Record<string, string>>;
  readonly rows?: readonly Readonly<Record<string, unknown>>[];
  readonly candidates?: readonly Readonly<Record<string, unknown>>[];
  readonly [key: string]: unknown;
}

export interface UpstreamTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: Readonly<Record<string, unknown>>;
  readonly annotations?: { readonly title?: string; readonly readOnlyHint?: boolean };
}

const DEFAULTS = {
  endpoint: 'https://api.gildata.com/mcp-servers/aidata-assistant-srv-rawapi?format=json',
  timeoutMs: 30_000,
  maxResponseBytes: 8 * 1024 * 1024,
  maxRetries: 2,
  retryBaseMs: 500,
  maxRetryWaitMs: 8_000,
};
const MAX_LIST_PAGES = 20;

/** First match wins. Upstream reuses JSON-RPC codes, so the text is checked before the code. */
const FAILURE_RULES: readonly { pattern?: RegExp; code?: number; kind: ProviderErrorKind; message: string }[] = [
  { pattern: /daily call limit exceeded/i, kind: 'quota', message: '聚源当日调用配额已用尽' },
  { pattern: /unauthori[sz]ed/i, kind: 'auth', message: '聚源凭证无效或无权访问' },
  { pattern: /too many requests|rate limit/i, kind: 'rate_limit', message: '聚源请求达到频率限制' },
  { pattern: /unknown tool|tool not found/i, kind: 'unsupported', message: '聚源接口不存在，或当前凭证无权使用' },
  { code: -32602, kind: 'invalid_input', message: '聚源拒绝了请求参数' },
  { code: -32601, kind: 'unsupported', message: '聚源不支持该方法' },
];

const STATUS_RULES: readonly { from: number; to: number; kind: ProviderErrorKind; message: string }[] = [
  { from: 401, to: 401, kind: 'auth', message: '聚源凭证无效或无权访问' },
  { from: 402, to: 402, kind: 'quota', message: '聚源调用配额不足' },
  { from: 403, to: 403, kind: 'auth', message: '聚源凭证无效或无权访问' },
  { from: 408, to: 408, kind: 'timeout', message: '聚源请求超时' },
  { from: 429, to: 429, kind: 'rate_limit', message: '聚源请求达到频率限制' },
  { from: 504, to: 504, kind: 'timeout', message: '聚源请求超时' },
  { from: 500, to: 599, kind: 'unavailable', message: '聚源服务暂时不可用' },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Upstream text can echo a credential, so it selects a message but is never quoted. */
function classifyFailure(text: string, code?: number): ProviderError | undefined {
  const rule = FAILURE_RULES.find(item => (item.pattern ? item.pattern.test(text) : item.code === code));
  return rule && new ProviderError(rule.kind, rule.message);
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Streamable HTTP servers may answer a single request with either JSON or one SSE stream. */
function parseEnvelope(raw: string, contentType: string, id: number): Record<string, unknown> | undefined {
  if (!contentType.includes('text/event-stream')) {
    const parsed = parseJson(raw);
    return isRecord(parsed) ? parsed : undefined;
  }
  return raw.split(/\r?\n\r?\n/)
    .map(event => event.split(/\r?\n/)
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart())
      .join('\n'))
    .map(parseJson)
    .find((message): message is Record<string, unknown> => isRecord(message) && message.id === id);
}

function retryAfter(response: Response): number | undefined {
  const value = response.headers.get('retry-after')?.trim();
  if (!value) return undefined;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

async function readLimited(response: Response, limit: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!response.body) return '';
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > limit) throw new ProviderError('invalid_response', '聚源响应超过大小上限');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function cancelled(): ProviderError {
  return new ProviderError('unavailable', '聚源请求已取消');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled());
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelled());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const fingerprintKey = randomBytes(32);

/** Cache-key prefix that isolates callers without holding or revealing their token. */
export function credentialFingerprint(ctx: ProviderContext): string {
  return createHmac('sha256', fingerprintKey).update(requireToken(ctx)).digest('hex');
}

function requireToken(ctx: ProviderContext): string {
  const token = ctx.credential(GILDATA_CREDENTIAL.field)?.trim();
  if (!token) {
    throw new ProviderError('not_configured', '聚源未配置，请通过 X-Gildata-Token 请求头或 GILDATA_TOKEN 环境变量提供凭证');
  }
  if (!/^[\x21-\x7e]+$/.test(token)) throw new ProviderError('auth', '聚源凭证格式无效');
  return token;
}

export class GildataClient {
  private readonly options: typeof DEFAULTS & { readonly fetch: typeof fetch };
  private nextId = 1;

  constructor(options: GildataClientOptions = {}) {
    const given = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
    this.options = { ...DEFAULTS, fetch: (input, init) => fetch(input, init), ...given };
  }

  /** Returns the raw result list. An empty table is not an error at this level. */
  async callTool(name: string, args: Readonly<Record<string, unknown>>, ctx: ProviderContext): Promise<readonly UpstreamResult[]> {
    const result = await this.request('tools/call', { name, arguments: args }, ctx);
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content.map(item => (isRecord(item) && typeof item.text === 'string' ? item.text : '')).join('');
    if (result.isError === true) {
      throw classifyFailure(text) ?? new ProviderError('unavailable', `聚源接口 ${name} 返回错误`);
    }

    const payload = parseJson(text);
    if (!isRecord(payload)) {
      throw classifyFailure(text.slice(0, 500)) ?? new ProviderError('invalid_response', '聚源返回内容不是有效 JSON');
    }
    if (payload.code !== 0) {
      throw classifyFailure(text.slice(0, 500))
        ?? new ProviderError('unavailable', `聚源接口 ${name} 返回业务错误码 ${Number(payload.code)}`);
    }
    if (!Array.isArray(payload.results) || !payload.results.every(isRecord)) {
      throw new ProviderError('invalid_response', '聚源响应缺少 results');
    }
    return payload.results as UpstreamResult[];
  }

  async listTools(ctx: ProviderContext): Promise<readonly UpstreamTool[]> {
    const tools: UpstreamTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const result = await this.request('tools/list', cursor ? { cursor } : {}, ctx);
      if (!Array.isArray(result.tools)) throw new ProviderError('invalid_response', '聚源目录响应缺少 tools');
      tools.push(...result.tools.filter((tool): tool is UpstreamTool => isRecord(tool) && typeof tool.name === 'string'));
      cursor = typeof result.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) return tools;
    }
    throw new ProviderError('invalid_response', '聚源目录分页超过上限');
  }

  private async request(method: string, params: Record<string, unknown>, ctx: ProviderContext): Promise<Record<string, unknown>> {
    const token = requireToken(ctx);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.attempt(method, params, token, ctx.signal);
      } catch (error) {
        if (!(error instanceof ProviderError) || error.kind !== 'rate_limit') throw error;
        const wait = Math.max(error.retryAfterMs ?? 0, this.options.retryBaseMs * 2 ** attempt);
        if (attempt >= this.options.maxRetries || wait > this.options.maxRetryWaitMs) throw error;
        await sleep(wait, ctx.signal);
      }
    }
  }

  private async attempt(
    method: string,
    params: Record<string, unknown>,
    token: string,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (signal?.aborted) throw cancelled();
    const id = this.nextId++;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const response = await this.options.fetch(this.options.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        redirect: 'error',
        signal: controller.signal,
      });
      const raw = await readLimited(response, this.options.maxResponseBytes);
      const envelope = parseEnvelope(raw, response.headers.get('content-type') ?? '', id);
      return this.unwrap(response, raw, envelope);
    } catch (error) {
      controller.abort();
      if (error instanceof ProviderError) throw error;
      if (signal?.aborted) throw cancelled();
      if (error instanceof Error && error.name === 'AbortError') throw new ProviderError('timeout', '聚源请求超时');
      throw new ProviderError('unavailable', '无法连接聚源服务');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private unwrap(response: Response, raw: string, envelope?: Record<string, unknown>): Record<string, unknown> {
    const rpcError = isRecord(envelope?.error) ? envelope.error : undefined;
    if (rpcError || !response.ok) {
      const code = typeof rpcError?.code === 'number' ? rpcError.code : undefined;
      const text = rpcError ? `${String(rpcError.message ?? '')} ${JSON.stringify(rpcError.data ?? '')}` : raw.slice(0, 500);
      const status = STATUS_RULES.find(rule => response.status >= rule.from && response.status <= rule.to);
      const failure = classifyFailure(text, code)
        ?? (status && new ProviderError(status.kind, status.message))
        ?? new ProviderError('unavailable', `聚源返回错误（HTTP ${response.status}${code === undefined ? '' : `，JSON-RPC ${code}`}）`);
      if (failure.kind !== 'rate_limit') throw failure;
      throw new ProviderError('rate_limit', failure.message, retryAfter(response));
    }
    if (!isRecord(envelope?.result)) throw new ProviderError('invalid_response', '聚源响应格式无效');
    return envelope.result;
  }
}
