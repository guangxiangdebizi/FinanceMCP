import { InMemoryTransport, Server } from '@modelcontextprotocol/server';
import { dispatchTool, getAvailableToolList } from './dispatch.js';
import { SERVER_VERSION } from './version.js';

function discoveryHints() {
  const value = Number(process.env.FINANCE_LIST_TTL_MS);
  const hint = {
    cacheScope: 'private' as const,
    ttlMs: Number.isSafeInteger(value) && value > 0 ? value : 60_000,
  };
  return { 'server/discover': hint, 'tools/list': hint };
}

/** The MCP server behind both transports. */
export function createMcpServer(): Server {
  const server = new Server(
    { name: 'FinanceMCP', version: SERVER_VERSION },
    { capabilities: { tools: {} }, cacheHints: discoveryHints() },
  );

  server.setRequestHandler('tools/list', async () => ({ tools: getAvailableToolList() as any }));
  server.setRequestHandler('tools/call', async request => await dispatchTool(
    request.params.name,
    (request.params.arguments as Record<string, unknown>) || {},
  ) as any);

  return server;
}

/**
 * Answers an HTTP `initialize` with the same server stdio uses, so both
 * transports share one version negotiation. Only the requested version matters
 * here; a missing one is accepted, as before, and gets the newest version.
 */
export async function negotiateInitialize(params: unknown): Promise<Record<string, unknown>> {
  const requested = (params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
  const server = createMcpServer();
  const [client, serverSide] = InMemoryTransport.createLinkedPair();
  try {
    const answer = new Promise<Record<string, unknown>>((resolve, reject) => {
      client.onmessage = message => {
        if ('result' in message) resolve(message.result as Record<string, unknown>);
        else reject(new Error('MCP initialize failed'));
      };
    });
    await server.connect(serverSide);
    await client.start();
    await client.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: typeof requested === 'string' ? requested : '',
        capabilities: {},
        clientInfo: { name: 'http-client', version: '0' },
      },
    });
    return await answer;
  } finally {
    await server.close();
  }
}
