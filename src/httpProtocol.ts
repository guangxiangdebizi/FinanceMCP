import { createMcpHandler, isLegacyRequest, localhostAllowedOrigins, originValidationResponse } from '@modelcontextprotocol/server';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { runWithRequestContext } from './config.js';
import { requestContextFrom } from './httpCredentials.js';
import { createMcpServer } from './mcpServer.js';

const modern = createMcpHandler(createMcpServer, { legacy: 'reject' });
const origins = (process.env.MCP_ALLOWED_ORIGIN_HOSTS ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

/** Let the SDK classify the entire envelope, including incomplete or conflicting modern metadata. */
export async function serveModernPost(req: ExpressRequest, res: ExpressResponse): Promise<boolean> {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
  const controller = new AbortController();
  // Express already consumed the body. Both SDK calls take the same parsed value.
  const request = new Request('http://localhost/mcp', { method: 'POST', headers, signal: controller.signal });
  if (await isLegacyRequest(request, req.body)) return false;

  res.once('close', () => { if (!res.writableFinished) controller.abort(); });
  const response = originValidationResponse(request, origins.length ? origins : localhostAllowedOrigins())
    ?? await runWithRequestContext(requestContextFrom(req), () => modern.fetch(request, { parsedBody: req.body }));
  res.status(response.status);
  response.headers.forEach((value, name) => res.setHeader(name, value));
  if (response.body) await pipeline(Readable.fromWeb(response.body as ReadableStream<Uint8Array>), res);
  else res.end();
  return true;
}
