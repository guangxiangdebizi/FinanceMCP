import assert from 'node:assert/strict';
import test from 'node:test';

import { formatTushareAmountWan } from '../../build/providers/tushare/units.js';
import { renderTables } from '../../build/render/tables.js';
import { convertUnit, dropNoise, parseNumber, tokenAmountFromAtoms } from '../../build/utils/units.js';

test('atomic token amounts are exact for the ERC-20 integer range', () => {
  const max = (2n ** 256n - 1n).toString();
  assert.equal(tokenAmountFromAtoms(max, 0), max);
  assert.equal(tokenAmountFromAtoms('00001', 6), '0.000001');
  assert.equal(tokenAmountFromAtoms('1000000000000000001', 18), '1.000000000000000001');
  for (const value of [null, '', 0, '-1', '1e6', '1.23', (2n ** 256n).toString()]) {
    assert.equal(tokenAmountFromAtoms(value, 6), undefined);
  }
  for (const decimals of [-1, 0.5, 256]) assert.throws(() => tokenAmountFromAtoms('1', decimals), RangeError);
});

test('conversions match hand-calculated answers', () => {
  for (const [value, from, to, expected] of [
    [1, '亿元', '万元', 10000],
    [12345, '元', '万元', 1.2345],
    [5, '千元', '万元', 0.5],
    [3, '百万元', '亿元', 0.03],
    [84, '十亿元', '亿元', 840],
    [0.07, '万股', '股', 700],
    [0.0001, '小数', '%', 0.01],
    [25, '基点', '%', 0.25],
    [1797984000, '秒', '毫秒', 1797984000000],
    [-1.5, '亿股', '万股', -15000],
    [0, '元', '亿元', 0],
  ]) assert.equal(convertUnit(value, from, to), expected, `${value} ${from} → ${to}`);
});

test('a conversion there and back returns the original figure', () => {
  for (const value of [0.01, 1.23, 99999.99, 40866811799353.39]) {
    assert.equal(convertUnit(convertUnit(value, '元', '元'), '元', '元'), value);
    assert.ok(Math.abs(convertUnit(convertUnit(value, '元', '亿元'), '亿元', '元') / value - 1) < 1e-11);
  }
});

test('units of different kinds and unknown units are refused', () => {
  assert.throws(() => convertUnit(1, '万元', '万股'), /单位不能互换/);
  assert.throws(() => convertUnit(1, '%', '元'), /单位不能互换/);
  assert.throws(() => convertUnit(1, '手', '股'), /未知单位: 手/);
});

test('missing values stay missing and zero stays zero', () => {
  for (const value of [null, undefined, '', '  ', '-', 'N/A', NaN, Infinity, true, []]) assert.equal(parseNumber(value), undefined, String(value));
  assert.equal(parseNumber('0'), 0);
  assert.equal(parseNumber('1.50'), 1.5);
  assert.equal(formatTushareAmountWan('', 'daily'), 'N/A');
  assert.equal(formatTushareAmountWan(0, 'daily'), '0.00');
  assert.equal(formatTushareAmountWan(100, 'unknown_api'), 'N/A');
});

test('amounts in the trillions keep their last digits on display', () => {
  assert.equal(dropNoise(40866811799353.39), 40866811799353.39);
  assert.equal(dropNoise(0.07 * 10000), 700);
  const { text } = renderTables([{ columns: [{ key: 'v', label: '总额', type: 'number', unit: 'USD' }], rows: [{ v: 40866811799353.39 }] }]);
  assert.match(text, /40866811799353\.39/);
});
