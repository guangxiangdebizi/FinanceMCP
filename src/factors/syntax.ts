/**
 * The factor language: expressions over price series, close to what TongDaXin (通达信), the
 * WorldQuant and Guotai Junan papers use, so their formulas read the same here.
 *
 *   dif: ema(close,12)-ema(close,26);    an output
 *   base := ts_min(low,9);               an intermediate, not shown
 *   returns < 0 ? stddev(returns,20) : close
 *
 * `name = expr` also names an output, unless the name is a price: `close = open` compares.
 */

import { isField } from './fields.js';

export type Expression =
  /** `whole` as written: 5 is, 5.0 is not. */
  | { readonly kind: 'number'; readonly value: number; readonly whole: boolean }
  | { readonly kind: 'name'; readonly name: string }
  | { readonly kind: 'call'; readonly name: string; readonly args: readonly Expression[] }
  | { readonly kind: 'member'; readonly object: Expression; readonly name: string }
  /** boll(n=20): only as an argument. */
  | { readonly kind: 'named'; readonly name: string; readonly value: number }
  | { readonly kind: 'text'; readonly value: string };

export interface Statement {
  /** Lower case. Absent for a bare expression. */
  readonly name?: string;
  /** As written, for column headings. */
  readonly label?: string;
  readonly hidden: boolean;
  readonly value: Expression;
  /** The expression as written. */
  readonly source: string;
}

export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaError';
  }
}

type Token = { readonly type: 'number' | 'name' | 'mark' | 'text' | 'end'; readonly text: string; readonly at: number };

const TOKEN = /\s+|\{[^}]*\}|\/\/[^\n]*|(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|(\$?[a-z_\u4e00-\u9fff][\w\u4e00-\u9fff]*)|(:=|<=|>=|==|!=|<>|&&|\|\||\*\*|[-+*/%^()<>=!&|?:;,.])|'([^'\n]*)'/iy;

/** Signs that Chinese pages and word processors put in place of the plain ones. */
const PLAIN: Readonly<Record<string, string>> = { '−': '-', '–': '-', '—': '-', '×': '*', '÷': '/', '≥': '>=', '≤': '<=', '≠': '!=', '‘': "'", '’': "'", '“': "'", '”': "'" };

/** TongDaXin statements that only draw. They carry no value, so a pasted formula may keep them. */
const DRAWS = /^(?:draw(?:text|icon|line|kline|number|band|bmp|gbk|rect|sl|flag)\w*|stickline|fillrgn|partline|polyline|vertline|horline|explain\w*)$/;

/** Six times the longest formula of the published alphas (627 characters), and short enough for the recursive compiler. */
export const MAX_LENGTH = 4000;

/** Styles that TongDaXin appends after a comma. They only affect drawing. */
const DRAWING = /^(?:color\w*|linethick\d*|dotline|pointdot|crossdot|circledot|stick|colorstick|volstick|linestick|nodraw|notext|noframe|drawabove|precis\d*|layer\d*|shift\d*|align\d*|valign\d*)$/i;

/** Guards the recursive parser and evaluator against a stack overflow; real formulas stay below 40. */
const MAX_DEPTH = 200;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(text);
    if (!match) throw new FormulaError(`公式第 ${at + 1} 个字符“${text[at]}”无法识别`);
    if (match[1]) tokens.push({ type: 'number', text: match[1], at });
    else if (match[2]) tokens.push({ type: 'name', text: match[2].replace(/^\$/, ''), at });
    else if (match[3]) tokens.push({ type: 'mark', text: match[3], at });
    else if (match[4] !== undefined) tokens.push({ type: 'text', text: match[4], at });
  }
  return [...tokens, { type: 'end', text: '', at: text.length }];
}

const WORD_OPERATORS: Readonly<Record<string, string>> = { and: '&&', or: '||', not: '!' };
const SAME: Readonly<Record<string, string>> = { '=': '==', '<>': '!=', '&': '&&', '|': '||', '**': '^' };

/** Binary operators from loosest to tightest; every level is left-associative. */
const LEVELS: readonly (readonly string[])[] = [['||'], ['&&'], ['<', '<=', '>', '>=', '==', '!='], ['+', '-'], ['*', '/', '%']];

class Parser {
  private position = 0;
  private depth = 0;

  constructor(private readonly tokens: readonly Token[], private readonly text: string) {}

  program(): Statement[] {
    const statements: Statement[] = [];
    // Items may simply follow each other: an expression ends where the next word cannot continue it.
    while (this.peek().type !== 'end') {
      if (this.accept(';') || this.accept(',')) continue;
      const statement = this.statement();
      this.skipDrawing();
      if (statement.value.kind !== 'call' || !DRAWS.test(statement.value.name)) statements.push(statement);
    }
    if (statements.length === 0) throw new FormulaError('公式是空的');
    return statements;
  }

  private statement(): Statement {
    const [first, second] = [this.peek(), this.tokens[this.position + 1]];
    const assigns = second?.type === 'mark' && (
      second.text === ':' || second.text === ':=' || (second.text === '=' && !isField(first.text))
    );
    if (first.type !== 'name' || !assigns) return { hidden: false, ...this.valueWithSource() };
    this.position += 2;
    return { name: first.text.toLowerCase(), label: first.text, hidden: second.text === ':=', ...this.valueWithSource() };
  }

