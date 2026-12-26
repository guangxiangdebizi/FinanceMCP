/** Turns formulas into a graph of resolved operations: names checked, windows fixed, history counted. */
import { createHash } from 'node:crypto';
import type { FactorDefinition } from './definition.js';
import { baseField, derivedField, FIELD_NAMES } from './fields.js';
import { findOperator, OPERATOR_NAMES, readsFuture, type Operator } from './operators.js';
import { FormulaError, parseFormula, type Expression, type Statement } from './syntax.js';

export type Node =
  | { readonly kind: 'constant'; readonly key: string; readonly history: 0; readonly value: number }
  | { readonly kind: 'field'; readonly key: string; readonly history: 0; readonly name: string }
  | {
    readonly kind: 'apply'; readonly key: string; readonly history: number; readonly operator: Operator;
    readonly inputs: readonly Node[]; readonly numbers: readonly number[]; readonly group?: string;
    /** A window that changes from bar to bar. */
    readonly window?: Node;
  }
  | {
    readonly kind: 'native'; readonly key: string; readonly history: number; readonly factor: FactorDefinition;
    readonly params: readonly number[]; readonly inputs: readonly Node[]; readonly output: string;
  };

export interface CompiledOutput {
  /** Absent for a bare expression. */
  readonly name?: string;
  readonly label?: string;
  /** The expression as written, for a caller's own formula. */
  readonly source?: string;
  readonly node: Node;
}

/**
 * Longest window or period. The sources here reach back about 20 years of trading days,
 * so a longer one could only answer "no value" after a very large download.
 */
export const MAX_WINDOW = 5000;
/** Bars assumed for a window that depends on the data. */
const DYNAMIC_HISTORY = 250;

type Scope = ReadonlyMap<string, Node>;
/** A library factor and the parameters its name already states, as in ma20. */
export interface FactorReference {
  readonly factor: FactorDefinition;
  readonly params: readonly number[];
}
export type FactorLookup = (name: string) => FactorReference | undefined;

const constant = (value: number): Node => ({ kind: 'constant', key: String(value), history: 0, value });

/** Edit distance, for "did you mean". Two letters in the wrong order count as one mistake. */
function distance(a: string, b: string): number {
  let [before, row] = [[] as number[], Array.from({ length: b.length + 1 }, (_, index) => index)];
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? before[j - 2] + 1 : Infinity;
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]), swapped));
    }
    [before, row] = [row, next];
  }
  return row[b.length];
}

export function nearest(name: string, known: Iterable<string>, count = 3): string[] {
  const limit = Math.max(1, Math.floor(name.length / 3));
  return [...new Set(known)]
    .map(item => ({ item, score: distance(name, item) }))
    .filter(({ item, score }) => score <= limit || (name.length >= 3 && item.startsWith(name)))
    .sort((a, b) => a.score - b.score)
    .slice(0, count)
    .map(({ item }) => item);
}

/** Checks one set of parameters against the definition; missing ones take the default. */
export function resolveParams(factor: FactorDefinition, given: readonly number[]): number[] {
  const usage = `${factor.id}(${factor.params.map(param => param.name).join(',')})，默认 ${factor.params.map(param => param.value).join(',') || '无参数'}`;
  if (given.length > factor.params.length) throw new FormulaError(`${factor.id} 最多 ${factor.params.length} 个参数：${usage}`);
  const params = factor.params.map((param, index) => given[index] ?? param.value);
  factor.params.forEach((param, index) => {
    const value = params[index];
    if (!Number.isFinite(value)) throw new FormulaError(`${factor.id} 的 ${param.name} 不是有效数字：${usage}`);
    if (param.whole && !(Number.isInteger(value) && value >= 1 && value <= MAX_WINDOW)) {
      throw new FormulaError(`${factor.id} 的 ${param.name} 应为 1 到 ${MAX_WINDOW} 的整数，收到 ${value}：${usage}`);
    }
    if (!param.whole && value < 0) throw new FormulaError(`${factor.id} 的 ${param.name} 不能是负数：${usage}`);
  });
  if (factor.check && !factor.check.test(params)) throw new FormulaError(`${factor.id} ${factor.check.message}：${usage}`);
  return params;
}

/** Charting software keeps the numbers behind N, M1 or SHORT outside the formula, so they get lost when it is copied. */
const UNSET_PARAMETER = /^(?:[a-z]\d{0,2}|short|long|mid|signal|len|length|period)$/;

/** a+b+c... is one level per term. The stack overflows near 1800, and that would look like a failure of the data source. */
const MAX_DEPTH = 500;

export class Compiler {
  private readonly interned = new Map<string, Node>();
  private depth = 0;
  private readonly expanding: string[] = [];

  constructor(private readonly lookup: FactorLookup, private readonly names: () => Iterable<string>) {}

