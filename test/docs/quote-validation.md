# A-share daily quote validation / A 股日线双源核验

Maintainer checkout only. After building the **same commit** used to
collect the results, run:

```sh
node test/eval/eval-quotes.mjs private-captures.json
```

This default path reads a local JSON document (or stdin) with **no network
or credential requirement**. It prints aggregate counts only. A malformed
plan, missing evidence or failed comparison exits nonzero. The synthetic
shape example in [the tests](../eval/eval-quotes.test.mjs) exercises the
checker, not live data quality.

## Freeze the plan first

1. Confirm that both feeds permit collection and local comparison. Keep
   permission, original-source lineage, field precision, collection time,
   commit and input digests privately. Two sellers redistributing the same
   underlying feed do not count as independent. If lineage is unknown,
   stop. Matching provider IDs and different origin strings alone cannot
   verify the attestation.
2. Before inspecting quotes, identify at least two windows crossing
   ex-dates and two without corporate actions. Use independent exchange
   sessions, suspension records and corporate-action notices. List **every
   traded session for the security** in ascending order, not just the
   intersection of returned dates. Require at least two sessions and a
   prior session for each ex-date. Do not overlap windows on the same
   security. Dates use `YYYYMMDD`; start and end are inclusive.
3. Set the nearest-rounding increment of each source in normalized units:
   CNY per share, individual shares and CNY turnover. Use nonnegative
   decimal **strings**, `"0"` for exact. Document the effective precision
   for both raw and adjusted prices. If one grid cannot describe the
   selected set, separate the runs. Do not widen tolerances after seeing
   mismatches.

Shape of the private document (illustrative fragment, **not** a complete
plan or a statement about either provider's precision or independence):

```json
{
  "evidence": "authorized_export",
  "origins_attested": true,
  "sources": [
    {"source":"tushare","origin":"producer-a","origin_ref":"review-A","authorized":true,
     "precision_ref":"grid-A","step":{"price":"0.01","volume":"0","amount":"0.01"}},
    {"source":"gildata","origin":"producer-b","origin_ref":"review-B","authorized":true,
     "precision_ref":"grid-B","step":{"price":"0.01","volume":"0","amount":"0.01"}}
  ],
  "windows": [{
    "code":"000001.SZ","start_date":"20250402","end_date":"20250406",
    "sessions":["20250402","20250403"],"ex_dates":[],
    "calendar_ref":"independent-session-check","actions_ref":"no-action-check",
    "captures":[{"priority":["tushare","gildata"],"adjust":"none","result":{}}]
  }]
}
```

For each window provide four captures: `none` and `qfq`, each with
`["tushare","gildata"]` and the reverse as the actual source priority.
Use `stock_data` with the window's code, start_date and end_date,
`market_type: "cn"`, `timeframe: "daily"` and explicit `adjust`.
Use `evidence: "synthetic"` for fixtures only. Put the corresponding
FinanceMCP tool result in `result`; text and rendered tables can be omitted.
Preserve these fields:

- `isError` if present; `structuredContent.status`, `.source`, `.route`,
  `.basis`. One successful route, from the first requested provider, is
  required. A fallback cannot substitute for the missing comparison.
- `_meta["finance-mcp/dailyQuote"]`: `code`, `start`, `end`, `basis`,
  `live:false`, `truncated:false` and complete `series`. These fields bind
  the returned normalized series to the request; they do not independently
  verify the upstream symbol mapping. Review that mapping separately.
- Both basis objects must agree on `daily`, CNY prices, 股, CNY amounts
  and adjustment. The raw base is null; the forward-adjusted base is the
  **last traded session**, even when the cutoff is a non-trading day.
  Each series row needs `date, open, high, low, close, volume, amount`.

## Reading the counts / 如何判断结果

按除权窗口、无事件窗口和复权方式分别统计。每字段的 `expected` 等于
`exact + overlap + different + missing`；`complete_days` 仅指两边六项均齐，
不等于数值都一致。两数不等但差额绝对值不超过双方舍入步长之和的一半，
单列为 `overlap`。校验对象是 JSON 数值，不是上游原始十进制文本。
任一缺值、非正值、日期缺漏、重复、口径错误或超差都会使核验失败。

每源按除权日分段，除权日属于新一段。原价和前复权价的舍入区间分别为
`[x₋, x₊]`、`[y₋, y₊]` 时，复权倍数范围为 `[y₋ / x₊, y₊ / x₋]`，
价格下界取非负值，分母下界为零时倍数上界不限。每段内所有交易日的
开、高、低、收四价必须存在同一个可行倍数，最后一段固定为 1。
交集为空报 `inconsistent_adjustment_factor`；相邻两段交集仍有重叠，
说明精度不足以确认除权，报 `action_not_confirmed`。原始成交量额不随价格复权。
此检查不能单独证明具体分红或拆股比例正确。即使 `checks_passed=true`，
`independence_verified` 仍为 false，需另审底源和授权。匿名汇总不替代原始留证。

## Optional authorized collection

Only with explicit permission for provider usage and costs, inject
`FINANCE_QUOTE_TUSHARE_TOKEN` and `FINANCE_QUOTE_GILDATA_TOKEN` through the
maintainer environment. Use the same plan with `evidence: "authorized_dispatch"`
and **omit** every `captures` property:

```sh
node test/eval/eval-quotes.mjs --collect-authorized --allow-provider-cost private-plan.json
```

This requests four tool calls per window. Each may make multiple upstream
requests, including factor, symbol and retry calls. A failed or substituted
source stops further collection; uncollected sessions stay in the denominator.
The collector holds results in memory and emits no raw files. Where the
license allows retention and exact reruns are required, use the approved
private capture workflow and the default offline checker instead.
