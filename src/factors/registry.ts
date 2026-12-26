/** The factor pool: every definition, and the ways to find one. */
import { Compiler, nearest } from './compile.js';
import { FAMILIES, type FactorDefinition, type Family } from './definition.js';
import { ALPHA101 } from './library/alpha101.js';
import { GTJA191 } from './library/gtja191.js';
import { MOMENTUM } from './library/momentum.js';
import { PATTERN } from './library/pattern.js';
import { QLIB158 } from './library/qlib158.js';
import { RISK } from './library/risk.js';
import { CYCLE, PRICE, STATISTIC } from './library/statistic.js';
import { TREND } from './library/trend.js';
import { VOLATILITY } from './library/volatility.js';
import { VOLUME } from './library/volume.js';
import { FormulaError } from './syntax.js';

export const FACTORS: readonly FactorDefinition[] = [
  ...TREND, ...MOMENTUM, ...VOLATILITY, ...VOLUME, ...STATISTIC, ...CYCLE, ...PRICE, ...RISK, ...PATTERN,
  ...ALPHA101, ...GTJA191, ...QLIB158,
];

const byName = new Map<string, FactorDefinition>();
for (const factor of FACTORS) {
  for (const name of [factor.id, ...factor.aliases.map(alias => alias.toLowerCase())]) {
    if (byName.has(name)) throw new Error(`Factor name ${name} is used by both ${byName.get(name)!.id} and ${factor.id}`);
    byName.set(name, factor);
  }
}

/** The spellings people and models use for the numbered alphas: alpha101_012, wq_alpha12, gtja191_5 ... */
const NUMBERED: readonly (readonly [RegExp, string])[] = [
  [/^(?:wq|wq101|worldquant|alpha101)(?:_?alpha)?[_#]?0*(\d{1,3})$/, 'wq'],
  [/^(?:gtja|gtja191|alpha191|guotai)(?:_?alpha)?[_#]?0*(\d{1,3})$/, 'gtja'],
];

export function findFactor(name: string): FactorDefinition | undefined {
  const key = name.toLowerCase();
  const known = byName.get(key);
  if (known) return known;
  for (const [pattern, prefix] of NUMBERED) {
    const number = pattern.exec(key)?.[1];
    if (number && byName.has(prefix + number)) return byName.get(prefix + number);
  }
  const plain = /^alpha[_#]?0*(\d{1,3})$/.exec(key)?.[1];
  if (plain && Number(plain) > ALPHA101.length) return byName.get(`gtja${plain}`);
  if (plain && byName.has(`wq${plain}`)) {
    throw new FormulaError(`${name} 有两套同号因子：wq${plain}（WorldQuant Alpha101）和 gtja${plain}（国泰君安 Alpha191），请写明用哪个`);
  }
  return undefined;
}

export const FACTOR_NAMES: readonly string[] = [...byName.keys()];

/** Published formulas that are left out, with the reason a caller gets. */
const UNAVAILABLE: Readonly<Record<string, string>> = {
  gtja30: '要用 A 股每日的 Fama-French 三因子收益，这里没有数据源提供',
  gtja143: '研报按逐日连乘定义，几十天后就趋近 0，没有信息量',
};

export function requireFactor(name: string): FactorDefinition {
  const factor = findFactor(name);
  if (factor) return factor;
  const number = NUMBERED[1][0].exec(name.toLowerCase())?.[1];
  const reason = number && UNAVAILABLE[`gtja${number}`];
  if (reason) throw new FormulaError(`${name} 没有收录：${reason}`);
  const hints = nearest(name.toLowerCase(), FACTOR_NAMES);
  throw new FormulaError(`未找到指标或因子${hints.length ? `，是不是想写 ${hints.join('、')}` : '，可用 factors.list 查名称'}`);
}

export function createCompiler(): Compiler {
  return new Compiler(findFactor, () => FACTOR_NAMES);
}

export interface FactorQuery {
  readonly keyword?: string;
  readonly family?: Family;
}

/** Best matches first: exact name, then name or title, then the explanation. */
export function searchFactors({ keyword = '', family }: FactorQuery): FactorDefinition[] {
  const words = keyword.normalize('NFKC').toLowerCase().split(/[\s,，、]+/).filter(Boolean);
  const pool = FACTORS.filter(factor => !family || factor.family === family);
  if (words.length === 0) return pool;
  const exact = words.length === 1 ? pool.filter(factor => byName.get(words[0]) === factor) : [];
  const score = (factor: FactorDefinition, word: string): number => {
    if (factor.id === word || factor.aliases.some(alias => alias.toLowerCase() === word)) return 8;
    if (factor.id.startsWith(word) || factor.title.toLowerCase().includes(word)) return 4;
    if (factor.aliases.some(alias => alias.toLowerCase().includes(word))) return 3;
    if (FAMILIES[factor.family].toLowerCase().includes(word)) return 2;
    return factor.note.toLowerCase().includes(word) ? 1 : 0;
  };
  const ranked = pool
    .map(factor => ({ factor, scores: words.map(word => score(factor, word)) }))
    .filter(({ scores }) => scores.some(value => value > 0))
    .map(({ factor, scores }) => ({ factor, hits: scores.filter(Boolean).length, total: scores.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.hits - a.hits || b.total - a.total)
    .map(({ factor }) => factor);
  return [...new Set([...exact, ...ranked])];
}
