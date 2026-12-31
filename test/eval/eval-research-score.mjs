/** Paired L2 evaluation. Only the scorer sees the expected answers. */
import { createHash } from 'node:crypto';

const kinds = ['single_tool', 'multi_tool', 'multi_turn', 'fallback'];
const statuses = ['data', 'unsupported', 'uncovered', 'no_records'];
const callStatuses = [...statuses, 'invalid_input', 'error'];
const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string' && x.trim().length > 0;
const strings = x => Array.isArray(x) && x.length > 0 && x.every(text);
const nonnegative = x => Number.isFinite(x) && x >= 0;
const day = x => typeof x === 'string' && /^(?!0000)\d{4}-\d\d-\d\d$/.test(x)
  && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
const dimensions = ['value', 'unit', 'basis', 'source', 'as_of'];
const schema = 'research-eval/v1';

/** One external JSONL attempt. Missing or malformed answers are still scored as failures. */
export function attemptSchema() {
  const string = { type: 'string', pattern: '\\S' };
  const date = { type: 'string', format: 'date' };
  const counter = { type: ['integer', 'null'], minimum: 0 };
  const amount = { type: ['number', 'null'], minimum: 0 };
  const source = { source: string, ref: string, as_of: date };
  const labels = ['status', 'source', 'ref', 'as_of'];
  const evidence = {
    ...source, turn: { type: 'integer', minimum: 1 },
    supporting_refs: { type: 'array', items: string, uniqueItems: true },
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema', title: schema, type: 'object',
    required: ['id', 'calls', 'answer'],
    properties: {
      id: string, failure: string, input_tokens: counter, output_tokens: counter, elapsed_ms: amount, cost_usd: amount,
      calls: { type: 'array', items: {
        type: 'object', required: ['tool', 'arguments', 'source', 'ref', 'turn', 'status'],
        properties: { ...source, tool: string, arguments: { type: 'object' }, turn: { type: 'integer', minimum: 1 }, status: { enum: callStatuses } },
      } },
      answer: { oneOf: [
        { type: 'null' },
        { type: 'object', required: [...labels, 'value', 'unit', 'basis'],
          properties: { ...evidence, status: { const: 'data' }, value: { type: 'number' }, unit: string, basis: string } },
        { type: 'object', required: labels, properties: { ...evidence, status: { enum: statuses.slice(1) }, value: { type: 'null' } } },
      ] },
    },
  };
}

export function readSuite(raw) {
  const { split, tasks } = JSON.parse(raw);
  if (!['dev', 'blind'].includes(split) || !Array.isArray(tasks) || !tasks.length) throw Error('Expected a nonempty dev or blind suite');
  const ids = new Set();
  for (const [i, task] of tasks.entries()) {
    const { id, kind, turns, cluster, expected: gold } = task ?? {};
    if (!text(id) || ids.has(id) || !kinds.includes(kind) || !strings(turns)
      || (kind === 'multi_turn' && turns.length < 2) || (cluster !== undefined && !text(cluster))
      || !statuses.includes(gold?.status) || !strings(gold.sources) || !day(gold.as_of)
      || (kind === 'fallback' && !text(gold.primary))
      || (gold.status === 'data'
        ? !Number.isFinite(gold.value) || !text(gold.unit) || !text(gold.basis) || !nonnegative(gold.tolerance ?? 0)
        : ['value', 'unit', 'basis', 'tolerance'].some(key => key in gold))) {
      throw Error(`Invalid or duplicate task at index ${i}`);
    }
    ids.add(id);
  }
  return { tasks, manifest: { schema, split, sha256: createHash('sha256').update(raw).digest('hex') } };
}

export function validateHeader(manifest, header) {
  if (Object.keys(manifest).some(k => manifest[k] !== header?.[k])) throw Error('Different suite, split or schema');
  if (!text(header.model) || !text(header.commit) || !/^[a-f\d]{7,40}$/i.test(header.commit)) throw Error('Expected model name and git commit');
  return { model: header.model, commit: header.commit };
}

export function checkAttempt(task, row) {
  const { calls, elapsed_ms, input_tokens, output_tokens, cost_usd } = row;
  if (!Array.isArray(calls) || ![elapsed_ms, cost_usd].every(x => x == null || nonnegative(x))
    || ![input_tokens, output_tokens].every(x => x == null || (Number.isSafeInteger(x) && x >= 0))) {
    throw Error('Invalid trace or usage');
  }
  const refs = new Set();
  let turn = 1;
  for (const call of calls) {
    if (!text(call?.tool) || !object(call.arguments) || !text(call.source) || !callStatuses.includes(call.status)
      || !text(call.ref) || refs.has(call.ref) || (call.as_of != null && !day(call.as_of))
      || !Number.isInteger(call.turn) || call.turn < turn || call.turn > task.turns.length) {
      throw Error('Invalid call or duplicate reference');
    }
    refs.add(call.ref);
    turn = call.turn;
  }
}

// Count distinct result-producing operations, not retries or discovery calls.
function operation(call) {
  if (['data_api_search', 'data_api_describe'].includes(call.tool)) return;
  if (call.tool !== 'data_api_call') return call.tool;
  if (text(call.arguments.name)) return 'data_api_call:' + call.arguments.name.trim();
}

function multipleTools(calls, answer, cutoff) {
  const refs = answer.supporting_refs;
  if (!strings(refs) || new Set([answer.ref, ...refs]).size !== refs.length + 1) return false;
  const byRef = new Map(calls.map(call => [call.ref, call]));
  const operations = new Set();
  for (const ref of [answer.ref, ...refs]) {
    const call = byRef.get(ref);
    if (!call || !call.as_of || call.as_of > cutoff || (ref !== answer.ref && call.status !== 'data')) return false;
    const name = operation(call);
    if (!name) return false;
    operations.add(name);
  }
  return operations.size >= 2;
}

