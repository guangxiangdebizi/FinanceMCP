import assert from 'node:assert/strict';
import test from 'node:test';

import { employersIn } from '../../build/providers/tushare/tools/fundManagerByName.js';
import { ask, linesOf } from '../helpers/tushare-upstream.mjs';

// All careers are invented.
const BOND = '博士，毕业于北京大学物理系。2008年加入招商银行总行，任外汇交易员；2015年加入易方达基金，现任固定收益部总监。';
const EQUITY = '硕士，毕业于北京大学新闻学院。2012年起在中信证券从事传媒行业研究；2020年加入广发基金，任权益投资部基金经理。';
const record = (ts_code, extra) => ({ ts_code, ann_date: '20240105', name: '王明', gender: 'M', birth_year: null, edu: '硕士', nationality: '中国', begin_date: '20240104', end_date: null, resume: null, ...extra });
const find = async (...records) => (await ask('fund_manager_by_name', { name: '王明' }, { fund_manager: records })).text;
const persons = text => linesOf(text, /^### 个人基本信息/).length;
const funds = text => linesOf(text, /管理基金总数/).map(line => /\d+/.exec(line)[0]);

test('the same name, degree and nationality do not make one person', async () => {
  const text = await find(record('000001.OF', { resume: BOND, edu: '硕士' }), record('600001.OF', { resume: EQUITY }));
  assert.equal(persons(text), 2);
  assert.match(text, /同名者可能是不同的人/);
  assert.match(text, /招商银行/);
  assert.match(text, /中信证券/);
});

test('a shared employer or an equal year of birth joins records', async () => {
  const later = '硕士。2020年加入广发基金，历任研究员、基金经理。';
  assert.equal(persons(await find(record('1.OF', { resume: EQUITY }), record('2.OF', { resume: later }))), 1);
  assert.equal(persons(await find(record('1.OF', { resume: EQUITY, birth_year: '1985' }), record('2.OF', { resume: '硕士。', birth_year: '1985' }))), 1);
  assert.equal(persons(await find(record('1.OF', { resume: EQUITY, birth_year: '1985' }), record('2.OF', { resume: later, birth_year: '1990' }))), 2);
});

test('a record that fits two people does not join them', async () => {
  const text = await find(record('1.OF', { resume: EQUITY, birth_year: '1985' }), record('2.OF', { resume: EQUITY, birth_year: '1990' }), record('3.OF', { resume: EQUITY }));
  assert.equal(persons(text), 2);
});

test('job titles and generic words are not employers', () => {
  assert.deepEqual(employersIn(BOND), ['招商银行', '易方达基金']);
  assert.deepEqual(employersIn(EQUITY), ['中信证券', '广发基金']);
  assert.deepEqual(employersIn('曾任职于招商银行总行，历任研究员、基金经理助理，在商业银行有十年经验，具有基金从业资格。'), ['招商银行']);
});

test('a record without a résumé is kept, but attributed to nobody', async () => {
  const text = await find(record('000001.OF', { resume: BOND }), record('000002.OF', { resume: null }));
  assert.deepEqual(funds(text), ['1']);
  assert.match(text, /无法判断归属的记录[^]*\| 000002\.OF \|/);
});

test('a manager who returns to a fund manages one fund', async () => {
  const text = await find(record('000001.OF', { resume: BOND, begin_date: '20150101', end_date: '20170101' }), record('000001.OF', { resume: BOND, begin_date: '20200101' }));
  assert.equal(persons(text), 1);
  assert.deepEqual(funds(text), ['1']);
  assert.match(text, /\| 000001\.OF \| 2015-01-01 \| 2017-01-01 \|/);
});
