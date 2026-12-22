import assert from 'node:assert/strict';
import test from 'node:test';

import { renderResult } from '../build/render/index.js';

const textOf = result => renderResult(result).content.map(item => item.text).join('\n');

test('text results pass through unchanged', () => {
  assert.deepEqual(renderResult({ kind: 'text', text: '# 标题\n|x|' }), {
    content: [{ type: 'text', text: '# 标题\n|x|' }],
  });
});

test('tables show units, escape cell content and disclose omitted rows', () => {
  assert.equal(textOf({
    kind: 'tables',
    tables: [{
      title: '行情',
      columns: [{ key: 'name', label: '名称' }, { key: 'vol', label: '成交量', unit: 'share' }],
      rows: [{ name: 'a|b\nc', vol: 0 }, { name: null, vol: undefined }],
      total: 10,
    }, {
      columns: [{ key: 'ok', label: '有效' }],
      rows: [{ ok: false }],
      total: 1,
    }],
    notes: ['单位已归一'],
  }), [
    '## 行情', '', '| 名称 | 成交量(share) |', '| --- | --- |', '| a\\|b c | 0 |', '| N/A | N/A |', '',
    '共 10 行，仅显示 2 行。', '', '| 有效 |', '| --- |', '| false |', '', '- 单位已归一',
  ].join('\n'));
});
