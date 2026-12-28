/** Offline by default. Only "run" invokes a trusted, explicitly named local adapter. */
import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { attemptSchema, checkAttempt, compare, readSuite, validateHeader } from './eval-research-score.mjs';

const read = path => readFileSync(path === '-' ? 0 : path, 'utf8');
const usage = 'schema | manifest SUITE | compare SUITE BASE CANDIDATE | run SUITE OUTPUT --model NAME --commit SHA --runner FILE.mjs --timeout-ms N';

export function attempt(task, identity, runner, timeout) {
  const { id, turns } = task;
  const start = performance.now();
  const child = spawnSync(process.execPath, [runner, '--eval-attempt'], {
    shell: false, windowsHide: true, timeout, killSignal: 'SIGKILL', encoding: 'utf8',
    env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
    input: JSON.stringify({ ...identity, id, turns }),
  });
  const elapsed_ms = performance.now() - start;
  const failed = failure => ({ id, elapsed_ms, failure, answer: null, calls: [] });
  if (child.error || child.status !== 0) return failed(child.error?.code ?? 'runner_exit');
  try {
    const { answer, calls, input_tokens, output_tokens, cost_usd, failure } = JSON.parse(child.stdout);
    const row = { id, elapsed_ms, answer: failure ? null : answer ?? null, calls: calls ?? (failure ? [] : undefined),
      input_tokens, output_tokens, cost_usd, ...(failure && { failure: 'runner_failure' }) };
    checkAttempt(task, row);
    return row;
  } catch {
    return failed('invalid_runner_output');
  }
}

function main() {
  const { positionals: [mode, path, file, other, ...extra], values } = parseArgs({
    options: Object.fromEntries(['runner', 'timeout-ms', 'commit', 'model'].map(k => [k, { type: 'string' }])),
    allowPositionals: true,
  });
  if (mode === 'schema' && !path && !Object.keys(values).length) return attemptSchema();
  if (!path || extra.length || (mode !== 'run' && Object.keys(values).length)) throw Error(usage);
  const suite = readSuite(read(path));
  if (mode === 'manifest' && !file) return { ...suite.manifest, tasks: suite.tasks.length };
  if (mode === 'compare' && other) return compare(suite, read(file), read(other));
  if (mode !== 'run' || !file || other || !values.runner) throw Error(usage);

  const header = { ...suite.manifest, model: values.model, commit: values.commit };
  const identity = validateHeader(suite.manifest, header);
  const runner = realpathSync(values.runner), timeout = Number(values['timeout-ms']);
  if (!runner.endsWith('.mjs') || !Number.isSafeInteger(timeout) || timeout < 1) throw Error(usage);
  const fd = openSync(file, 'wx', 0o600); // Do not repeat an existing run or overwrite evidence.
  let failures = 0;
  const append = row => writeFileSync(fd, JSON.stringify(row) + '\n');
  try {
    append(header);
    for (const task of suite.tasks) {
      const row = attempt(task, identity, runner, timeout);
      if (row.failure) failures++;
      append(row);
    }
  } finally {
    closeSync(fd);
  }
  if (failures) process.exitCode = 1;
  return { ...header, tasks: suite.tasks.length, runnerFailures: failures };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(JSON.stringify(main(), null, 2));
  } catch (error) {
    // A parse error can include question text or private provider output.
    console.error(error instanceof SyntaxError ? 'Invalid JSON or JSONL' : error.message);
    process.exitCode = 1;
  }
}
