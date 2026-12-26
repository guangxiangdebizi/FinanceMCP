#!/usr/bin/env node
import express, { Request, Response } from "express";
import cors from "cors";
import { randomUUID } from "node:crypto";
import { hostHeaderValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { runWithRequestContext } from "./config.js";
import { getAvailableToolList, dispatchTool } from "./dispatch.js";
import {
  corsAllowedHeaders,
  describeCredentials,
  redactHeaders,
  redactUrl,
  requestContextFrom,
} from "./httpCredentials.js";
import { negotiateInitialize } from "./mcpServer.js";
import { serveModernPost } from "./httpProtocol.js";
import { openStore } from './quotes/store.js';

openStore();

interface Session { id: string; createdAt: Date; lastActivity: Date }
const sessions = new Map<string, Session>();

const app = express();
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.MCP_HTTP_HOST?.trim() || process.env.HOST?.trim() || '127.0.0.1';
const LOCALHOST_ALLOWED_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const configuredAllowedHosts = Array.from(new Set(
  (process.env.MCP_ALLOWED_HOSTS || '')
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(Boolean)
));
const isLoopbackBinding = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(HOST.toLowerCase());

if (configuredAllowedHosts.length > 0 || isLoopbackBinding) {
  app.use(hostHeaderValidation(
    configuredAllowedHosts.length > 0 ? configuredAllowedHosts : LOCALHOST_ALLOWED_HOSTS
  ));
} else {
  console.warn(
    `[SECURITY] HTTP server is binding to ${HOST} without Host validation. ` +
    'Set MCP_ALLOWED_HOSTS to a comma-separated hostname allowlist.'
  );
}

// 日志中间件：记录所有请求
app.use((req: Request, res: Response, next) => {
  const timestamp = new Date().toISOString();
  const method = req.method;
  const url = redactUrl(req.url);
  const ip = req.ip || req.socket.remoteAddress;
  
  console.log(`[${timestamp}] ${method} ${url} - IP: ${ip}`);
  
  console.log(`[DEBUG] Request Headers:`, JSON.stringify(redactHeaders(req.headers), null, 2));
  
  // 记录请求完成时的状态码
  const originalSend = res.send;
  res.send = function(data): any {
    console.log(`[${timestamp}] ${method} ${url} - Status: ${res.statusCode}`);
    return originalSend.call(this, data);
  };
  
  next();
});

app.use(cors({
  origin: '*',
  methods: ['GET','POST','DELETE','OPTIONS'],
  allowedHeaders: corsAllowedHeaders(),
  exposedHeaders: ['Content-Type','Mcp-Session-Id']
}));
app.use(express.json({ limit: '10mb' }));

app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'healthy', transport: 'streamable-http', activeSessions: sessions.size });
});

app.get('/mcp', (req: Request, res: Response) => {
  const accept = req.headers.accept || '';
  const forceSse = req.query.sse === '1' || req.query.sse === 'true';
  console.log(`📡 [MCP-SSE] Client connecting - Accept: ${accept}, Force SSE: ${forceSse}`);
  
  if (forceSse || (typeof accept === 'string' && accept.includes('text/event-stream'))) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    // 仅发送注释型心跳，避免发送非 JSON-RPC 的 data 事件
    res.write(': stream established\n\n');
    console.log(`✅ [MCP-SSE] Stream established`);
    
    const keep = setInterval(() => res.write(': keepalive\n\n'), 30000);
    req.on('close', () => {
      clearInterval(keep);
      console.log(`🔌 [MCP-SSE] Client disconnected`);
    });
    return;
  }
  console.log(`❌ [MCP-SSE] Invalid Accept header`);
  return res.status(400).json({ jsonrpc: '2.0', error: { code: -32600, message: 'Accept must include text/event-stream' }, id: null });
});

// Express 4 does not handle a rejected async handler: without the catch, one bad request ends the process.
app.post('/mcp', (req: Request, res: Response) => {
  handleMcpPost(req, res).catch((error: unknown) => {
    console.error(`❌ [MCP] Unhandled error: ${error instanceof Error ? error.name : 'unknown'}`);
    if (res.headersSent) return res.end();
    return res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
  });
});

