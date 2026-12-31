# L2: compare attempted research tasks

Use Node 20 or newer. No build, provider key or model client is needed to score
existing traces. The scorer measures one pre-labelled numeric claim or explicit
negative per task. It cannot judge prose, verify provider responses from a
reference alone, or establish that a run was blind.

```sh
node test/eval/eval-research.mjs schema
node test/eval/eval-research.mjs manifest suite.json
node test/eval/eval-research.mjs compare suite.json base.jsonl candidate.jsonl
```

The first command prints the JSON Schema for an attempt. The second fingerprints
the exact UTF-8 suite, including labels. The third prints aggregate JSON, never the
prompts or tool arguments. None of these commands invokes a runner.

## Freeze the questions

Keep the suite, unredacted source evidence, and private traces outside the
repository. This **development** example labels a known question from
[`sec-facts.json`](../fixtures/open-sources/sec-facts.json). It is not a
blind test or a model result.

```json
{
  "split": "dev",
  "tasks": [{
    "id": "q1",
    "cluster": "nvda-fy2024",
    "kind": "single_tool",
    "turns": ["What diluted EPS did NVIDIA report for the fiscal year ending 2024-01-28, as filed by 2024-02-22?"],
    "expected": {
      "status": "data", "value": 11.93, "unit": "USD/shares",
      "basis": "as-filed", "as_of": "2024-02-22", "sources": ["secedgar"]
    }
  }]
}
```

- Separate `dev` and `blind` files. Freeze before evaluating: independent evidence,
  all acceptable sources, period, canonical unit, basis, cutoff and any absolute
  `tolerance` in the specified unit (default 0). Set the cutoffs using evidence
  available at that date, not today's restatement. Use stable, non-revealing IDs.
- Use `single_tool`, `multi_tool`, `multi_turn` (at least two user turns), or
  `fallback`. For fallback, add `expected.primary` naming the source made
  unavailable by the harness. The trace must show that source failing at the
  same cutoff before a different source supplies the answer.
- For a negative, use `expected` such as
  `{"status":"unsupported","as_of":"2024-02-22","sources":["secedgar"]}`.
  Do not specify a number, unit, basis or tolerance. Distinguish unsupported
  capability, unknown coverage (`uncovered`) and proven absence (`no_records`).
  Include plausible near-misses as well as answerable tasks.
- Group dependent questions (including repeats) under one `cluster`. Without
  this field each ID is treated as independent. Keep model settings, tool and
  source access, replay snapshot, retries and prompts fixed when comparing
  commits. Keep the commit fixed when comparing models.

## Import an existing run

Create a JSONL file. For the first line, take the manifest's `schema`, `split`
and `sha256` fields and add a nonempty `model` and a 7-40 character hexadecimal
Git `commit`. Record the model revision and the **tested** commit, not the
scorer revision. The software validates the header, not the truth of its claims.

Append one object per attempted ID. The JSON Schema describes the shape.
Each `calls` entry records the ordered turn (starting at 1), tool, sanitized
arguments, actual source, status and a unique local `ref` to its captured result.
Log failed calls and retries too. Use `invalid_input` for a parameter rejection
and `error` for other failed calls. Derive the call's `as_of` from the effective
response or frozen replay context; never copy it from the question to fill a
gap. The final answer must cite a call by `ref` and match its source, date and
status. The model must supply the answer; do not replace its value with the
tool's value. Attach the trace in the harness, not in the model.

Since v5.5.0, re-score **both** arms with the same scorer. For `multi_turn`,
the harness must log `answer.turn` (the actual final response turn, starting
at 1). A citation may reuse earlier evidence. For `multi_tool`, record
`answer.supporting_refs`, e.g. `["r1"]` in addition to `answer.ref: "r2"`.
These must cite successful data inputs at or before the cutoff. At least two
distinct operations are required, counting catalog endpoints by name, not
retries, search or describe. Missing proof fails the task; do not backfill
old traces from the question. This checks trace structure, not whether the
model reasoned from the inputs. The trace container remains research-eval/v1;
the comparison output now identifies the scorer as `evidence-chain/v3`.
Discovery cannot substantiate a numeric answer. For fallback, log the
ordered provider attempts for the same operation on the same turn and
cutoff. A search failure or unrelated API error cannot prove a fallback.
Where feasible, report model tool invocations separately from route attempts.
Valid partial traces from interrupted adapters retain usage and calls but
score as failures. Unknown usage stays unknown.

Store `answer: null` for no response. Set `failure` for an interrupted attempt.
Input and output tokens cover the full task across turns; cost is in USD and
elapsed time in milliseconds. Leave unobserved usage null or absent, not zero.
Unknown or duplicate IDs, malformed call chains and mixed suite hashes stop
the comparison. Missing attempts stay in the denominator.

## Optional local adapter

Only the explicit `run` command starts a child process. Supply a trusted local
Node module and a positive per-task timeout. Example invocation (replace the
model, runner, timeout and commit with the actual experiment settings):

```sh
node test/eval/eval-research.mjs run suite.json base.jsonl --model local-model --commit 4d74872 --runner ./local-adapter.mjs --timeout-ms 60000
```

For each task the CLI launches Node with the module path and `--eval-attempt`,
without a shell. It sends one JSON object on stdin with `model`, `commit`, `id`
and `turns`. It passes no answer key or inherited credentials. The adapter owns
the model session, selected checkout, tool loop and redaction. It must emit
one JSON object on stdout matching an attempt **minus** `id` and `elapsed_ms`;
the CLI fills those fields and times startup through exit. No model is bundled.
The module is trusted local code, not a sandbox. Do not use an untrusted module
or a paid backend without authorization.

The CLI creates a new file exclusively, writes the header, and appends each
attempt as it finishes. Timeout, child failure, output exceeding Node's
`spawnSync` buffer or malformed output records a failed attempt and makes the
run exit nonzero. Keep large results in referenced files. Never include
credentials, request headers or private response bodies in the JSONL.

## Interpret the comparison

The overall success rate divides correct answers by **all** frozen tasks.
Report both traces' outcomes, not just wins. `firstParametersAccepted` counts
tasks whose first call returned a recognized business status; divide by total
tasks for a conservative rate. `correctOnPositives` uses only the
`positiveTasks` denominator. It checks value, unit, basis, source and date
independently, so a unit error still fails the entire task. Usage fields report
measured counts, totals and means. Do not compare means with selective missing
usage as if they covered all attempts.

For each ID the paired observation is candidate success minus baseline success,
in {-1, 0, 1}. `delta` is its mean; positive favors the candidate. The
two-sided 95% Hoeffding interval adds and subtracts
`sqrt(2 * ln(40) * sum(w_i^2))`, clipped to [-1, 1], where each independent
cluster's weight is its share of tasks. It allows arbitrary dependence within
a cluster. The bound is deliberately conservative, often uninformative on a
small pilot. Per-kind intervals are descriptive, not simultaneous comparisons.
Unrepresentative or repeatedly tuned questions do not establish generalization.

For L0/L1 and their remaining evidence gaps, see [evaluation.md](evaluation.md).
