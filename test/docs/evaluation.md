# FinanceMCP evaluation

## v5.0.1 baseline and 5.6 comparison

Build each checkout with its lockfile. From the new checkout run
`node test/eval/eval-catalog.mjs --build PATH_TO_BUILD` once per build.
Only load trusted local builds. The harness uses identical questions and
market examples for both arms; each build supplies its own schema and router.
The original historical v5.3 tables below use a different baseline.

| L0, 32 configurations per profile | v5.0.1 (21a6717) | 5.6 candidate (980b1ab) |
| --- | ---: | ---: |
| Unsupported / advertised, each of auto, core and full | 187/1993 | 0/1925 |
| Lean | not available | 0/1933 |
| Largest catalog definitions, JSON characters | 1458 | 1479 |

In core-mode byte snapshots 126 of 154 configurations changed only the
`stock_data.adjust` description. It no longer promises forward adjustment
for every implicit A-share request. The other 28 lists were unchanged.

| L1 development replay | v5.0.1 first / top 5 | 5.6 first / top 5 |
| --- | ---: | ---: |
| Public (22) | 20 / 22 | 22 / 22 |
| Fixture catalog (36) | 30 / 36 | 31 / 36 |
| Fixture plus public (36) | 21 / 36 | 31 / 36 |
| Private, 608 read-only entries (55) | 45 / 52 | 46 / 55 |
| Private plus public (55) | 41 / 52 | 46 / 55 |

The 55 distinct private queries combine two previously seen sets. All labels
were present in the snapshot; seven queries have multiple accepted targets.
The private snapshot and labels are not distributed. Pass them after the
build directory as two JSON file paths. Legacy pairs `[query, "name1|name2"]`
and object labels below are supported. For a combined private input
`{"tools":[...],"labels":[...]}`, supply `- -` and pipe JSON on stdin.

### L2 paired pilot

Two fresh Codex sessions (inherited model, exact serving revision and token
usage not exposed) answered the same four newly frozen prompts without
answer labels. The harness called each build's real dispatch functions and
captured responses, model answers and ordered attempts. Three questions
used shortened public recordings dated 2026-12-23. The fourth used a
synthetic daily-price fallback with a forced provider failure. No live
feeds, paid queries or production latency measurements were involved.

| Metric | 21a6717 | 980b1ab |
| --- | ---: | ---: |
| Correct, including value, basis, unit, cutoff and source | 4/4 | 4/4 |
| First trace entry returned a business status | 3/4 | 3/4 |
| Model tool invocations / trace entries including internal fallback | 12 / 13 | 9 / 10 |
| Total elapsed, including orchestration and local process starts | 124728 ms | 83683 ms |

One task each covered a single operation, two operations, two turns and
fallback. The forced failure is not evidence of a parameter error. The
paired success difference is 0; the 95% Hoeffding interval is [-1, 1].
No claim of accuracy, speed or cost improvement follows. No negative tasks
were sampled. This pilot is now spent; freeze new unseen tasks before the
next comparison. Scorer `evidence-chain/v3`, suite SHA-256:
`389f2437b02d2403939c096778d48d22742c0fb20a9a72b7b644980e9d712a70`.

## Historical offline checks for 5.3.0

Run `npm ci`, then `npm run eval:offline`. After installation the checks use only
local fixtures and loopback servers. They do not require data-provider keys.
The same contract and retrieval tests run under `npm test` in CI.

## L0: advertised enum values

`test/tools/capability-matrix.test.mjs` crosses the 16 subsets of the four credential
types with Binance enabled or disabled and four profiles. For each occurrence
of a common-tool enum value, it looks for at least one enabled provider that
accepts it, using market-specific example codes. This checks routing, not account
entitlements, data availability or every possible parameter combination. View
selection and catalog tools are excluded from the enum count. The three catalog
definitions together must fit in 4,000 JSON characters.

| Profile | Unsupported / advertised, main 505e733 | 5.3.0 |
| --- | ---: | ---: |
| auto | 0 / 1898 | 0 / 1925 |
| core | 0 / 1898 | 0 / 1925 |
| lean | 0 / 1898 | 0 / 1933 |
| full | 181 / 2080 | 0 / 1925 |

The old full profile exposed unreachable values in 17 of 32 configurations.
Totals change because some fields now have a market enum and others disappear
when no route can honor them. Separate tests cover rejected combinations and
check that they make no network requests.

The byte snapshots cover 154 credential and priority combinations in core mode:

- Seven public cases narrow minute bars to crypto.
- Forty-two cases with Qveris but not Tushare change stock, minute and index
  parameters. Dynamic endpoints do not promise explicit adjustments or indicators.
- Forty-two with both change stock and minute descriptions to explain routing.
- The other 63, including Tushare alone, retain their exact bytes. Read-only
  annotations were already present in the baseline.

## L1: catalog retrieval

Run `node test/eval/eval-catalog.mjs` against the built server. The public fixtures
are in `test/fixtures/open-sources` and `test/fixtures/gildata`. The latter is
a small catalog of sampled and invented entries, not the full provider catalog.

| Query set and sources | First, 505e733 | First, 5.3.0 | Top five, both |
| --- | ---: | ---: | ---: |
| Public questions, public sources | 21/22 | 22/22 | 22/22 |
| Gildata questions, fixture only | 31/36 | 31/36 | 36/36 |
| Same questions, mixed sources | 27/36 | 31/36 | 36/36 |

These are development regressions, not a blind test. A fixture with just one
expected name can count another valid answer as a miss. To replay a private
catalog without publishing it, pass a local tools/list JSON file and a local
JSON array of labels to `node test/eval/eval-catalog.mjs <snapshot> <labels>`.
Each label is `{ "query": "...", "expected": ["name1", "name2"] }`. An empty
array marks an unanswerable question; any suggested name counts as a candidate
on that negative case. Only aggregate counts are printed.

## Evidence still needed

For paired research task evaluation use the [L2 runner and trace format](research-evaluation.md)
from a source checkout. A passing scorer test is not a model result.

The offline checks alone do not establish real-model task success, token cost or latency.
The adapter replay in `test/quotes/quote-contract.test.mjs` checks both source orders
on controlled inputs. It is not independent price reconciliation against two
live feeds.