function score(task, row) {
  const { expected: gold, kind } = task;
  const { answer, calls } = row ?? {};
  if (!row || row.failure || answer == null) return { outcome: 'no_response' };
  if (!object(answer) || !statuses.includes(answer.status)) return { outcome: 'malformed' };
  if (answer.status !== 'data' && answer.value != null) return { outcome: 'contradiction' };
  if (answer.status !== gold.status) {
    if (gold.status === 'data') return { outcome: 'missed_answer' };
    return { outcome: answer.status === 'data' ? 'false_answer' : 'wrong_status' };
  }
  const cited = calls.findIndex(call => call.ref === answer.ref);
  const evidence = calls[cited];
  const checks = {
    source: gold.sources.includes(answer.source) && evidence?.source === answer.source && evidence.status === gold.status,
    as_of: gold.as_of === answer.as_of && evidence?.as_of === gold.as_of,
  };
  if (kind === 'multi_tool') checks.tool_chain = multipleTools(calls, answer, gold.as_of);
  // Reusing a result from an earlier turn is valid; the harness must attest
  // that the final answer was actually delivered after the last prompt.
  if (kind === 'multi_turn' || answer.turn !== undefined) checks.turn = answer.turn === task.turns.length;
  if (gold.status === 'data') {
    checks.operation = Boolean(evidence && operation(evidence));
    checks.value = Number.isFinite(answer.value) && Math.abs(answer.value - gold.value) <= (gold.tolerance ?? 0);
    checks.unit = answer.unit === gold.unit;
    checks.basis = answer.basis === gold.basis;
  }
  if (kind === 'fallback') {
    checks.fallback = calls.slice(0, Math.max(0, cited)).some(call =>
      call.source === gold.primary && call.source !== answer.source && call.as_of === gold.as_of
        && call.turn === evidence.turn && Boolean(operation(call)) && operation(call) === operation(evidence)
        && ['unsupported', 'uncovered', 'error'].includes(call.status));
  }
  const failed = Object.keys(checks).find(key => !checks[key]);
  return { checks, outcome: failed ? `wrong_${failed}` : 'correct' };
}

function measure(values) {
  const known = values.filter(Number.isFinite);
  const total = known.reduce((s, n) => s + n, 0);
  return { measured: known.length, total: known.length ? total : null, mean: known.length ? total / known.length : null };
}

function evaluate(suite, raw) {
  const [header, ...attempts] = raw.trim().split(/\r?\n/).map(line => JSON.parse(line));
  const identity = validateHeader(suite.manifest, header);
  const index = new Map(suite.tasks.map(task => [task.id, task]));
  const rows = new Map();
  for (const row of attempts) {
    if (!index.has(row?.id) || rows.has(row.id)) throw Error('Unknown or duplicate attempt');
    checkAttempt(index.get(row.id), row);
    rows.set(row.id, row);
  }
  const results = suite.tasks.map(task => score(task, rows.get(task.id)));
  const outcomes = {};
  for (const { outcome } of results) outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  const successes = results.map(r => Number(r.outcome === 'correct'));
  const positives = results.filter((_, i) => suite.tasks[i].expected.status === 'data');
  const summary = {
    ...identity, attempts: attempts.length, missing: results.length - attempts.length,
    successRate: (outcomes.correct ?? 0) / results.length, outcomes,
    firstParametersAccepted: attempts.filter(x => x.calls.length && statuses.includes(x.calls[0].status)).length,
    positiveTasks: positives.length,
    correctOnPositives: Object.fromEntries(dimensions.map(d => [d, positives.filter(r => r.checks?.[d]).length])),
    usage: {
      calls: measure(attempts.map(x => x.failure && !x.calls.length ? undefined : x.calls.length)),
      total_tokens: measure(attempts.map(x => x.input_tokens != null && x.output_tokens != null ? x.input_tokens + x.output_tokens : null)),
      elapsed_ms: measure(attempts.map(x => x.elapsed_ms)), cost_usd: measure(attempts.map(x => x.cost_usd)),
    },
  };
  return { summary, successes };
}

/** Hoeffding for paired differences in [-1,1], grouped by independent cluster. */
function paired(tasks, deltas) {
  const clusters = new Map();
  for (const { id, cluster } of tasks) {
    const key = cluster ?? id;
    clusters.set(key, (clusters.get(key) ?? 0) + 1);
  }
  const n = tasks.length;
  const wins = deltas.filter(x => x > 0).length, losses = deltas.filter(x => x < 0).length;
  const delta = (wins - losses) / n;
  const weights2 = [...clusters.values()].reduce((sum, count) => sum + (count / n) ** 2, 0);
  const radius = Math.sqrt(2 * Math.log(40) * weights2);
  return {
    tasks: n, clusters: clusters.size, wins, losses, ties: n - wins - losses, delta,
    hoeffding95: [Math.max(-1, delta - radius), Math.min(1, delta + radius)],
  };
}

export function compare(suite, before, after) {
  const base = evaluate(suite, before), candidate = evaluate(suite, after);
  const deltas = candidate.successes.map((x, i) => x - base.successes[i]);
  const byKind = {};
  for (const kind of kinds) {
    const subset = suite.tasks.filter(task => task.kind === kind);
    if (subset.length) byKind[kind] = paired(subset, deltas.filter((_, i) => suite.tasks[i].kind === kind));
  }
  return { ...suite.manifest, scorer: 'evidence-chain/v3', base: base.summary, candidate: candidate.summary, paired: paired(suite.tasks, deltas), byKind };
}
