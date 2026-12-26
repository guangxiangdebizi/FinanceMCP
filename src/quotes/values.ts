import { createHash } from 'node:crypto';
import { endianness } from 'node:os';
import { fieldsOf, type Node } from '../factors/compile.js';
import { evaluateAsync, type Panel } from '../factors/evaluate.js';
import type { Series } from '../factors/kernels.js';
import { currentStore } from './store.js';

// Change the namespace whenever native functions or operator semantics change.
const ENGINE = 'factors:5.2.0:2:' + endianness();

/** Hash the evaluator's actual inputs, after adjustments and history slicing. */
function fingerprint(nodes: readonly Node[], { instruments, groups, calendar }: Panel): string {
  const fields = [...fieldsOf(nodes)].sort();
  const hash = createHash('sha256');
  hash.update(JSON.stringify([nodes.map(node => node.key), fields, groups, calendar?.dates, instruments.length]));
  const vector = (row?: Int32Array | Series) => {
    hash.update(String(row?.length ?? -1) + ':');
    if (row) hash.update(row);
  };
  if (calendar) {
    vector(calendar.owner);
    vector(calendar.from);
    calendar.rows.forEach(vector);
  }
  for (const instrument of instruments) {
    hash.update(String(instrument.length) + ':');
    for (const name of fields) vector(instrument.field(name));
  }
  return ENGINE + ':' + hash.digest('hex');
}

type Matrix = readonly (readonly Series[])[];

// JSON numbers would turn NaN into null (and then into zero on reload).
function decode(data: unknown, count: number, { instruments }: Panel): Matrix | undefined {
  if (!Array.isArray(data) || data.length !== count) return;
  const result: Series[][] = [];
  for (const column of data) {
    if (!Array.isArray(column) || column.length !== instruments.length) return;
    const rows: Series[] = [];
    for (const [index, item] of column.entries()) {
      if (typeof item !== 'string') return;
      const bytes = Buffer.from(item, 'base64');
      if (bytes.length !== instruments[index].length * Float64Array.BYTES_PER_ELEMENT) return;
      rows.push(new Float64Array(bytes.buffer, bytes.byteOffset, instruments[index].length));
    }
    result.push(rows);
  }
  return result;
}

export async function cachedValues(nodes: readonly Node[], panel: Panel): Promise<Matrix> {
  const store = currentStore();
  if (!store || !nodes.length) return evaluateAsync(nodes, panel);
  const key = fingerprint(nodes, panel);
  const cached = await store.read(key);
  const hit = cached && decode(cached.value, nodes.length, panel);
  if (hit) return hit;
  const values = await evaluateAsync(nodes, panel);
  await store.write(key, values.map(column => column.map(row =>
    Buffer.from(row.buffer, row.byteOffset, row.byteLength).toString('base64'))));
  return values;
}
