import { parseNumber } from '../../utils/units.js';

export const MISSING = 'N/A';

/** The upstream value as it is, with an optional unit. A missing value is N/A, never "null%" or 0. */
export function shown(value: unknown, unit = ''): string {
  return value === null || value === undefined || value === '' ? MISSING : `${value}${unit}`;
}

/** Sum of the values that exist; undefined when none does. */
export function sumOf(values: readonly unknown[]): number | undefined {
  const numbers = values.map(parseNumber).filter(value => value !== undefined);
  return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) : undefined;
}

/** Sum of all values; undefined as soon as one is missing, because the rest would pass for the total. */
export function totalOf(values: readonly unknown[]): number | undefined {
  return values.some(value => parseNumber(value) === undefined) ? undefined : sumOf(values);
}
