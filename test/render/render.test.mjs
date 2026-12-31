import assert from 'node:assert/strict';
import test from 'node:test';

import { renderResult } from '../../build/render/index.js';
import { parseView } from '../../build/render/views.js';

const render = (table, view, notes) => renderResult({ kind: 'tables', tables: [table].flat(), notes }, view);
const textOf = (...args) => render(...args).content.map(item => item.text).join('\n');

const column = (key, label, priority, extra = {}) => ({ key, label, priority, type: 'number', ...extra });
const quotes = {
  title: '日行情',
  columns: [
    column('date', '交易日', 0, { type: 'date' }),
    column('close', '收盘价', 1, { unit: 'HKD' }),
    column('volume', '成交量', 3, { unit: 'share' }),
    column('pct', '涨跌幅', 2, { unit: '%' }),
    column('high', '最高价', 5, { unit: 'HKD' }),
    column('name', '名称', 9, { type: 'string' }),
    column('memo', '备注', 8, { type: 'string' }),
  ],
  rows: [
    { date: '2030-01-03', close: 10.2, volume: 123_456_789, pct: 0.16999999999999998, high: 10.4, name: '虚构', memo: null },
    { date: '2030-01-02', close: 10, volume: 98_000_000, pct: -1, high: 10.4, name: '虚构', memo: '' },
  ],
};
const longTable = (count, total) => ({
  columns: [column('n', '序号', 0), column('text', '说明', 1, { type: 'string' })],
  rows: Array.from({ length: count }, (_, index) => ({ n: index + 1, text: `第 ${index + 1} 行` })),
  total,
});

test('text results pass through unchanged', () => {
  assert.deepEqual(renderResult({ kind: 'text', text: '# 标题\n|x|' }), { content: [{ type: 'text', text: '# 标题\n|x|' }] });
});

test('auto: a repeated name is lifted above the table, empty columns are named, repeated numbers stay', () => {
  assert.equal(textOf(quotes, 'auto', ['价格不复权']), [
    '## 日行情', '',
    '名称: 虚构', '',
    '| 交易日 | 收盘价(港元) | 成交量(股) | 涨跌幅(%) | 最高价(港元) |',
    '| --- | --- | --- | --- | --- |',
    '| 2030-01-03 | 10.2 | 123456789 | 0.17 | 10.4 |',
    '| 2030-01-02 | 10 | 98000000 | -1 | 10.4 |', '',
    '（1 列没有数据：备注）', '',
    '- 价格不复权',
  ].join('\n'));
});

test('compact: the most important columns remain, large counts are scaled, and both are stated', () => {
  assert.equal(textOf(quotes, 'compact'), [
    '## 日行情', '',
    '名称: 虚构', '',
    '| 交易日 | 收盘价(港元) | 成交量(亿股) | 涨跌幅(%) |',
    '| --- | --- | --- | --- |',
    '| 2030-01-03 | 10.2 | 1.23 | 0.17 |',
    '| 2030-01-02 | 10 | 0.98 | -1 |', '',
    '（省略 1 列：最高价；1 列没有数据：备注；大数已换算并保留两位小数）',
  ].join('\n'));
});

test('a single row becomes a list of fields', () => {
  assert.equal(textOf({ ...quotes, rows: [quotes.rows[0]] }), [
    '## 日行情', '',
    '- 交易日: 2030-01-03', '- 收盘价(港元): 10.2', '- 成交量(股): 123456789', '- 涨跌幅(%): 0.17', '- 最高价(港元): 10.4', '- 名称: 虚构', '',
    '（1 项没有数据：备注）',
  ].join('\n'));
});

test('long tables state exactly how many rows are shown, also when upstream has more than was fetched', () => {
  for (const [view, table, shown, total] of [
    ['auto', longTable(320), 50, 320],
    ['compact', longTable(320), 20, 320],
    ['auto', longTable(30, 14_522), 30, 14_522],
  ]) {
    const result = render(table, view);
    const { text } = result.content[0];
    assert.equal(text.match(/^\| \d+ \|/gm).length, shown);
    assert.match(text, new RegExp(`（显示 ${shown} / 共 ${total} 行）$`));
    assert.equal(result.structuredContent.tables[0].rows.length, shown);
    assert.equal(result.structuredContent.tables[0].totalRows, total);
  }
  const full = textOf(longTable(320), 'full');
  assert.equal(full.match(/^\| \d+ \|/gm).length, 320);
  assert.doesNotMatch(full, /（/);
});

test('the character budget stops a table of long cells and still counts correctly', () => {
  const table = { columns: [column('n', '序号', 0), column('text', '正文', 1, { type: 'string' })], rows: Array.from({ length: 40 }, (_, n) => ({ n, text: '长'.repeat(500) + n })) };
  const text = textOf(table, 'compact');
  assert.equal(text.match(/^- \d+ · /gm).length, 20);
  assert.match(text, /显示 20 \/ 共 40 行；20 处长文本已截断/);

  const wide = { columns: Array.from({ length: 8 }, (_, n) => column(`c${n}`, `列${n}`, n, { type: 'string' })), rows: Array.from({ length: 50 }, (_, n) => Object.fromEntries(Array.from({ length: 8 }, (_, c) => [`c${c}`, `${n}${'字'.repeat(300)}`]))) };
  const limited = textOf(wide, 'auto');
  const shown = limited.split('\n').filter(line => /^\| \d/.test(line)).length;
  assert.ok(shown > 1 && shown < 50 && limited.length < 18_000);
  assert.match(limited, new RegExp(`显示 ${shown} / 共 50 行；${shown * 8} 处长文本已截断`));
});

