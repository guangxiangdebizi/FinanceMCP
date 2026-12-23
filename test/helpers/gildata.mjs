import http from 'node:http';
import { readFileSync } from 'node:fs';

const load = name => JSON.parse(readFileSync(new URL(`../fixtures/gildata/${name}.json`, import.meta.url), 'utf8'));

export const schemas = load('schemas');
export const responses = load('responses').results;
export const distractors = load('distractors');
export const searchCases = load('search-cases');

/** Sampled interfaces plus invented ones, in the shape of tools/list. */
export const catalogTools = [
  ...schemas,
  ...distractors.map(({ name, title, summary }) => ({
    name,
    description: `${title}\n\n${summary}`,
    inputSchema: { type: 'object', properties: { keyWord: { type: 'string' } } },
    annotations: { title, readOnlyHint: true },
  })),
];

export const context = (token = 'test-token', signal) => ({
  credential: field => (field === 'gildataToken' ? token : undefined),
  signal,
});

export const toolResult = (...results) => ({
  result: { content: [{ type: 'text', text: JSON.stringify({ code: 0, results }) }], isError: false },
});

export const empty = () => toolResult(responses.empty);

/**
 * Local stand-in for the upstream service. `answer(body, call)` returns
 * { status?, headers?, raw?, result?, error? }.
 */
export async function startUpstream(t, answer) {
  const calls = [];
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const call = { body, headers: request.headers, tool: body.params?.name, args: body.params?.arguments };
    calls.push(call);
    const { status = 200, headers = {}, raw, ...message } = (await answer(body, call, calls.length)) ?? {};
    response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    response.end(raw ?? JSON.stringify({ jsonrpc: '2.0', id: body.id, ...message }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { calls, endpoint: `http://127.0.0.1:${server.address().port}/mcp?format=json` };
}
