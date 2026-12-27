/**
 * The only place where a figure changes its unit. Callers name both units, so a
 * wrong factor cannot hide in a bare "/ 10000", and crossing dimensions throws.
 * Currencies are not convertible: "万元" here means "ten thousand of the same currency".
 * "手" is missing on purpose, because its size depends on the contract.
 */
const UNITS = {
  元: { dimension: 'money', factor: 1 },
  千元: { dimension: 'money', factor: 1e3 },
  万元: { dimension: 'money', factor: 1e4 },
  百万元: { dimension: 'money', factor: 1e6 },
  亿元: { dimension: 'money', factor: 1e8 },
  十亿元: { dimension: 'money', factor: 1e9 },
  万亿元: { dimension: 'money', factor: 1e12 },
  股: { dimension: 'shares', factor: 1 },
  千股: { dimension: 'shares', factor: 1e3 },
  万股: { dimension: 'shares', factor: 1e4 },
  百万股: { dimension: 'shares', factor: 1e6 },
  亿股: { dimension: 'shares', factor: 1e8 },
  十亿股: { dimension: 'shares', factor: 1e9 },
  小数: { dimension: 'ratio', factor: 1 },
  '%': { dimension: 'ratio', factor: 1e-2 },
  基点: { dimension: 'ratio', factor: 1e-4 },
  毫秒: { dimension: 'time', factor: 1 },
  秒: { dimension: 'time', factor: 1e3 },
  天: { dimension: 'time', factor: 86_400_000 },
} as const;

export type Unit = keyof typeof UNITS;

/** Currency stays a separate field. Keep the input decimal exact, even above MAX_SAFE_INTEGER. */
export const STATEMENT_UNITS = ['元', '千元', '万元', '百万元', '亿元', '十亿元', '万亿元', '元/股', '股', '千股', '万股', '百万股', '亿股', '十亿股', '小数', '%', '基点'] as const;
export type StatementUnit = typeof STATEMENT_UNITS[number];

export function statementScale(unit: StatementUnit): { base: StatementUnit; exponent: number; monetary: boolean } {
  if (!STATEMENT_UNITS.includes(unit)) throw new RangeError('不支持该财务单位');
  if (unit === '元/股') return { base: '元/股', exponent: 0, monetary: true };
  const { dimension, factor } = UNITS[unit];
  const base = dimension === 'money' ? '元' : dimension === 'shares' ? '股' : '小数';
  return { base, exponent: Math.round(Math.log10(factor)), monetary: dimension === 'money' };
}

/** Plain decimal text avoids rounding through binary doubles and unbounded exponent expansion. */
export function statementDecimal(raw: string, from: StatementUnit, to: StatementUnit): string {
  const source = statementScale(from);
  const target = statementScale(to);
  if (source.base !== target.base) throw new RangeError('财务数据量纲不一致');
  if (typeof raw !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(raw)) throw new RangeError('财务数据应为十进制文本，不接受科学计数或千分位');
  const [whole, fraction = ''] = raw.replace(/^-/, '').split('.');
  const digits = whole + fraction;
  const point = whole.length + source.exponent - target.exponent;
  const integer = (point <= 0 ? '0' : digits.slice(0, point).padEnd(point, '0')).replace(/^0+(?=\d)/, '');
  const decimal = (point <= 0 ? '0'.repeat(-point) + digits : digits.slice(point)).replace(/0+$/, '');
  const value = decimal ? integer + '.' + decimal : integer;
  return value === '0' || !raw.startsWith('-') ? value : '-' + value;
}

/** ERC-20 uint256 atomic units to a decimal token amount, with no floating-point round trip. */
export function tokenAmountFromAtoms(atoms: unknown, decimals: number): string | undefined {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new RangeError('Token decimals must fit uint8');
  if (typeof atoms !== 'string' || !/^\d{1,78}$/.test(atoms)) return undefined;
  const value = BigInt(atoms);
  if (value >= 2n ** 256n) return undefined;
  const digits = value.toString().padStart(decimals + 1, '0');
  return decimals === 0 ? digits : digits.slice(0, -decimals) + '.' + digits.slice(-decimals);
}

/**
 * Drops binary noise such as 700.0000000000001 without touching real digits. 13
 * significant digits do that for ordinary figures, but would cut whole yuan off
 * amounts in the trillions, so large figures are kept to the cent instead.
 */
export function dropNoise(value: number): number {
  return Math.abs(value) >= 1e11 ? Number(value.toFixed(2)) : Number(value.toPrecision(13));
}

export function convertUnit(value: number, from: Unit, to: Unit): number {
  const [source, target] = [UNITS[from], UNITS[to]];
  if (!source || !target) throw new Error(`未知单位: ${source ? to : from}`);
  if (source.dimension !== target.dimension) throw new Error(`单位不能互换: ${from} → ${to}`);
  if (source.factor === target.factor) return value;
  // Dividing by an exact power of ten is correctly rounded; multiplying by 1e-4 is not.
  const ratio = source.factor / target.factor;
  const converted = ratio >= 1 ? value * Math.round(ratio) : value / Math.round(1 / ratio);
  return dropNoise(converted);
}

/** Upstream numbers often arrive as strings. Anything unusable is undefined, never 0. */
export function parseNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
