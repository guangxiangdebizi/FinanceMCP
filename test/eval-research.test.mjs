import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { attempt } from '../scripts/eval-research.mjs';
import { compare, readSuite } from '../scripts/eval-research-score.mjs';

// Isolated scorer unit cases, not model outputs or a benchmark.
const as_of = '2024-02-22';
const fact = { status: 'data', value: 11.93, unit: 'USD/shares', basis: 'as-filed', as_of };
const task = { id: 'earnings', kind: 'single_tool', turns: ['Read historical EPS'], expected: { ...fact, sources: ['sec', 'mirror'] } };
const call = { tool: 'data_api_call', arguments: { name: 'secedgar.financial_concept' }, ref: 'r1', turn: 1, status: 'data', source: 'sec', as_of };
const row = { id: task.id, calls: [call], answer: { ...fact, source: 'sec', ref: 'r1' } };
const identity = { model: 'trace-test', commit: '4d74872' };
const suiteOf = (...tasks) => readSuite(JSON.stringify({ split: 'dev', tasks }));
const run = (suite, ...rows) => [{ ...suite.manifest, ...identity }, ...rows].map(x => JSON.stringify(x)).join('\n');
const check = (item, attempt) => {
  const suite = suiteOf(item);
  return compare(suite, run(suite), run(suite, attempt)).candidate;
};

