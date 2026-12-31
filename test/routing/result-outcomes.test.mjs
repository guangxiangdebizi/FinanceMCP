import assert from 'node:assert/strict';
import test from 'node:test';
import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { registerProvider } from '../../build/providers/registry.js';
import { ProviderError } from '../../build/providers/types.js';
import { routeToolCall } from '../../build/utils/dataSourceRouter.js';

test('text and tables use identical routing states, independent of their wording', async t => {
  let next;
  let fallback = 0;
  const source = { credentials: [], tools: ['block_trade'], supports: () => true };
  for (const provider of [
    { id: 'alpha', label: 'A', defaultPriority: 1, execute: () => next() },
    { id: 'beta', label: 'B', defaultPriority: 2, execute: async () => {
      fallback++;
      return { kind: 'text', text: 'answer' };
    } },
  ]) t.after(registerProvider({ ...source, ...provider }));
  const call = () => runWithRequestContext({ sourcePriority: ['alpha', 'beta'] }, () => routeToolCall('block_trade', {}));
  for (const kind of ['text', 'tables']) {
    const data = status => kind === 'text' ? { kind, status, text: '查询失败？' } : {
      kind, status, tables: [{ columns: [{ key: 'value', label: 'value' }], rows: status === 'data' ? [{ value: 0 }] : [] }],
    };
    for (const status of ['data', 'no_records', 'uncovered', 'failed']) {
      fallback = 0;
      next = () => {
        if (status === 'failed') throw new ProviderError('quota', 'private upstream message');
        return data(status);
      };
      const response = await call();
      const retry = ['uncovered', 'failed'].includes(status);
      assert.equal(fallback, Number(retry));
      assert.equal(response.structuredContent.source, retry ? 'beta' : 'alpha');
      assert.equal(response.structuredContent.route[0].status, status);
      assert.equal(response.structuredContent.status, retry ? 'data' : status);
      assert.doesNotMatch(JSON.stringify(response), /private upstream/);
    }
  }
  next = () => { throw new ProviderError('invalid_input', 'bad date'); };
  fallback = 0;
  await assert.rejects(call(), /bad date/);
  assert.equal(fallback, 0);
});

test('a complete empty event search is distinct from incomplete pagination or ambiguous coverage', async t => {
  let incomplete = false;
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 0, data: { fields: ['ts_code'], items: [], has_more: incomplete },
  }));
  const date = '20250102';
  const call = (name, args) => runWithRequestContext({ tushareToken: 'offline' }, () => dispatchTool(name, args));
  for (const [tool, args] of [
    ['block_trade', { start_date: date, end_date: date }],
    ['dragon_tiger_inst', { trade_date: date }],
  ]) {
    incomplete = false;
    const complete = await call(tool, args);
    assert.ok(!complete.isError);
    assert.equal(complete.structuredContent.source, 'tushare');
    assert.equal(complete.structuredContent.status, 'no_records');
    assert.match(complete.content[0].text, /20250102/);
    incomplete = true;
    const partial = await call(tool, args);
    assert.equal(partial.structuredContent.status, 'uncovered');
    assert.match(partial.content[0].text, /无法确认/);
  }
  incomplete = false;
  assert.equal((await call('futures_data', { trade_date: date })).structuredContent.status, 'uncovered');
});
