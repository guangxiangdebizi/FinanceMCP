/** Runs a compiled graph over one instrument or a whole universe. */
import { inOrder, type Node } from './compile.js';
import { FIELD_LABELS } from './fields.js';
import { empty, type Series } from './kernels.js';
import type { CrossOperator, TimeOperator } from './operators.js';
import { FormulaError } from './syntax.js';

export interface Instrument {
  readonly length: number;
  /** Undefined when the source does not have this data; it is never replaced by a guess. */
  field(name: string): Series | undefined;
}

/**
 * How the entries of a panel fit together. One security can appear several times, once for each stretch of
 * days with the same adjustment factor; `owner` says which security an entry belongs to and `from` where its
 * own stretch starts. Earlier bars of the entry only warm the operators up.
 */
export interface Calendar {
  readonly dates: number;
  /** A security can have execution prices but no usable signal bars. */
  readonly securities?: number;
  /** For every entry the date of each of its bars. */
  readonly rows: readonly Int32Array[];
  readonly owner: Int32Array;
  readonly from: Int32Array;
}

export interface Constituent {
  readonly code: string;
  readonly sector?: string;
  readonly industry?: string;
  readonly subindustry?: string;
  readonly weight?: number;
}

export const TRADING_STATES = ['active', 'unlisted', 'suspended', 'delisted', 'unknown'] as const;
export type TradingState = typeof TRADING_STATES[number];

/** Members are aligned to security indices, not adjustment stretches. -1 denotes unknown coverage. */
export interface Membership {
  readonly dates: readonly string[];
  readonly byDate: readonly number[];
  /** Independent of index inclusion: even removed securities can have an exit. */
  readonly trading?: readonly (readonly TradingState[])[];
  readonly snapshots: readonly {
    readonly effective: string;
    readonly published: string;
    readonly members: readonly (Constituent | null)[];
  }[];
}

export function memberAt(membership: Membership, which: number, date: number) {
  return membership.snapshots[membership.byDate[date]]?.members[which];
}

export function canTrade(membership: Membership | undefined, which: number, date: number): boolean {
  return !membership?.trading || membership.trading[which]?.[date] === 'active';
}

export function eligibleAt(membership: Membership, which: number, date: number) {
  return canTrade(membership, which, date) ? memberAt(membership, which, date) : undefined;
}

export function groupOf(member: Constituent, group: string) {
  if (group === 'industry' || group === 'sector' || group === 'subindustry') return member[group];
}

export interface Panel {
  readonly instruments: readonly Instrument[];
  /** Only a panel with a calendar can compare securities with each other. */
  readonly calendar?: Calendar;
  /** Group label of every security, by grouping name. */
  readonly groups?: Readonly<Record<string, readonly string[]>>;
  readonly membership?: Membership;
}

/** One series per instrument, or a number that is the same everywhere. */
type Value = number | readonly Series[];

const clean = (value: number) => (Number.isFinite(value) ? value : NaN);

function broadcast(value: Value, panel: Panel): readonly Series[] {
  if (typeof value !== 'number') return value;
  return panel.instruments.map(instrument => new Float64Array(instrument.length).fill(value));
}

/** Instruments share nothing, so the work can be interrupted after any of them. */
function* each<T>(panel: Panel, work: (which: number) => T): Generator<void, T[]> {
  const results: T[] = [];
  for (let which = 0; which < panel.instruments.length; which += 1) {
    results.push(work(which));
    yield;
  }
  return results;
}

function applyPoint(run: (values: readonly number[]) => number, inputs: readonly Value[], panel: Panel): Generator<void, Series[]> {
  return each(panel, which => {
    const instrument = panel.instruments[which];
    const result = new Float64Array(instrument.length);
    const sources = inputs.map(input => (typeof input === 'number' ? undefined : input[which]));
    const values = inputs.map(input => (typeof input === 'number' ? input : NaN));
    for (let index = 0; index < result.length; index += 1) {
      for (let slot = 0; slot < sources.length; slot += 1) {
        const source = sources[slot];
        if (source) values[slot] = source[index];
      }
      result[index] = clean(run(values));
    }
    return result;
  });
}

function applyDynamic(fn: NonNullable<TimeOperator['dynamic']>, x: Series, window: Series, name: string): Series {
  return x.map((_, index) => {
    const bars = Math.floor(window[index]);
    // delay(x, 3) reads the single value three bars back; the others read a window ending today.
    const [from, to] = name === 'delay' ? [index - bars, index - bars + 1] : [index - bars + 1, index + 1];
    return !(bars >= 0) || from < 0 || to <= from ? NaN : fn(x, from, to);
  });
}