if (process.argv[2] === '--eval-attempt') {
  // Local contract probe: no model, network, credentials or grading information.
  const request = JSON.parse(readFileSync(0, 'utf8'));
  assert.deepEqual(request, { ...identity, id: request.id, turns: task.turns });
  assert.equal(process.env.EVAL_TEST_MARKER, undefined);
  console.log(JSON.stringify(request.id === 'partial'
    ? { calls: [call], answer: row.answer, input_tokens: 7, output_tokens: 3, failure: 'interrupted' }
    : { calls: [], answer: null }));
} else {
  test('only evidence-backed answers on the right scale, date, basis and source pass', () => {
    assert.equal(check(task, row).successRate, 1);
    assert.equal(check(task, { ...row, answer: { ...row.answer, source: 'mirror' }, calls: [{ ...call, source: 'mirror' }] }).successRate, 1);
    for (const changed of [{ value: '11.93' }, { value: 1.19 }, { unit: 'USD' }, { basis: 'adjusted' },
      { source: 'mirror' }, { ref: 'unknown' }, { as_of: '2025-02-27' }]) {
      assert.equal(check(task, { ...row, answer: { ...row.answer, ...changed } }).successRate, 0);
    }
    assert.equal(check(task, { ...row, calls: [] }).successRate, 0);
    for (const tool of ['data_api_search', 'data_api_describe']) {
      assert.equal(check(task, { ...row, calls: [{ ...call, tool }] }).outcomes.wrong_operation, 1);
    }
    assert.equal(check(task, { ...row, calls: [{ ...call, as_of: '2025-02-27' }] }).successRate, 0);
    assert.equal(check(task, { ...row, calls: [{ ...call, status: 'error' }] }).successRate, 0);
    assert.equal(check(task, { ...row, answer: { status: 'unsupported' } }).outcomes.missed_answer, 1);
    const rounded = { ...task, expected: { ...task.expected, tolerance: 0.005 } };
    assert.equal(check(rounded, { ...row, answer: { ...row.answer, value: 11.934 } }).successRate, 1);
  });

  test('unsupported, uncovered and confirmed empty are not interchangeable; silence is never success', () => {
    for (const status of ['unsupported', 'uncovered', 'no_records']) {
      const negative = { ...task, expected: { status, sources: ['sec'], as_of } };
      const refusal = { ...row, answer: { status, source: 'sec', ref: 'r1', as_of }, calls: [{ ...call, status }] };
      assert.equal(check(negative, refusal).successRate, 1);
      assert.equal(check(negative, row).outcomes.false_answer, 1);
      assert.equal(check(negative, { ...refusal, answer: { ...refusal.answer, value: 0 } }).outcomes.contradiction, 1);
      assert.equal(check(negative, { ...refusal, answer: { status: status === 'unsupported' ? 'no_records' : 'unsupported' } }).outcomes.wrong_status, 1);
      assert.equal(check(negative, { ...refusal, answer: null }).outcomes.no_response, 1);
      assert.equal(check(negative, { ...refusal, failure: 'timeout' }).outcomes.no_response, 1);
      assert.equal(check(negative, { ...refusal, answer: {} }).outcomes.malformed, 1);
    }
  });

  test('multi-tool answers must cite distinct completed operations, not retries or discovery', () => {
    const item = { ...task, kind: 'multi_tool' };
    const support = { ...call, ref: 'r0', arguments: { name: 'secedgar.filings' } };
    const answer = { ...row.answer, supporting_refs: ['r0'] };
    const score = first => check(item, { ...row, calls: [first, call], answer });
    assert.equal(check(item, row).outcomes.wrong_tool_chain, 1);
    assert.equal(score(support).successRate, 1);
    assert.equal(score({ ...support, tool: 'company_performance' }).successRate, 1);
    for (const edit of [{ arguments: call.arguments }, { status: 'error' }, { tool: 'data_api_search' },
      { as_of: '2025-02-27' }, { as_of: undefined }, { ref: 'unrelated' }]) {
      assert.equal(score({ ...support, ...edit }).outcomes.wrong_tool_chain, 1);
    }
  });

  test('multi-turn answers require final-turn evidence but can reuse an earlier result', () => {
    const item = { ...task, kind: 'multi_turn', turns: ['Look up EPS', 'Restate the original figure'] };
    for (const turn of [undefined, 1, 3, '2']) {
      assert.equal(check(item, { ...row, answer: { ...row.answer, turn } }).outcomes.wrong_turn, 1);
    }
    assert.equal(check(item, { ...row, answer: { ...row.answer, turn: 2 } }).successRate, 1);
  });

  test('fallback needs a failed different source before the cited call', () => {
    const fallback = { ...task, kind: 'fallback', expected: { ...task.expected, primary: 'other' } };
    const failed = { ...call, source: 'other', status: 'error', ref: 'other' };
    assert.equal(check(fallback, { ...row, calls: [failed, call] }).successRate, 1);
    assert.equal(check(fallback, { ...row, calls: [call, failed] }).outcomes.wrong_fallback, 1);
    assert.equal(check(fallback, { ...row, calls: [{ ...failed, source: 'sec' }, call] }).successRate, 0);
    assert.equal(check(fallback, { ...row, calls: [{ ...failed, source: 'unrelated' }, call] }).successRate, 0);
    for (const edit of [{ tool: 'data_api_search' }, { tool: 'stock_data' }, { arguments: { name: 'secedgar.filings' } }]) {
      assert.equal(check(fallback, { ...row, calls: [{ ...failed, ...edit }, call] }).outcomes.wrong_fallback, 1);
    }
  });

  test('pair by id on the full suite; usage has its own denominators, and paired intervals respect clusters', () => {
    const tasks = Array.from({ length: 100 }, (_, i) => ({ ...task, id: String(i), cluster: String(i % 25) }));
    const suite = suiteOf(...tasks);
    const base = run(suite, { ...row, id: '0' }, { ...row, id: '1' });
    const candidate = run(suite, { ...row, id: '3', elapsed_ms: 41, input_tokens: 55, output_tokens: 3, cost_usd: 0 },
      { ...row, id: '1' }, { ...row, id: '2' }, { ...row, id: '4', calls: [{ ...call, status: 'invalid_input' }], answer: null });
    const result = compare(suite, base, candidate);
    assert.equal(result.scorer, 'evidence-chain/v3');
    const { paired, candidate: after } = result;
    assert.deepEqual([paired.wins, paired.losses, paired.ties, paired.delta, paired.clusters], [2, 1, 97, 0.01, 25]);
    assert.ok(Math.abs(paired.hoeffding95[0] - (0.01 - Math.sqrt(2 * Math.log(40) / 25))) < 1e-12);
    assert.deepEqual(paired, result.byKind.single_tool);
    assert.deepEqual(compare(suite, base, candidate), result);
    assert.deepEqual([after.successRate, after.missing, after.outcomes.no_response, after.firstParametersAccepted], [0.03, 96, 97, 3]);
    assert.deepEqual(after.usage.total_tokens, { measured: 1, total: 58, mean: 58 });
    assert.equal(after.usage.cost_usd.total, 0);
    assert.equal(result.base.usage.cost_usd.total, null);
    assert.equal(JSON.stringify(result).includes(task.turns[0]), false);
  });

  test('reject label drift, duplicate traces, invalid dates and uncheckable usage', () => {
    const suite = suiteOf(task);
    const base = run(suite, row);
    assert.throws(() => suiteOf(task, task), /duplicate/);
    assert.throws(() => suiteOf({ ...task, expected: { ...task.expected, as_of: '2024-02-31' } }), /Invalid/);
    assert.throws(() => compare(suite, base, base.replace('"dev"', '"blind"')), /Different suite/);
    assert.throws(() => compare(suite, base, run(suiteOf({ ...task, turns: ['changed'] }), row)), /Different suite/);
    assert.throws(() => compare(suite, base, run(suite, row, row)), /duplicate/);
    assert.throws(() => check(task, { ...row, calls: [call, call] }), /duplicate reference/);
    assert.throws(() => check(task, { ...row, input_tokens: -1 }), /usage/);
    assert.throws(() => check(task, { ...row, calls: [{ ...call, turn: 2 }] }), /Invalid call/);
  });

  test('CLI manifest exposes no prompts; an explicit local adapter receives no labels or inherited marker', t => {
    const script = fileURLToPath(new URL('../scripts/eval-research.mjs', import.meta.url));
    const manifest = spawnSync(process.execPath, [script, 'manifest', '-'], {
      input: JSON.stringify({ split: 'dev', tasks: [task] }), encoding: 'utf8', windowsHide: true,
    });
    assert.equal(manifest.status, 0, manifest.stderr);
    assert.deepEqual(JSON.parse(manifest.stdout), { ...suiteOf(task).manifest, tasks: 1 });
    const previous = process.env.EVAL_TEST_MARKER;
    t.after(() => { if (previous === undefined) delete process.env.EVAL_TEST_MARKER; else process.env.EVAL_TEST_MARKER = previous; });
    process.env.EVAL_TEST_MARKER = 'not-for-adapters';
    const result = attempt(task, identity, fileURLToPath(import.meta.url), 15_000);
    assert.equal(result.failure, undefined);
    assert.equal(result.answer, null);
    assert.deepEqual(result.calls, []);
    assert.equal(check(task, result).successRate, 0);
    const partial = { ...task, id: 'partial' };
    const interrupted = attempt(partial, identity, fileURLToPath(import.meta.url), 15_000);
    assert.equal(interrupted.answer, null);
    assert.equal(interrupted.failure, 'runner_failure');
    assert.deepEqual(interrupted.calls, [call]);
    const stats = check(partial, interrupted);
    assert.equal(stats.successRate, 0);
    assert.equal(stats.usage.calls.total, 1);
    assert.equal(stats.usage.total_tokens.total, 10);
  });
}