  private valueWithSource(): Pick<Statement, 'value' | 'source'> {
    const start = this.peek().at;
    const value = this.expression();
    return { value, source: this.text.slice(start, this.peek().at).trim() };
  }

  private skipDrawing(): void {
    while (this.peek().text === ',') {
      const style = this.tokens[this.position + 1];
      if (style?.type !== 'name' || !DRAWING.test(style.text)) return;
      this.position += 2;
    }
  }

  private expression(): Expression {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new FormulaError(`公式嵌套超过 ${MAX_DEPTH} 层`);
    const test = this.level(0);
    let result = test;
    if (this.accept('?')) {
      const then = this.expression();
      this.expect(':', '条件表达式要写成 条件 ? 值1 : 值2');
      result = { kind: 'call', name: 'if', args: [test, then, this.expression()] };
    }
    this.depth -= 1;
    return result;
  }

  private level(index: number): Expression {
    if (index === LEVELS.length) return this.unary();
    let left = this.level(index + 1);
    for (let operator = this.operator(); LEVELS[index].includes(operator); operator = this.operator()) {
      this.position += 1;
      left = { kind: 'call', name: operator, args: [left, this.level(index + 1)] };
    }
    return left;
  }

  private unary(): Expression {
    const operator = this.operator();
    if (operator !== '-' && operator !== '+' && operator !== '!') return this.power();
    this.position += 1;
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new FormulaError(`公式嵌套超过 ${MAX_DEPTH} 层`);
    const value = this.unary();
    this.depth -= 1;
    if (operator === '+') return value;
    return { kind: 'call', name: operator === '-' ? 'negate' : 'not', args: [value] };
  }

  /** Tighter than a leading minus: -x^2 is -(x^2). */
  private power(): Expression {
    const base = this.postfix();
    if (this.operator() !== '^') return base;
    this.position += 1;
    return { kind: 'call', name: '^', args: [base, this.unary()] };
  }

  private postfix(): Expression {
    let value = this.primary();
    while (this.accept('.')) value = { kind: 'member', object: value, name: this.name('小数点后面要写输出名').toLowerCase() };
    return value;
  }

  private primary(): Expression {
    const token = this.peek();
    if (token.type === 'number') {
      this.position += 1;
      return { kind: 'number', value: Number(token.text), whole: /^\d+$/.test(token.text) };
    }
    if (token.type === 'text') {
      this.position += 1;
      return { kind: 'text', value: token.text };
    }
    if (this.accept('(')) {
      const inner = this.expression();
      this.expect(')', '括号没有闭合');
      return inner;
    }
    const name = this.name(token.type === 'end' ? '公式不完整' : `不能从“${token.text}”开始`).toLowerCase();
    if (!this.accept('(')) return { kind: 'name', name };
    const args: Expression[] = [];
    if (!this.accept(')')) {
      do args.push(this.argument()); while (this.accept(','));
      this.expect(')', `${name}( 的括号没有闭合`);
    }
    return { kind: 'call', name, args };
  }

  private argument(): Expression {
    const [name, sign, value, after] = this.tokens.slice(this.position, this.position + 4);
    const named = name.type === 'name' && sign?.text === '=' && value?.type === 'number' && (after.text === ',' || after.text === ')') && !isField(name.text);
    if (!named) return this.expression();
    this.position += 3;
    return { kind: 'named', name: name.text.toLowerCase(), value: Number(value.text) };
  }

  private peek(): Token {
    return this.tokens[this.position];
  }

  /** The current token as a canonical operator, or '' when it is not one. */
  private operator(): string {
    const { type, text } = this.peek();
    if (type === 'name') return WORD_OPERATORS[text.toLowerCase()] ?? '';
    return type === 'mark' ? SAME[text] ?? text : '';
  }

  private accept(text: string): boolean {
    const token = this.peek();
    if (token.type !== 'mark' || token.text !== text) return false;
    this.position += 1;
    return true;
  }

  private expect(text: string, message: string): void {
    if (!this.accept(text)) this.fail(message);
  }

  private name(message: string): string {
    const token = this.peek();
    if (token.type !== 'name') this.fail(message);
    this.position += 1;
    return token.text;
  }

  private fail(message: string): never {
    const { text, at } = this.peek();
    throw new FormulaError(`公式第 ${at + 1} 个字符${text ? `“${text}”` : ''}处有误：${message}`);
  }
}

/** Full-width punctuation is accepted, because formulas are often pasted from Chinese pages. */
export function parseFormula(text: string): Statement[] {
  if (text.length > MAX_LENGTH) throw new FormulaError(`公式有 ${text.length} 个字符，最多 ${MAX_LENGTH} 个，请拆成几次计算`);
  const normalized = text.normalize('NFKC').replace(/[−–—×÷≥≤≠‘’“”]/g, sign => PLAIN[sign]);
  return new Parser(tokenize(normalized), normalized).program();
}