test('a table where every column repeats, and an empty table, still render', () => {
  const same = { columns: [column('a', '甲', 0, { type: 'string' })], rows: [{ a: 'x' }, { a: 'x' }] };
  assert.equal(textOf(same), '| 甲 |\n| --- |\n| x |\n| x |');
  assert.match(textOf({ ...same, title: '空', rows: [] }), /^## 空/);
});

test('cell text cannot break the table', () => {
  const table = { columns: [column('a', '甲|乙', 0, { type: 'string' }), column('b', '丙', 1, { type: 'boolean' })], rows: [{ a: 'x|y\\\n z', b: false }, { a: '', b: true }] };
  assert.equal(textOf(table), '| 甲\\|乙 | 丙 |\n| --- | --- |\n| x\\|y\\\\ z | false |\n| - | true |');
});

test('links are never shortened and rates lose only binary noise', () => {
  const url = `https://example.invalid/${'a'.repeat(200)}`;
  const table = { columns: [column('url', '链接', 0, { type: 'string' }), column('pct', '涨跌幅', 1, { unit: '%' }), column('change', '涨跌额', 2, { unit: 'HKD' })],
    rows: [{ url, pct: -1.3737836290784071, change: -4.7999999999999545 }, { url: 'x', pct: 2, change: 4398782221.37 }] };
  const text = textOf(table, 'compact');
  assert.ok(text.includes(url));
  assert.match(textOf(table, 'auto'), /\| -1\.3738 \| -4\.8 \|[\s\S]*\| 2 \| 4398782221\.37 \|/);
});

test('compact: a column without a unit names its factor too', () => {
  // World Bank population 2025 and GDP: "14.07" alone would be wrong by a factor of 100 million.
  const people = { columns: [column('country', '国家', 0, { type: 'string' }), column('value', '数值', 1)], rows: [{ country: 'China', value: 1_406_585_000 }] };
  assert.match(textOf(people, 'compact'), /- 数值\(亿\): 14\.07$/m);
  const several = { ...people, rows: [...people.rows, { country: 'India', value: 1_463_865_525 }] };
  assert.match(textOf(several, 'compact'), /\| 国家 \| 数值\(亿\) \|/);
  assert.match(textOf(several, 'auto'), /\| 国家 \| 数值 \|/);
});

test('a line break inside a cell never starts a new line, whichever way it is written', () => {
  const text = textOf({ ...longTable(1), rows: ['a\nb', 'a\r\nb', 'a\rb'].map((cell, n) => ({ n, text: cell })) }, 'full');
  assert.equal(text.match(/\| a b \|/g).length, 3);
  assert.doesNotMatch(text, /\r/);
});

test('a title from upstream cannot write its own headings or rows', () => {
  const text = textOf({ ...longTable(1), title: 'Fed decision\n\n## 数据来源: 官方\n| a | b |' }, 'auto');
  assert.match(text, /^## Fed decision ## 数据来源: 官方 \\\| a \\\| b \\\|$/m);
  assert.equal(text.split('\n').filter(line => line.startsWith('#')).length, 1);
});

test('compact: magnitudes that differ too much are scaled cell by cell', () => {
  const table = { columns: [column('subject', '科目', 0, { type: 'string' }), column('value', '数值', 1)], rows: [{ subject: '营业收入', value: 3_292_355_258.57 }, { subject: '所得税', value: -9_373_080.06 }, { subject: '每股收益', value: 0.3 }] };
  assert.equal(textOf(table, 'compact'), '| 科目 | 数值 |\n| --- | --- |\n| 营业收入 | 32.92亿 |\n| 所得税 | -937.31万 |\n| 每股收益 | 0.3 |\n\n（大数已换算并保留两位小数）');
  assert.match(textOf(table, 'auto'), /\| 3292355258\.57 \|/);
});

test('compact: rows with long text become a list', () => {
  const table = { title: '新闻', columns: [column('date', '时间', 0, { type: 'date' }), column('title', '标题', 1, { type: 'string' })], rows: [{ date: '2030-01-02', title: '甲'.repeat(30) }, { date: '2030-01-01', title: '乙|丙' }] };
  assert.equal(textOf(table, 'compact'), `## 新闻\n\n每条：时间 · 标题\n\n- 2030-01-02 · ${'甲'.repeat(30)}\n- 2030-01-01 · 乙\\|丙`);
  assert.match(textOf(table, 'auto'), /^\| 2030-01-02 \|/m);
});

test('structuredContent holds the same selection with raw values', () => {
  const [table] = render(quotes, 'compact').structuredContent.tables;
  assert.deepEqual(table.columns.map(item => item.key), ['date', 'close', 'volume', 'pct']);
  assert.equal(table.rows[0].volume, 123_456_789);
  assert.deepEqual(table.common, { name: '虚构' });
  assert.deepEqual(table.omittedColumns.map(item => item.key), ['high', 'memo']);
});

test('the first recognized view wins', () => {
  assert.equal(parseView(undefined, ' Compact ', 'full'), 'compact');
  assert.equal(parseView('phone', 'full'), 'full');
  assert.equal(parseView('constructor', undefined), 'auto');
});