function* applyCross(operator: CrossOperator, input: readonly Series[], numbers: readonly number[], panel: Panel, group?: string): Generator<void, Series[]> {
  const { calendar } = panel;
  if (!calendar) throw new FormulaError(`${operator.names[0]} 要和其他标的比较，单只标的算不出来`);
  const labels = group === undefined ? undefined : panel.groups?.[group];
  const { membership } = panel;
  if (operator.args.includes('g') && !labels && !membership) throw new FormulaError(`${operator.names[0]} 需要行业分类，当前股票池没有`);

  const { dates, rows, owner, from: own } = calendar;
  const each = (visit: (which: number, date: number, value: number) => void) => input.forEach((series, which) => {
    // A blank classification is missing metadata, not an industry shared by unrelated stocks.
    if (!membership && labels && !labels[owner[which]]?.trim()) return;
    const closes = membership && panel.instruments[which].field('close');
    for (let index = own[which]; index < series.length; index += 1) {
      if (!Number.isFinite(series[index])) continue;
      const date = rows[which][index];
      if (membership) {
        const member = eligibleAt(membership, owner[which], date);
        if (!member || !Number.isFinite(closes?.[index]) || (group && !groupOf(member, group))) continue;
      }
      visit(owner[which], date, series[index]);
    }
  });
  const starts = new Int32Array(dates + 1);
  each((_, date) => { starts[date + 1] += 1; });
  for (let date = 0; date < dates; date += 1) starts[date + 1] += starts[date];
  const next = starts.slice(0, -1);
  const [values, member] = [new Float64Array(starts[dates]), new Int32Array(starts[dates])];
  each((security, date, value) => {
    const slot = next[date]++;
    values[slot] = value;
    member[slot] = security;
  });

  // The result belongs to the security, whatever the prices of its entries were scaled to.
  const securities = owner.reduce((count, which) => Math.max(count, which + 1), 0);
  const results = Array.from({ length: securities }, () => empty(dates));
  for (let date = 0; date < dates; date += 1) {
    const [from, to] = [starts[date], starts[date + 1]];
    if (from === to) continue;
    const groups = group && membership
      ? Array.from(member.subarray(from, to), which => groupOf(memberAt(membership, which, date)!, group)!)
      : labels && Array.from(member.subarray(from, to), which => labels[which]);
    operator.run(values.slice(from, to), numbers, groups).forEach((value, offset) => {
      results[member[from + offset]][date] = clean(value);
    });
    yield;
  }
  return input.map((series, which) => series.map((_, index) => results[owner[which]][rows[which][index]]));
}

/** One row of dates per security, put together from the stretches its entries are responsible for. */
export function byDate(results: readonly Series[], { dates, rows, owner, from, securities }: Calendar): Series[] {
  const count = securities ?? owner.reduce((total, which) => Math.max(total, which + 1), 0);
  const table = Array.from({ length: count }, () => empty(dates));
  results.forEach((series, which) => {
    for (let index = from[which]; index < series.length; index += 1) table[owner[which]][rows[which][index]] = series[index];
  });
  return table;
}

function readField(name: string, panel: Panel): Series[] {
  return panel.instruments.map(instrument => {
    const series = instrument.field(name);
    if (!series) throw new FormulaError(`需要${FIELD_LABELS[name] ?? name}，当前数据源没有这项数据`);
    return series;
  });
}

/**
 * Pauses after every instrument and every date, so a caller with a big universe can let other work run in between.
 * A value is dropped as soon as nothing needs it any more.
 */
export function* steps(outputs: readonly Node[], panel: Panel): Generator<void, readonly (readonly Series[])[]> {
  const order = inOrder(outputs);
  const lastUse = new Map<Node, number>();
  order.forEach((node, index) => {
    if (node.kind !== 'apply' && node.kind !== 'native') return;
    node.inputs.forEach(input => lastUse.set(input, index));
    if (node.kind === 'apply' && node.window) lastUse.set(node.window, index);
  });
  outputs.forEach(node => lastUse.set(node, order.length));
  const expiring: Node[][] = Array.from({ length: order.length + 1 }, () => []);
  lastUse.forEach((index, node) => expiring[index].push(node));

  const values = new Map<Node, Value>();
  const natives = new Map<string, readonly Readonly<Record<string, Series>>[]>();
  const get = (node: Node): Value => values.get(node)!;

  const compute = function* (node: Node): Generator<void, Value> {
    switch (node.kind) {
      case 'constant': return node.value;
      case 'field': return readField(node.name, panel);
      case 'native': {
        // All outputs of one indicator come from a single run.
        const run = node.key.slice(0, node.key.lastIndexOf('.'));
        if (!natives.has(run)) {
          const inputs = node.inputs.map(input => broadcast(get(input), panel));
          natives.set(run, yield* each(panel, which => node.factor.native!.run(
            Object.fromEntries(node.factor.native!.fields.map((field, slot) => [field, inputs[slot][which]])), node.params,
          )));
        }
        return natives.get(run)!.map(result => result[node.output].map(clean));
      }
      case 'apply': {
        const { operator, inputs, numbers } = node;
        if (operator.scope === 'point') return yield* applyPoint(operator.run, inputs.map(get), panel);
        const series = inputs.map(input => broadcast(get(input), panel));
        if (operator.scope === 'cross') return yield* applyCross(operator, series[0], numbers, panel, node.group);
        if (node.window) {
          const window = broadcast(get(node.window), panel);
          return yield* each(panel, which => applyDynamic(operator.dynamic!, series[0][which], window[which], operator.names[0]));
        }
        return yield* each(panel, which => operator.run(series.map(item => item[which]), numbers).map(clean));
      }
    }
  };

  for (let index = 0; index < order.length; index += 1) {
    values.set(order[index], yield* compute(order[index]));
    expiring[index].forEach(node => values.delete(node));
    yield;
  }
  return outputs.map(node => broadcast(get(node), panel));
}

export function evaluate(outputs: readonly Node[], panel: Panel): readonly (readonly Series[])[] {
  const run = steps(outputs, panel);
  for (;;) {
    const { done, value } = run.next();
    if (done) return value;
  }
}

/** Longest stretch a big computation may hold the event loop; an HTTP server answers others in between. */
const SLICE_MS = 20;

export async function evaluateAsync(outputs: readonly Node[], panel: Panel): Promise<readonly (readonly Series[])[]> {
  const run = steps(outputs, panel);
  let started = performance.now();
  for (;;) {
    const { done, value } = run.next();
    if (done) return value;
    if (performance.now() - started > SLICE_MS) {
      await new Promise(resolve => setImmediate(resolve));
      started = performance.now();
    }
  }
}
