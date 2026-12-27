# Offline checks for 5.3.0

Run `npm ci`, then `npm run eval:offline`. After installation the checks use only
local fixtures and loopback servers. They do not require data-provider keys.
The same contract and retrieval tests run under `npm test` in CI.

## L0: advertised enum values

`test/capability-matrix.test.mjs` crosses the 16 subsets of the four credential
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

Run `node scripts/eval-catalog.mjs` against the built server. The public fixtures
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
JSON array of labels to `node scripts/eval-catalog.mjs <snapshot> <labels>`.
Each label is `{ "query": "...", "expected": ["name1", "name2"] }`. An empty
array marks an unanswerable question; any suggested name counts as a candidate
on that negative case. Only aggregate counts are printed.

## Evidence still needed

For paired research task evaluation use the [L2 runner and trace format](research-evaluation.md)
from a source checkout. A passing scorer test is not a model result.

These checks do not establish real-model task success, token cost or latency.
The adapter replay in `test/quote-contract.test.mjs` checks both source orders
on controlled inputs. It is not independent price reconciliation against two
live feeds.
