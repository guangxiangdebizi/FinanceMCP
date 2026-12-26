/** Reads what a caller asks for: library factors in a list, and formulas of their own. */
import { isCumulative, needsUniverse, repaints, resolveParams, type CompiledOutput, type Node } from './compile.js';
import type { FactorDefinition, Unit } from './definition.js';
import { isField } from './fields.js';
import { createCompiler, referTo } from './registry.js';
import { FormulaError, type Expression } from './syntax.js';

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

/** What other libraries call these parameters. */
const PARAMETER_NAMES: Readonly<Record<string, string>> = {
  period: 'n', length: 'n', len: 'n', window: 'n', timeperiod: 'n', lookback: 'n',
  multiplier: 'k', mult: 'k', nbdev: 'k', nbdevup: 'k', stddev: 'k', std: 'k',
  fastperiod: 'fast', fast_period: 'fast', fastlength: 'fast', short: 'fast',
  slowperiod: 'slow', slow_period: 'slow', slowlength: 'slow', long: 'slow',
  signalperiod: 'signal', signal_period: 'signal', signallength: 'signal',
};

function parameterPosition({ id, params }: FactorDefinition, name: string): number {
  const position = [name, PARAMETER_NAMES[name]].map(known => params.findIndex(param => param.name === known)).find(index => index >= 0);
  if (position === undefined) throw new FormulaError(`${id} 没有参数 ${name}，可用：${params.map(param => param.name).join('、') || '无'}`);
  return position;
}

/** `macd`, `ma20`, `rsi(6,12,24)`, `boll(20, k=2.5)`: a library factor standing on its own, with plain numbers only. */
function indicator(value: Expression): FactorItem[] | undefined {
  if (value.kind !== 'name' && value.kind !== 'call') return undefined;
  if (value.kind === 'name' && isField(value.name)) return undefined;
  const known = referTo(value.name);
  const args = value.kind === 'call' ? value.args : [];
  if (!known || !args.every(arg => arg.kind === 'number' || arg.kind === 'named')) return undefined;

  // Positional and named parameters may be mixed, as in Python: boll(20, k=2.5).
  const { factor, params } = known;
  const given = [...params];
  args.forEach((arg, index) => {
    if (arg.kind === 'number') given[params.length + index] = arg.value;
    if (arg.kind === 'named') given[parameterPosition(factor, arg.name)] = arg.value;
  });
  // A one-parameter factor takes several at once: ma(5,10,20).
  const several = factor.params.length === 1 && params.length === 0 && given.length > 1;
  return (several ? given.map(number => [number]) : [given]).map(set => factorItem(factor, resolveParams(factor, set)));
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

/** Forty years of daily bars, eight times what the deepest factor of the library needs. Each 1000 bars are one more request to an exchange. */
const MAX_BARS = 10_000;

/** Indicators and formulas in any order, separated by spaces, commas, semicolons or line breaks. */
export function planFactors(text: string): FactorPlan {
  const planned = distinguish(createCompiler().request(text, indicator, formulaItem));
  const bars = Math.max(0, ...planned.flatMap(item => item.columns.map(column => column.node.history + 1)));
  if (bars > MAX_BARS) throw new FormulaError(`要往前看 ${bars} 根K线，最多 ${MAX_BARS} 根，请缩短周期`);
  return { items: planned, bars };
}