  /** A caller's own formula. */
  formula(text: string): CompiledOutput[] {
    return this.program(parseFormula(text), new Map());
  }

  /** All outputs of a library factor, in the order the definition lists them. */
  factor(factor: FactorDefinition, params: readonly number[], source?: Node): CompiledOutput[] {
    if (this.expanding.includes(factor.id)) throw new FormulaError(`${factor.id} 的定义引用了自己`);
    this.expanding.push(factor.id);
    try {
      if (factor.native) return this.native(factor, params, source);
      const scope = new Map(factor.params.map((param, index) => [param.name, constant(params[index])] as const));
      if (source) scope.set('close', source);
      return this.program(parseFormula(factor.formula!), scope);
    } finally {
      this.expanding.pop();
    }
  }

  private native(factor: FactorDefinition, params: readonly number[], source?: Node): CompiledOutput[] {
    const { fields, history } = factor.native!;
    const scope: Scope = new Map(source ? [['close', source]] : []);
    const inputs = fields.map(name => this.name(name, scope));
    const needed = history(params) + Math.max(0, ...inputs.map(input => input.history));
    return factor.outputs.map(({ key: output }) => ({
      name: output,
      node: this.intern({
        kind: 'native', key: `${factor.id}(${params.join(',')};${inputs.map(input => input.key).join(',')}).${output}`,
        history: needed, factor, params, inputs, output,
      }),
    }));
  }

  /**
   * A caller's request. `indicator` may take an unnamed statement as a library factor with all its
   * outputs; a name the caller defined earlier always means the caller's own series.
   * The mistakes of all statements are reported together, so that one repair is enough.
   */
  request<T>(text: string, indicator: (value: Expression) => T[] | undefined, own: (output: CompiledOutput) => T): T[] {
    const scope = new Map<string, Node>();
    const items: T[] = [];
    const mistakes = new Set<string>();
    for (const statement of parseFormula(text)) {
      try {
        items.push(...this.item(statement, scope, indicator, own));
      } catch (error) {
        if (!(error instanceof FormulaError)) throw error;
        mistakes.add(error.message);
        // Later statements may use the name. That they cannot be computed either is no news.
        if (statement.name) scope.set(statement.name, constant(NaN));
      }
    }
    if (mistakes.size > 0) throw new FormulaError([...mistakes].join('；'));
    if (items.length === 0) throw new FormulaError('公式里只有中间变量（:=），没有要显示的输出');
    return items;
  }

  private item<T>(statement: Statement, scope: Map<string, Node>, indicator: (value: Expression) => T[] | undefined, own: (output: CompiledOutput) => T): T[] {
    const { name, label, value, source, hidden } = statement;
    const known = name || (value.kind === 'name' && scope.has(value.name)) ? undefined : indicator(value);
    if (known) return known;
    if (!name && value.kind === 'number') throw new FormulaError(`“${source}”只是一个数字，指标的参数写在括号里，例如 supertrend(10,3)`);
    const node = this.expression(value, scope);
    if (name) scope.set(name, node);
    return hidden ? [] : [own({ name, label, source, node })];
  }

  private program(statements: readonly Statement[], initial: Scope): CompiledOutput[] {
    const scope = new Map(initial);
    const outputs: CompiledOutput[] = [];
    for (const statement of statements) {
      const node = this.expression(statement.value, scope);
      if (statement.name) scope.set(statement.name, node);
      if (!statement.hidden) outputs.push({ name: statement.name, label: statement.label, source: statement.source, node });
    }
    if (outputs.length === 0) throw new FormulaError('公式里只有中间变量（:=），没有要显示的输出');
    return outputs;
  }

  private expression(expression: Expression, scope: Scope): Node {
    if (this.depth >= MAX_DEPTH) throw new FormulaError(`公式里连着的运算超过 ${MAX_DEPTH} 个，请拆成几段`);
    this.depth += 1;
    try {
      return this.build(expression, scope);
    } finally {
      this.depth -= 1;
    }
  }

  private build(expression: Expression, scope: Scope): Node {
    switch (expression.kind) {
      case 'named': throw new FormulaError(`${expression.name}=${expression.value} 只能写在指标的括号里，例如 boll(n=20)`);
      case 'text': throw new FormulaError('文字只能用在 DRAWTEXT 这类画图语句里');
      case 'number': return constant(expression.value);
      case 'name': return this.name(expression.name, scope);
      case 'call': return this.call(expression, scope);
      case 'member': return this.member(expression, scope);
    }
  }

  private name(name: string, scope: Scope): Node {
    const local = scope.get(name);
    if (local) return local;
    if (baseField(name)) return this.field(baseField(name)!);
    const derived = derivedField(name);
    // A formula that replaces `close` must reach derived fields such as `returns` too.
    if (derived) return this.expression(parseFormula(derived)[0].value, new Map(scope.has('close') ? [['close', scope.get('close')!]] : []));
    const known = this.lookup(name);
    if (known) return this.pick(known.factor, this.instantiate(known, []));
    throw this.unknown(name, [...scope.keys()]);
  }

