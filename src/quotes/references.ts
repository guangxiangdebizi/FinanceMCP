/** Mainland indices that formulas compare a stock with. */
import type { Series } from '../factors/kernels.js';
import { alignTo, type Fields } from './transform.js';

/** By the prefix of the field name. The Guotai Junan report measures against the CSI 500, everyone else against the CSI 300. */
const REFERENCES = [
  { prefix: 'index_', code: '000300.SH', label: '基准指数：沪深300' },
  { prefix: 'index500_', code: '000905.SH', label: '基准指数：中证500' },
] as const;

export interface IndexLevels {
  readonly times: readonly string[];
  readonly open: Series;
  readonly close: Series;
}

/**
 * Index levels on the stock's own trading days, so that a return across a halt spans the same days for
 * both. Without the index the formula says what it misses; the prices still stand.
 */
export async function referenceFields(
  wanted: ReadonlySet<string> | undefined, times: readonly string[], read: (code: string) => Promise<IndexLevels | undefined>,
): Promise<{ fields: Fields; notes: string[] }> {
  const parts = await Promise.all(REFERENCES.map(async ({ prefix, code, label }) => {
    const names = (['open', 'close'] as const).filter(name => wanted?.has(prefix + name));
    const levels = names.length > 0 ? await read(code).catch(() => undefined) : undefined;
    if (!levels) return { fields: {}, notes: [] };
    return { fields: Object.fromEntries(names.map(name => [prefix + name, alignTo(times, { times: levels.times, values: levels[name] })])), notes: [label] };
  }));
  return { fields: Object.assign({}, ...parts.map(part => part.fields)), notes: parts.flatMap(part => part.notes) };
}
