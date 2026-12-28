#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { appendHistory, replayHistory } from './archive/history.js';
import { replay } from './financial/replay.js';
import { snapshotSchema } from './financial/schema.js';
import { validateAgainstSchema } from './utils/jsonSchemaLite.js';

const format = 'statement-archive/v1';
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const usage = [
  'finance-snapshot freeze --input request.json --scope LABEL --allow-retention --out NEW_FILE',
  'finance-snapshot verify --input ARCHIVE --scope LABEL --sha256 FILE_HASH',
  'finance-snapshot append --scope LABEL --input BATCH --allow-retention [--init | --sha256 PREVIOUS_HEAD]',
  'finance-snapshot replay --scope LABEL [--as-of DAY] [--observed-by DAY] [--sha256 HEAD_HASH]',
].join('\n');

function checked(value: unknown) {
  if (validateAgainstSchema(value, snapshotSchema).length) throw new Error('Invalid snapshot request');
  const result = replay(value as Parameters<typeof replay>[0]);
  if (result.unknown || result.manifest.replayability !== 'supplied_rows_only') {
    throw new Error('Cannot freeze undated, unavailable, reference-only or empty evidence');
  }
  return result;
}

async function main() {
  const { positionals, values } = parseArgs({
    options: {
      scope: { type: 'string' }, input: { type: 'string' }, out: { type: 'string' },
      sha256: { type: 'string' }, 'allow-retention': { type: 'boolean' },
      'as-of': { type: 'string' }, 'observed-by': { type: 'string' }, init: { type: 'boolean' },
    },
    allowPositionals: true,
  });
  const [mode] = positionals;
  const { scope, input, out, sha256 } = values;
  if (positionals.length !== 1 || !scope?.trim()) throw new Error(usage);
  if (mode === 'replay') {
    if (input !== undefined || out !== undefined || values.init || values['allow-retention']
        || (sha256 !== undefined && !/^[a-f0-9]{64}$/i.test(sha256))) throw new Error(usage);
    return replayHistory(scope, values['as-of'], values['observed-by'], sha256?.toLowerCase());
  }
  if (!input || values['as-of'] !== undefined || values['observed-by'] !== undefined) throw new Error(usage);
  if (mode === 'append' && values['allow-retention'] && out === undefined) {
    if (sha256 !== undefined && (values.init || !/^[a-f0-9]{64}$/i.test(sha256))) throw new Error(usage);
    return appendHistory(scope, JSON.parse(await readFile(input, 'utf8')), !!values.init, sha256?.toLowerCase());
  }
  if (values.init) throw new Error(usage);
  if (mode === 'freeze' && out && values['allow-retention'] && !sha256) {
    const request = JSON.parse(await readFile(input, 'utf8'));
    const { id, rows } = checked(request);
    // Retain only the selected evidence, never later or superseded inputs.
    const frozen = { ...request, records: rows.map(row => row.fact), expected_snapshot_id: id };
    checked(frozen);
    const bytes = Buffer.from(JSON.stringify({ format, scope, request: frozen }) + '\n');
    await writeFile(out, bytes, { flag: 'wx', mode: 0o600 });
    return { snapshot_id: id, sha256: digest(bytes), selected: rows.length };
  }
  if (mode === 'verify' && sha256 && !out && !values['allow-retention']) {
    const bytes = await readFile(input);
    if (digest(bytes) !== sha256.toLowerCase()) throw new Error('Archive file hash mismatch');
    const archive = JSON.parse(bytes.toString('utf8'));
    if (archive?.format !== format || archive.scope !== scope || !archive.request?.expected_snapshot_id) {
      throw new Error('Archive format or scope mismatch');
    }
    const { id, rows } = checked(archive.request);
    return { snapshot_id: id, sha256: digest(bytes), selected: rows.length };
  }
  throw new Error(usage);
}

try {
  console.log(JSON.stringify(await main()));
} catch (error) {
  const code = (error as NodeJS.ErrnoException)?.code;
  // Never echo input text, paths, provider output or command-line values.
  console.error(code === 'EEXIST' ? 'Archive already exists; choose a new path'
    : code ? 'Archive operation failed: ' + code
      : error instanceof SyntaxError ? 'Invalid JSON' : error instanceof Error ? error.message : usage);
  process.exitCode = 1;
}