  private field(name: string): Node {
    return this.intern({ kind: 'field', key: name, history: 0, name });
  }

  private member({ object, name }: Extract<Expression, { kind: 'member' }>, scope: Scope): Node {
    if (object.kind !== 'name' && object.kind !== 'call') throw new FormulaError(`“.${name}”前面要写指标，例如 macd(12,26,9).dif`);
    const known = this.lookup(object.name);
    if (!known) throw this.unknown(object.name, []);
    const args = object.kind === 'call' ? object.args.map(arg => this.expression(arg, scope)) : [];
    const outputs = this.instantiate(known, args);
    const found = outputs.find(output => output.name === name);
    if (!found) throw new FormulaError(`${known.factor.id} 没有输出 ${name}，可用：${outputs.map(output => output.name).join('、')}`);
    return found.node;
  }

  private call({ name, args }: Extract<Expression, { kind: 'call' }>, scope: Scope): Node {
    const operator = findOperator(name);
    if (operator?.args.includes('g')) return this.apply(operator, args, scope);
    const nodes = args.map(arg => this.expression(arg, scope));
    const numeric = nodes.every(node => node.kind === 'constant');
    const known = this.lookup(name);
    if (known && (numeric || !operator)) return this.pick(known.factor, this.instantiate(known, nodes));
    if (operator) {
      this.assertPairwise(operator, args);
      return this.apply(operator, args, scope, nodes);
    }
    throw this.unknown(name, []);
  }

  /** MAX(X,5) compares with 5 in TongDaXin and is the 5-day maximum in the WorldQuant paper. Both are common, so neither is guessed. */
  private assertPairwise({ names: [name] }: Operator, args: readonly Expression[]): void {
    const [, second] = args;
    if (!['max', 'min'].includes(name) || args.length !== 2 || second.kind !== 'number' || !second.whole || second.value < 2) return;
    throw new FormulaError(`${name}(x,${second.value}) 有两种读法：${second.value} 日内的最${name === 'max' ? '大' : '小'}值写 ts_${name}(x,${second.value})，和数字 ${second.value} 比较写 ${name}(x,${second.value}.0)`);
  }

  /** `rsi(14)` reads the price; `rsi(volume,14)` reads its first argument instead of the close. */
  private instantiate({ factor, params }: FactorReference, args: readonly Node[]): CompiledOutput[] {
    const source = args[0] && args[0].kind !== 'constant' ? args[0] : undefined;
    const numbers = (source ? args.slice(1) : args).map(arg => {
      if (arg.kind !== 'constant') throw new FormulaError(`${factor.id} 的参数必须是固定数字`);
      return arg.value;
    });
    if (source && !this.readsOnlyClose(factor)) throw new FormulaError(`${factor.id} 要用到收盘价以外的数据，不能换成别的序列`);
    return this.factor(factor, resolveParams(factor, [...params, ...numbers]), source);
  }

  private readsOnlyClose(factor: FactorDefinition): boolean {
    const outputs = this.factor(factor, resolveParams(factor, []));
    return [...fieldsOf(outputs.map(output => output.node))].every(field => field === 'close');
  }

  private pick(factor: FactorDefinition, outputs: readonly CompiledOutput[]): Node {
    if (outputs.length === 1) return outputs[0].node;
    throw new FormulaError(`${factor.id} 有多个输出，要写明用哪个：${outputs.map(output => `${factor.id}(...).${output.name}`).join('、')}`);
  }

