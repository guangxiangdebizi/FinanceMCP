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

export interface Panel {
  readonly instruments: readonly Instrument[];
  /** Number of dates on the shared calendar, and for every instrument the date of each of its bars. */
  readonly calendar?: { readonly dates: number; readonly rows: readonly Int32Array[] };
  /** Group label of every instrument, by grouping name. */
  readonly groups?: Readonly<Record<string, readonly string[]>>;
}

/** One series per instrument, or a number that is the same everywhere. */
type Value = number | readonly Series[];

const clean = (value: number) => (Number.isFinite(value) ? value : NaN);

function broadcast(value: Value, panel: Panel): readonly Series[] {
  if (typeof value !== 'number') return value;
  return panel.instruments.map(instrument => new Float64Array(instrument.length).fill(value));
}

function applyPoint(run: (values: readonly number[]) => number, inputs: readonly Value[], panel: Panel): Series[] {
  return panel.instruments.map((instrument, which) => {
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

function applyCross(operator: CrossOperator, input: readonly Series[], numbers: readonly number[], panel: Panel, group?: string): Series[] {
  const { calendar } = panel;
  if (!calendar) throw new FormulaError(`${operator.names[0]} 要和其他标的比较，单只标的算不出来`);
  const labels = group === undefined ? undefined : panel.groups?.[group];
  const starts = new Int32Array(calendar.dates + 1);
  input.forEach((series, which) => series.forEach((value, index) => {
    if (Number.isFinite(value)) starts[calendar.rows[which][index] + 1] += 1;
  }));
  for (let date = 0; date < calendar.dates; date += 1) starts[date + 1] += starts[date];

  const next = starts.slice(0, -1);
  const [values, owner, position] = [new Float64Array(starts[calendar.dates]), new Int32Array(starts[calendar.dates]), new Int32Array(starts[calendar.dates])];
  input.forEach((series, which) => series.forEach((value, index) => {
    if (!Number.isFinite(value)) return;
    const slot = next[calendar.rows[which][index]]++;
    values[slot] = value;
    owner[slot] = which;
    position[slot] = index;
  }));

  const result = input.map(series => empty(series.length));
  for (let date = 0; date < calendar.dates; date += 1) {
    const [from, to] = [starts[date], starts[date + 1]];
    if (from === to) continue;
    // Without industry data the whole universe is one group; the caller is told.
    const groups = operator.args.includes('g')
      ? Array.from(owner.subarray(from, to), which => labels?.[which] ?? '')
      : undefined;
    operator.run(values.slice(from, to), numbers, groups).forEach((value, offset) => {
      result[owner[from + offset]][position[from + offset]] = clean(value);
    });
  }
  return result;
}

function readField(name: string, panel: Panel): Series[] {
  return panel.instruments.map(instrument => {
    const series = instrument.field(name);
    if (!series) throw new FormulaError(`需要${FIELD_LABELS[name] ?? name}，当前数据源没有这项数据`);
    return series;
  });
}

/**
 * One step per node, so a caller with a big universe can let other work run in between.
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

  const compute = (node: Node): Value => {
    switch (node.kind) {
      case 'constant': return node.value;
      case 'field': return readField(node.name, panel);
      case 'native': {
        // All outputs of one indicator come from a single run.
        const run = node.key.slice(0, node.key.lastIndexOf('.'));
        if (!natives.has(run)) {
          const inputs = node.inputs.map(input => broadcast(get(input), panel));
          natives.set(run, panel.instruments.map((_, which) => node.factor.native!.run(
            Object.fromEntries(node.factor.native!.fields.map((field, slot) => [field, inputs[slot][which]])), node.params,
          )));
        }
        return natives.get(run)!.map(result => result[node.output].map(clean));
      }
      case 'apply': {
        const { operator, inputs, numbers } = node;
        if (operator.scope === 'point') return applyPoint(operator.run, inputs.map(get), panel);
        const series = inputs.map(input => broadcast(get(input), panel));
        if (operator.scope === 'cross') return applyCross(operator, series[0], numbers, panel, node.group);
        if (node.window) {
          const window = broadcast(get(node.window), panel);
          return series[0].map((x, which) => applyDynamic(operator.dynamic!, x, window[which], operator.names[0]));
        }
        return panel.instruments.map((_, which) => operator.run(series.map(item => item[which]), numbers).map(clean));
      }
    }
  };

  for (let index = 0; index < order.length; index += 1) {
    values.set(order[index], compute(order[index]));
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