async function handleMcpPost(req: Request, res: Response) {
  if (await serveModernPost(req, res)) return;
  const body = req.body;
  if (!body) return res.status(400).json({ jsonrpc: '2.0', error: { code: -32600, message: 'Empty body' }, id: null });

  const isNotification = (body.id === undefined || body.id === null) && typeof body.method === 'string' && body.method.startsWith('notifications/');
  if (isNotification) {
    const sid = req.headers['mcp-session-id'] as string | undefined;
    console.log(`🔔 [MCP-Notification] ${body.method} - Session: ${sid || 'none'}`);
    if (sid && sessions.has(sid)) sessions.get(sid)!.lastActivity = new Date();
    return res.status(204).end();
  }

  const method = body.method as string;
  console.log(`🔧 [MCP-${method}] Request ID: ${body.id}`);
  
  if (method === 'initialize') {
    const newId = randomUUID();
    sessions.set(newId, { id: newId, createdAt: new Date(), lastActivity: new Date() });
    res.setHeader('Mcp-Session-Id', newId);
    console.log(`✅ [MCP-initialize] New session created: ${newId}`);
    return res.json({ jsonrpc: '2.0', result: await negotiateInitialize(body.params), id: body.id });
  }

  if (method === 'tools/list') {
    const availableTools = await runWithRequestContext(requestContextFrom(req), async () => getAvailableToolList());
    console.log(`📋 [MCP-tools/list] Returning ${availableTools.length} tools`);
    return res.json({ jsonrpc: '2.0', result: { tools: availableTools }, id: body.id });
  }

  // 明确表示不支持 resources 和 prompts（返回空列表而不是错误）
  if (method === 'resources/list') {
    console.log(`📋 [MCP-resources/list] Not supported, returning empty list`);
    return res.json({ jsonrpc: '2.0', result: { resources: [] }, id: body.id });
  }

  if (method === 'resources/templates/list') {
    console.log(`📋 [MCP-resources/templates/list] Not supported, returning empty list`);
    return res.json({ jsonrpc: '2.0', result: { resourceTemplates: [] }, id: body.id });
  }

  if (method === 'prompts/list') {
    console.log(`📋 [MCP-prompts/list] Not supported, returning empty list`);
    return res.json({ jsonrpc: '2.0', result: { prompts: [] }, id: body.id });
  }

  if (method === 'tools/call') {
    const { name, arguments: args } = body.params || {};
    const context = requestContextFrom(req);
    const startTime = Date.now();
    console.log(`🚀 [MCP-tools/call] Tool: ${name} | ${describeCredentials(context)}`);
    
    try {
      const result = await runWithRequestContext(context, async () => dispatchTool(name, args || {}));
      const duration = Date.now() - startTime;
      console.log(`✅ [MCP-tools/call] Tool: ${name} completed in ${duration}ms`);
      return res.json({ jsonrpc: '2.0', result, id: body.id });
    } catch (error: any) {
      const duration = Date.now() - startTime;
      const message = error?.message || String(error);
      console.error(`❌ [MCP-tools/call] Tool: ${name} failed after ${duration}ms - Error: ${message}`);
      return res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: body.id });
    }
  }

  console.error(`❌ [MCP] Unknown method: ${method}`);
  return res.status(400).json({ jsonrpc: '2.0', error: { code: -32601, message: `Method not found: ${method}` }, id: body.id });
}

app.delete('/mcp', (req: Request, res: Response) => {
  const sid = req.headers['mcp-session-id'] as string | undefined;
  if (sid) sessions.delete(sid);
  return res.status(204).end();
});

// 兼容性终止路由：部分客户端在结束会话时会调用此端点
app.post('/mcp/terminate', (_req: Request, res: Response) => {
  return res.status(200).json({ ok: true });
});

// 备用别名
app.post('/terminate', (_req: Request, res: Response) => {
  return res.status(200).json({ ok: true });
});

// 兼容 GET 终止
app.get('/mcp/terminate', (_req: Request, res: Response) => {
  return res.status(200).json({ ok: true });
});

app.get('/terminate', (_req: Request, res: Response) => {
  return res.status(200).json({ ok: true });
});

app.listen(PORT, HOST, () => {
  console.log('\n' + '='.repeat(60));
  console.log('🚀 FinanceMCP Streamable HTTP Server Started');
  console.log('='.repeat(60));
  console.log(`📍 Server URL:    http://${HOST}:${PORT}`);
  console.log(`📡 MCP Endpoint:  http://${HOST}:${PORT}/mcp`);
  console.log(`💚 Health Check:  http://${HOST}:${PORT}/health`);
  console.log(`📊 Active Sessions: ${sessions.size}`);
  console.log(`🔧 Available Tools: ${getAvailableToolList().length}`);
  console.log('='.repeat(60));
  console.log('📝 Server is ready to accept connections');
  console.log('='.repeat(60) + '\n');
});
