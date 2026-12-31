# A-share filings and reconciliation / A 股财报时点与对账

## Read a dated statement / 按日查询

Use `company_performance` with a single `ts_code`, an exact `period`
(YYYYMMDD) and an inclusive Shanghai close-of-day `as_of` (YYYY-MM-DD).
The report period takes precedence over the announcement search window.
An explicit `source` never crosses providers. Omit `as_of` for the legacy
latest-version path.

| Path | Evidence available | Limits |
| --- | --- | --- |
| Tushare `income`, `balancesheet`, `cashflow`, basic or all | Dated consolidated rows, day precision | Returned versions only. No proof of archive completeness or intraday access. |
| Gildata and Qveris common-tool adapters | No compatible historical contract declared | Not used for this cutoff. This says nothing about other products of those vendors. |
| `fundamentals.audit` | User-supplied statement editions, day precision | No vendor access. The caller supplies lawful, complete editions and identifies their underlying origins. |

默认只请求一次来源默认报表，分页另计。服务端设置
`FINANCE_TUSHARE_STATEMENT_HISTORY=1` 后，**仅**上述 `as_of` 查询会依次请求
`report_type=1,4,5` 三类报表，各自分页。额外请求会消耗供应商额度；启用前确认授权与预算。
取消该设置即恢复默认。接口失败、截断或返回的代码、期间、类型与显式请求不符时，不用其余页面猜答案。

按 [利润表](https://tushare.pro/document/2?doc_id=33)、
[资产负债表](https://tushare.pro/document/2?doc_id=36)、
[现金流量表](https://tushare.pro/document/2?doc_id=44) 的分类：

- `filed` 取实际公告日 `f_ann_date`。若另有 `ann_date`，取二者较晚者为
  `available_on`，不以今天的 `update_flag` 选择历史版本。
- 类型 1 为合并报表。类型 5 是留存的调整前报表，仅当存在日期更晚的 1 或 4 时，
  才能在后版可见前使用。为避免从今天的标签提前得知更正，历史输出按当时口径
  统一为 `report_type=1`、`filing_kind=formal`，不是上游原始类型回显。
- 类型 4 是后续年度披露的同期比较数（`comparative`），可知日不得早于次年同期末，
  不能一概认定为差错更正。同日冲突、日期不可核或所选版请求科目均无可用数值时
  返回未覆盖，不回填旧版；明确披露的零有效。即使三类查询均成功，
  `returned_versions_only` 也不能证明从未更正。

## Audit supplied editions / 核对已获授权的记录

Use `data_api_call` with `name: "fundamentals.audit"` and `view: "full"`.
Start with the [statement/v1 fields and audit contract](historical-research.md#replay).
Each side represents one source and one statement scope. Use the same
issuer, standard, concept, period, attribution, scope, currency and edition
identifiers across feeds only when the definitions actually agree.

Add `as_of` and label every record with `filed`, `version` and `filing_kind`.
The supported kinds are `formal`, `correction`, `comparative`, `forecast`
and `flash`. The last two never stand in for a formal release.
`selection: "latest"` (default) takes the last visible edition per side;
`"first"` requires the earliest supplied edition to be formal. Each side's
`received` counts all visibly dated inputs through the cutoff, while
`selected` counts records from the chosen edition only. Unknown
dates or versions, same-day edition conflicts, `partial_page: true` and
`latest_only: true` block selection. No missing line is filled from an
older edition. A correction notice listing only changed lines is **not**
a complete reissue. With no `as_of`, omit the new edition fields and
continue supplying one edition per side as before.

For a January–December year, set `calendar_quarter: true` with `as_of`.
Include the current cumulative statement and the prior cumulative quarter
in each feed. Use `period: "ytd"` at March, June or September end, and
`"annual"` at December end. The selected Q1 value is already discrete;
thereafter `quarter.left` and `quarter.right` independently subtract the
selected prior cumulative flow. The uncertainty radius is the sum of both
declared half-steps. A later revision of the prior period than the current
release, changed basis (including pairing a comparative with a non-comparative),
missing data or duplicate inputs block subtraction.
Check accounting policy and consolidation continuity before use.
Only `revenue`, `total_revenue`, `operating_cost`, `operating_profit`,
`net_income` and `operating_cash_flow` are supported. Never subtract EPS,
ratios or balance-sheet amounts. Audit counts and deltas still refer to
the requested cumulative period, **not** to derived quarters.

How this was checked: [reproduction steps and public samples](../test/docs/statement-checks.md) (source checkout only).