  private apply(operator: Operator, args: readonly Expression[], scope: Scope, compiled?: readonly Node[]): Node {
    const usage = `${operator.names[0]}(${operator.args.map(arg => arg.replace(/^a/, '数字').replace(/^x\*/, 'x, ...').replace(/^g/, '行业')).join(', ')})：${operator.help}`;
    const variadic = operator.args.some(arg => arg.endsWith('*'));
    const required = operator.args.filter(arg => !/[=?]/.test(arg)).length;
    if (args.length < required || (!variadic && args.length > operator.args.length)) {
      throw new FormulaError(`${operator.names[0]} 的参数个数不对，用法 ${usage}`);
    }

    const inputs: Node[] = [];
    const numbers: number[] = [];
    let group: string | undefined;
    let window: Node | undefined;
    const slots = variadic ? args.map((_, index) => operator.args[Math.min(index, operator.args.length - 1)]) : operator.args;
    slots.forEach((slot, index) => {
      const expression = args[index];
      if (slot.startsWith('g')) {
        group = groupName(expression);
        return;
      }
      if (!expression) {
        numbers.push(slot.includes('=') ? Number(slot.split('=')[1]) : NaN);
        return;
      }
      const node = compiled?.[index] ?? this.expression(expression, scope);
      if (slot.startsWith('x')) inputs.push(node);
      else if (node.kind === 'constant') numbers.push(slot.startsWith('n') ? this.window(operator, node.value, usage) : node.value);
      else if (slot.startsWith('n') && operator.scope === 'time' && operator.dynamic) window = node;
      else throw new FormulaError(`${operator.names[0]} 的第 ${index + 1} 个参数必须是固定数字，用法 ${usage}`);
    });

    if (operator.scope === 'point' && inputs.every(input => input.kind === 'constant')) {
      return constant(operator.run(inputs.map(input => (input as Extract<Node, { kind: 'constant' }>).value)));
    }
    const own = operator.scope !== 'time' ? 0 : window ? DYNAMIC_HISTORY : operator.history(numbers);
    const history = own + Math.max(0, ...inputs.map(input => input.history), window?.history ?? 0);
    const key = `${operator.names[0]}(${[...inputs.map(input => input.key), ...numbers, group ?? '', window?.key ?? ''].join(',')})`;
    return this.intern({ kind: 'apply', key, history, operator, inputs, numbers, group, window });
  }

  /** The WorldQuant paper: "non-integer number of days d is converted to floor(d)". */
  private window(operator: Operator, value: number, usage: string): number {
    const bars = Math.floor(value);
    const allowsZero = operator.scope === 'time' && (operator.names[0] === 'delay' || operator.cumulative?.([0]));
    if (!(bars >= (allowsZero ? 0 : 1) && bars <= MAX_WINDOW)) {
      throw new FormulaError(`${operator.names[0]} 的窗口应为 1 到 ${MAX_WINDOW}，收到 ${value}，用法 ${usage}`);
    }
    return bars;
  }

  private unknown(name: string, locals: readonly string[]): FormulaError {
    if (readsFuture(name)) return new FormulaError(`${name} 会用到之后的K线，算出来的信号当时并不存在，不支持`);
    if (UNSET_PARAMETER.test(name)) return new FormulaError(`公式里的参数 ${name.toUpperCase()} 没有数值，在前面加一句，例如 ${name.toUpperCase()}:=20;`);
    const hints = nearest(name, [...locals, ...OPERATOR_NAMES, ...FIELD_NAMES, ...this.names()]);
    return new FormulaError(hints.length ? `不认识“${name}”，是不是想写 ${hints.join('、')}` : '不认识该字段或指标，可用 factors.list 查名称');
  }

  /** Equal sub-expressions become one node, so they are computed once. */
  private intern<T extends Node>(node: T): Node {
    const known = this.interned.get(node.key);
    if (known) return known;
    // A bounded key must identify the same expression across compilers and persisted results.
    const named = node.kind === 'apply' ? { ...node, key: '#' + createHash('sha256').update(node.key).digest('hex') } : node;
    this.interned.set(node.key, named);
    return named;
  }
}

/** `IndClass.sector` in the paper, or simply `sector`. */
function groupName(expression: Expression): string {
  if (expression?.kind === 'member') return expression.name;
  if (expression?.kind === 'name') return expression.name;
  throw new FormulaError('行业参数写 sector、industry 或 subindustry');
}

/** Every node below the given ones, inputs before the nodes that use them. */
export function inOrder(nodes: readonly Node[]): Node[] {
  const seen = new Set<Node>();
  const visit = (node: Node): void => {
    if (seen.has(node)) return;
    if (node.kind === 'apply' || node.kind === 'native') node.inputs.forEach(visit);
    if (node.kind === 'apply' && node.window) visit(node.window);
    seen.add(node);
  };
  nodes.forEach(visit);
  return [...seen];
}

export function fieldsOf(nodes: readonly Node[]): Set<string> {
  return new Set(inOrder(nodes).flatMap(node => (node.kind === 'field' ? [node.name] : [])));
}

export function groupsOf(nodes: readonly Node[]): Set<string> {
  return new Set(inOrder(nodes).flatMap(node => (node.kind === 'apply' && node.group ? [node.group] : [])));
}

/** Compares instruments with each other, so it means nothing for a single one. */
export function needsUniverse(nodes: readonly Node[]): boolean {
  return inOrder(nodes).some(node => node.kind === 'apply' && node.operator.scope === 'cross');
}

/** The level depends on the first bar, so only its change can be read. */
export function isCumulative(nodes: readonly Node[]): boolean {
  return inOrder(nodes).some(node => node.kind === 'apply' && node.operator.scope === 'time' && Boolean(node.operator.cumulative?.(node.numbers)));
}

export function repaints(nodes: readonly Node[]): boolean {
  return inOrder(nodes).some(node => node.kind === 'native' && Boolean(node.factor.native!.repaints));
}
