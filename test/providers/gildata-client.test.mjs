import assert from 'node:assert/strict';
import test from 'node:test';

import { GildataClient } from '../../build/providers/gildata/client.js';
import { ProviderError } from '../../build/providers/types.js';
import { context, responses, startUpstream, toolResult } from '../helpers/gildata.mjs';

const TOKEN = 'secret-token-0123456789';

async function failure(promise) {
  const error = await promise.then(() => assert.fail('expected a ProviderError'), reason => reason);
  assert(error instanceof ProviderError, String(error));
  assert(!`${error.message}${error.stack}${JSON.stringify(error)}`.includes(TOKEN), 'token leaked into the error');
  return error;
}

async function failWith(t, answer, options = {}) {
  const upstream = await startUpstream(t, answer);
  const client = new GildataClient({ endpoint: upstream.endpoint, retryBaseMs: 1, ...options });
  return { error: await failure(client.callTool('StockDailyQuote', { stockObject: ['699999.SH'] }, context(TOKEN))), calls: upstream.calls };
}

test('sends a bearer JSON-RPC call and unwraps the result list', async t => {
  const { endpoint, calls } = await startUpstream(t, () => toolResult(responses.StockDailyQuote));
  const results = await new GildataClient({ endpoint }).callTool('StockDailyQuote', { stockObject: ['699999.SH'] }, context(TOKEN));
  assert.equal(results[0].rows[0].closeprice, 10.2);
  assert.equal(calls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.match(calls[0].headers.accept, /application\/json/);
  assert.deepEqual(calls[0].body.params, { name: 'StockDailyQuote', arguments: { stockObject: ['699999.SH'] } });
});

test('accepts the SSE form of a Streamable HTTP response', async t => {
  const { endpoint } = await startUpstream(t, body => ({
    headers: { 'Content-Type': 'text/event-stream' },
    raw: `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress' })}\n\n`
      + `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, ...toolResult(responses.StockDailyQuote) })}\n\n`,
  }));
  const results = await new GildataClient({ endpoint }).callTool('StockDailyQuote', {}, context(TOKEN));
  assert.equal(results[0].returned, 1);
});

test('maps upstream failures onto ProviderError kinds without quoting upstream text', async t => {
  const echo = `Bearer ${TOKEN}`;
  const cases = [
    ['auth', { error: { code: -32601, message: 'Unauthorized', data: echo } }],
    ['quota', { error: { code: -32603, message: 'Daily call limit exceeded', data: echo } }],
    ['quota', { status: 429, raw: 'Daily call limit exceeded' }],
    ['quota', { result: { isError: true, content: [{ type: 'text', text: 'Daily call limit exceeded' }] } }],
    ['unsupported', { error: { code: -32602, message: 'Unknown tool: invalid_tool_name', data: 'Tool not found: NoSuchTool' } }],
    // Local checks passed before, so this is a limit of the interface: the router may ask another source.
    ['unsupported', { error: { code: -32602, message: 'Invalid params', data: echo } }],
    ['unavailable', { error: { code: -32603, message: `Internal error ${echo}` } }],
    ['auth', { status: 401, raw: echo }],
    ['auth', { status: 403, raw: echo }],
    ['unavailable', { status: 503, raw: echo }],
    ['timeout', { status: 504, raw: '' }],
    ['unavailable', { result: { isError: true, content: [{ type: 'text', text: echo }] } }],
    ['invalid_response', { raw: '<html></html>' }],
    ['invalid_response', { result: { content: [{ type: 'text', text: `plain ${echo}` }] } }],
    ['invalid_response', { result: { content: [{ type: 'text', text: '{"code":0}' }] } }],
    ['unavailable', { result: { content: [{ type: 'text', text: '{"code":500,"results":[]}' }] } }],
  ];
  for (const [kind, answer] of cases) {
    const { error, calls } = await failWith(t, () => answer);
    assert.equal(error.kind, kind, JSON.stringify(answer));
    assert.equal(calls.length, 1, `${kind} must not be retried`);
  }
});

test('backs off exponentially on 429, then succeeds or reports rate_limit', async t => {
  const recovering = await startUpstream(t, (_body, _call, count) => (count < 3 ? { status: 429, raw: '' } : toolResult(responses.StockDailyQuote)));
  const started = Date.now();
  await new GildataClient({ endpoint: recovering.endpoint, retryBaseMs: 40 }).callTool('StockDailyQuote', {}, context(TOKEN));
  assert.equal(recovering.calls.length, 3);
  assert(Date.now() - started >= 115, 'expected waits of about 40 ms and 80 ms');

  const limited = await failWith(t, () => ({ status: 429, raw: '' }));
  assert.equal(limited.error.kind, 'rate_limit');
  assert.equal(limited.calls.length, 3);

  const long = await failWith(t, () => ({ status: 429, headers: { 'Retry-After': '60' }, raw: '' }));
  assert.equal(long.error.retryAfterMs, 60_000);
  assert.equal(long.calls.length, 1, 'a long Retry-After is handed to the caller');
});

test('enforces the timeout, the size limit and caller cancellation', async t => {
  const slow = await failWith(t, () => new Promise(() => {}), { timeoutMs: 50 });
  assert.equal(slow.error.kind, 'timeout');

  const large = await failWith(t, () => ({ raw: 'x'.repeat(5000) }), { maxResponseBytes: 1000 });
  assert.equal(large.error.kind, 'invalid_response');

  const { endpoint } = await startUpstream(t, () => new Promise(() => {}));
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 30);
  const cancelled = await failure(new GildataClient({ endpoint }).callTool('StockDailyQuote', {}, context(TOKEN, controller.signal)));
  assert.equal(cancelled.kind, 'unavailable');
});

test('rejects a missing or malformed token before any request, and never follows a redirect', async t => {
  const { endpoint, calls } = await startUpstream(t, () => ({ status: 307, headers: { Location: 'https://example.invalid/' }, raw: '' }));
  const client = new GildataClient({ endpoint });
  assert.equal((await failure(client.callTool('A', {}, context('  ')))).kind, 'not_configured');
  assert.equal((await failure(client.callTool('A', {}, context('令牌')))).kind, 'auth');
  assert.equal(calls.length, 0);
  assert.equal((await failure(client.callTool('A', {}, context(TOKEN)))).kind, 'unavailable');
  assert.equal(calls.length, 1);
});
