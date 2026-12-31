import assert from 'node:assert/strict';
import test from 'node:test';
import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool, getAvailableToolList } from '../../build/dispatch.js';

const call = (tool, args, context = {}) => runWithRequestContext(context, () => dispatchTool(tool, args));
const text = response => response.content[0].text;
const describe = (name, context) => call('data_api_describe', { name }, context);

test('one describe can cover different catalogs, deduplicates and keeps partial results', async () => {
  const before = getAvailableToolList();
  const names = ['factors.list', 'secedgar.filings', 'factors.list'];
  const response = await describe(names);
  const batch = JSON.parse(text(response).split('\n\n').at(-1));
  assert.deepEqual(batch.map(item => item.name), names.slice(0, 2));
  for (const item of batch) {
    assert.equal(item.source, item.name.split('.')[0]);
    assert.ok(text(await describe(item.name)).includes(JSON.stringify(item.inputSchema)));
  }
  const partial = await describe(names, { disabled: 'secedgar' });
  assert.ok(!partial.isError);
  const items = JSON.parse(text(partial).split('\n\n').at(-1));
  assert.ok(items[0].inputSchema && items[1].error && !items[1].inputSchema);
  assert.deepEqual(getAvailableToolList(), before);
  for (const invalid of [[], [' '], ['factors.list', null], ['factors.list', ''], ['does.not.exist']]) {
    assert.equal((await describe(invalid)).isError, true);
  }
});

test('argument errors include the same endpoint schema without executing a query', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; throw Error('unexpected network'); });
  const name = 'secedgar.filings';
  const schema = text(await describe(name)).split('\n').at(-1);
  const rejected = await call('data_api_call', { name, arguments: { invalid: true } });
  assert.equal(rejected.isError, true);
  assert.ok(text(rejected).endsWith(schema));
  assert.equal(requests, 0);
  assert.doesNotMatch(text(await call('data_api_call', { name, arguments: {} }, { disabled: 'secedgar' })), /JSON Schema/);
});
