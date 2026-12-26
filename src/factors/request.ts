/** Reads what a caller asks for: library factors in a list, and formulas of their own. */
import { isCumulative, needsUniverse, repaints, resolveParams, type CompiledOutput, type Node } from './compile.js';
import type { FactorDefinition, Unit } from './definition.js';
import { isField } from './fields.js';
import { createCompiler, findFactor, requireFactor } from './registry.js';
import { FormulaError } from './syntax.js';

export interface FactorColumn {
  readonly label: string;
  readonly unit: Unit;
  readonly node: Node;
}

/** One entry of the request with everything it shows. */
export interface FactorItem {
  /** "MACD(12,26,9)", or the caller's own formula. */
  readonly name: string;
  readonly factor?: FactorDefinition;
  readonly columns: readonly FactorColumn[];
  readonly cumulative: boolean;
  readonly repaints: boolean;
  readonly needsUniverse: boolean;
}

export interface FactorPlan {
  readonly items: readonly FactorItem[];
  /** Bars needed up to and including the first one shown. */
  readonly bars: number;
}

/** "macd(12, 26, 9), rsi boll(n=20,k=2.5)": names with optional plain numbers, nothing else. */
const LIST = /^[\s,]*(?:[a-z_%\u4e00-\u9fff][\w%\u4e00-\u9fff-]*(?:\s*\([\w\s,.=+-]*\))?[\s,]*)+$/i;
const ENTRY = /([a-z_%\u4e00-\u9fff][\w%\u4e00-\u9fff-]*)(?:\s*\(([^)]*)\))?/gi;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/** Positional and named parameters may be mixed, as in Python: boll(20, k=2.5). */
function readParams(factor: FactorDefinition, text: string): number[] {
  const values: number[] = [];
  text.split(',').map(item => item.trim()).filter(Boolean).forEach((item, index) => {
    const [name, value] = item.includes('=') ? item.split('=').map(part => part.trim()) : [undefined, item];
    const position = name === undefined ? index : factor.params.findIndex(param => param.name === name.toLowerCase());
    if (position < 0) throw new FormulaError(`${factor.id} 没有参数 ${name}，可用：${factor.params.map(param => param.name).join('、') || '无'}`);
    if (!NUMBER.test(value)) throw new FormulaError(`${factor.id} 的参数“${item}”不是数字`);
    values[position] = Number(value);
  });
  return values;
}

function isList(segment: string): boolean {
  if (!LIST.test(segment)) return false;
  return [...segment.matchAll(ENTRY)].every(([, name, params]) => (
    (params ?? '').split(',').every(item => !item.trim() || NUMBER.test(item.split('=').at(-1)!.trim()))
    && !(params === undefined && isField(name) && !findFactor(name))
  ));
}

function factorItem(factor: FactorDefinition, params: readonly number[]): FactorItem {
  const outputs = createCompiler().factor(factor, params);
  const nodes = outputs.map(output => output.node);
  const fill = (label: string) => label.replace(/\{(\w+)\}/g, (_, name) => String(params[factor.params.findIndex(param => param.name === name)]));
  return {
    name: `${factor.id.toUpperCase()}${params.length ? `(${params.join(',')})` : ''}`,
    factor,
    columns: factor.outputs.map(({ label, unit }, index) => ({ label: fill(label), unit, node: nodes[index] })),
    cumulative: !factor.settles && isCumulative(nodes),
    repaints: repaints(nodes),
    needsUniverse: needsUniverse(nodes),
  };
}

function formulaItem({ label, source, node }: CompiledOutput): FactorItem {
  const name = label ?? source ?? '公式';
  return {
    name: label ? `${label}: ${source}` : name,
    columns: [{ label: name, unit: 'number', node }],
    cumulative: isCumulative([node]),
    repaints: repaints([node]),
    needsUniverse: needsUniverse([node]),
  };
}

/** Library factors of one list. A one-parameter factor takes several at once: ma(5,10,20). */
function readList(segment: string): FactorItem[] {
  return [...segment.matchAll(ENTRY)].flatMap(([, name, text = '']) => {
    const factor = requireFactor(name);
    const given = readParams(factor, text);
    const sets = factor.params.length === 1 && given.length > 1 ? given.map(value => [value]) : [given];
    return sets.map(set => factorItem(factor, resolveParams(factor, set)));
  });
}

/** The same factor with other parameters needs them in its headings. */
function distinguish(items: readonly FactorItem[]): FactorItem[] {
  const unique = [...new Map(items.map(item => [item.name, item])).values()];
  return unique.map(item => {
    const again = unique.some(other => other !== item && other.factor && other.factor === item.factor
      && other.columns.some((column, index) => column.label === item.columns[index].label));
    if (!again) return item;
    const params = item.name.slice(item.name.indexOf('('));
    return { ...item, columns: item.columns.map(column => ({ ...column, label: `${column.label}${params}` })) };
  });
}

/** Parts are separated by semicolons or line breaks; formulas that share variables stay together. */
export function planFactors(text: string): FactorPlan {
  const segments = text.normalize('NFKC').replace(/\{[^}]*\}/g, ' ').split(/[;\n]/).filter(segment => segment.trim());
  const items: FactorItem[] = [];
  const formulas: string[] = [];
  for (const segment of segments) {
    if (isList(segment)) items.push(...readList(segment));
    else formulas.push(segment);
  }
  if (formulas.length > 0) {
    try {
      items.push(...createCompiler().formula(formulas.join(';')).map(formulaItem));
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      throw new FormulaError(`${error.message}。自己写的公式要用分号和指标隔开，例如 macd rsi(6,12); 乖离: close/ma(close,20)-1`);
    }
  }
  const planned = distinguish(items);
  return { items: planned, bars: Math.max(0, ...planned.flatMap(item => item.columns.map(column => column.node.history + 1))) };
}
