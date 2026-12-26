/** What a factor is: one registry entry, whether written as a formula or as a function. */
import type { Series } from './kernels.js';

export const FAMILIES = {
  trend: '趋势', momentum: '动量', volatility: '波动', volume: '量价', statistic: '统计', cycle: '周期', price: '价格变换',
  pattern: 'K线形态', risk: '风险收益', composite: '综合', wq101: 'WorldQuant Alpha101', gtja191: '国泰君安 Alpha191', qlib158: 'Qlib Alpha158',
} as const;
export type Family = keyof typeof FAMILIES;

/**
 * How a value is shown. `price` is a level next to the quotes, `change` a difference of prices,
 * `percent` is already multiplied by 100, `score` runs from 0 to 100 or -100 to 100, `count` is a
 * whole number, `number` has no natural size.
 */
export type Unit = 'price' | 'change' | 'percent' | 'score' | 'ratio' | 'volume' | 'amount' | 'count' | 'number';

export interface Param {
  readonly name: string;
  readonly value: number;
  /** A number of bars, so whole and at least 1. */
  readonly whole: boolean;
}

export interface Output {
  readonly key: string;
  /** `{n}` is replaced by the parameter of that name. */
  readonly label: string;
  readonly unit: Unit;
}

export interface NativeFactor {
  /** Base fields it reads. */
  readonly fields: readonly string[];
  /** Bars needed before the values no longer depend on where the data starts. */
  history(params: readonly number[]): number;
  /** Uses bars after the one it labels, so the newest values can still change. */
  readonly repaints?: true;
  run(fields: Readonly<Record<string, Series>>, params: readonly number[]): Readonly<Record<string, Series>>;
}

export interface FactorDefinition {
  readonly id: string;
  readonly title: string;
  readonly aliases: readonly string[];
  readonly family: Family;
  readonly params: readonly Param[];
  readonly outputs: readonly Output[];
  readonly formula?: string;
  readonly native?: NativeFactor;
  /** Words for every bar, shown instead of the number where one instrument is listed. */
  text?(fields: Readonly<Record<string, Series>>): readonly string[];
  /** Sums up from the first bar inside, but takes a difference at the end, so the start does not show. */
  readonly settles?: true;
  /** Relation the parameters must satisfy, with the wording of the error. */
  readonly check?: { readonly test: (params: readonly number[]) => boolean; readonly message: string };
  /** How to read it, and where definitions differ. */
  readonly note: string;
}

/** Declarations keep to what differs between factors; this fills in the rest. */
export interface FactorDraft {
  readonly id: string;
  readonly title: string;
  readonly aliases?: string;
  /** "fast=12 slow=26 k=2.0": a decimal point marks a parameter that may be fractional. */
  readonly params?: string;
  readonly formula?: string;
  readonly native?: NativeFactor;
  /** "dif:MACD_DIF:price dea:MACD_DEA:price", or just ":price" for a single unnamed output. */
  readonly outputs?: string;
  readonly check?: FactorDefinition['check'];
  readonly settles?: true;
  readonly note: string;
}

function parseParams(text = ''): Param[] {
  return text.split(' ').filter(Boolean).map(item => {
    const [name, value] = item.split('=');
    return { name, value: Number(value), whole: !value.includes('.') };
  });
}

function parseOutputs(id: string, text = ''): Output[] {
  return (text || ':number').split(' ').map(item => {
    const [key, second, third] = item.split(':');
    const [label, unit] = third === undefined ? [undefined, second] : [second, third];
    return { key: key || 'value', label: label || (key || id).toUpperCase(), unit: unit as Unit };
  });
}

export function defineFactors(family: Family, drafts: readonly FactorDraft[]): FactorDefinition[] {
  return drafts.map(draft => ({
    ...draft,
    family,
    aliases: (draft.aliases ?? '').split(' ').filter(Boolean),
    params: parseParams(draft.params),
    outputs: parseOutputs(draft.id, draft.outputs),
  }));
}
