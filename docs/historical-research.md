# Historical research / 历史时点研究

These examples use v5.6.0. Send catalog requests to `data_api_call`; inspect
the current input schema with `data_api_describe`. Use `view: "full"` for the
complete structured table. With HTTP, "local" means the FinanceMCP server:
send only records that server is allowed to process.

## 1. Filing dates are not period ends / 披露日与报告期

```json
{
  "name": "secedgar.financial_concept",
  "arguments": {
    "company": "1045810", "concept": "EarningsPerShareDiluted",
    "as_of": "2024-02-22", "version": "latest", "limit": 1
  },
  "view": "full"
}
```

For the year ending 2024-01-28, compare the [original filing](https://www.sec.gov/Archives/edgar/data/1045810/000104581024000029/nvda-20240128.htm)
with the [subsequent split-adjusted filing](https://www.sec.gov/Archives/edgar/data/1045810/000104581025000023/nvda-20250126.htm).
On 2024-02-20 the requested year's 10-K was not yet available. On 2024-02-22
its diluted EPS was USD 11.93. As of 2025-02-27 the same period appears as
USD 1.19 following a 10-for-1 split. When comparing periods, request enough
rows and match `end` rather than assuming the first row is the desired year.

- `as_of` is an inclusive filing-day cutoff, not an intraday timestamp.
  `first` and `latest` refer to the earliest or latest available filing for
  the same tag, unit and period **within** the visible inputs. No cutoff
  defaults to all available filings. Ticker lookup uses the current mapping.
- Inspect the CIK, tag and `inputs` in the structured result. A same-day
  conflict has no selected value. An inferred quarter uses both underlying
  filings and becomes observable no earlier than the later input. EPS and
  share counts are never obtained by subtracting cumulative values.

A 股请直接调用 `company_performance`，不是目录接口：

```json
{"ts_code":"600000.SH","data_type":"income_basic","period":"20231231","as_of":"2024-04-30","source":"tushare"}
```

`period` 是 YYYYMMDD 报告期，`as_of` 是上海日终 YYYY-MM-DD。仅支持单代码及
`income`、`balance`、`cashflow` 的 `_basic` 和 `_all`。以实际公告日
`f_ann_date` 和可用的 `ann_date` 中较晚者为界。默认查来源默认报表。
可选三类合并报表、调整前版本和比较数的条件见[版本与单季计算](statement-validation.md)。
来源字段参考：[利润表](https://tushare.pro/document/2?doc_id=33)、
[资产负债表](https://tushare.pro/document/2?doc_id=36)、
[现金流量表](https://tushare.pro/document/2?doc_id=44)。
检查 `history.coverage`：`returned_versions_only` 只代表已返回记录，
不保证最初版本仍可取得。缺失日期、同日冲突或覆盖不足不能按最新报表补答。
显式指定来源会限制路由。省略历史参数保留原有最新版本查询。

## 2. Identity and facts / 身份与口径

These are **synthetic** examples. The following catalog operations use
only the supplied records. There is no implied symbol master, independent
data retrieval, stored archive or guarantee that every revision was captured.

```json
{
  "name": "fundamentals.resolve_listing",
  "arguments": {
    "symbol": "EX", "market": "X", "as_of": "2025-03-01",
    "mappings": [
      {"issuer":"A","security":"A1","listing":"X1","market":"X","symbol":"EX","from":"2020-01-01","through":"2024-12-31"},
      {"issuer":"B","security":"B1","listing":"X2","market":"X","symbol":"EX","from":"2025-01-01"}
    ]
  }
}
```

The inclusive effective interval resolves this code to B. A tie returns
`ambiguous` with candidates; missing history yields `uncovered`.

```json
{
  "name": "fundamentals.reconcile",
  "arguments": {
    "left": {
      "issuer":"B","concept":"profit","standard":"CAS","period":"annual",
      "start":"2024-01-01","end":"2024-12-31","scope":"consolidated","attribution":"group",
      "currency":"CNY","unit":"万元","version":"original","state":"reported","raw":"12.3400",
      "source":"one","origin":"filing","ref":"page3","filed":"2025-03-01","observed":"2025-03-02"
    },
    "right": {
      "issuer":"B","concept":"profit","standard":"CAS","period":"annual",
      "start":"2024-01-01","end":"2024-12-31","scope":"consolidated","attribution":"group",
      "currency":"CNY","unit":"元","version":"original","state":"reported","raw":"123400",
      "source":"two","origin":"filing","ref":"item10","filed":"2025-03-01","observed":"2025-03-05"
    }
  }
}
```

The two canonical amounts are equal; the common origin does **not** count as
independent confirmation. Compare only facts with verified common identifiers.
`concept` is the definition, not a display name; `version` identifies the
same edition across sources, not the query option "latest". A mismatched
scope, period, attribution, currency, share class or basis is incomparable.
Missing version or publication date means unverified. Comparison is exact;
there is no implicit FX conversion or rounding tolerance.

事实契约 `statement/v1`：`raw` 保留十进制原文，不可传 JSON 浮点数。
金额单位表示倍率，例如 `currency=USD` 和 `unit=百万元` 表示百万美元。
每股金额须有 `security`；时点数用 `instant` 且不填 `start`。
零是 `reported`、`raw="0"`；缺失、未披露、未覆盖分别为
`missing`、`undisclosed`、`uncovered`，不填 `raw`。

To replay a snapshot, put the left and right objects above into the
`records` array of `fundamentals.snapshot`. With `as_of: "2025-03-01"`
both records are public. Add `observed_by: "2025-03-03"` to see only the
first one. Each source is selected separately. Missing dates are not
guessed. `series` identifies the reporting dimensions, `fact_id` adds the
edition and filing day, `record_id` identifies source evidence and raw
precision. Multiple conflicting records remain visible. Save authorized
inputs separately to repeat a run; these IDs are not server-side handles.

## 3. Signal cohorts / 因子检验口径变更

For session-level listing, halt and delisting evidence, supply
[`trading_status`](universe-validation.md). Without it, execution still
depends on the available quotes and applicable price limits.

`factors.evaluate` uses `signal-equal-weight-v2`. Membership, finite close
and factor values on the signal day determine the target. The first
groupable day establishes the number of groups (up to five; at least 20
eligible names and two distinct values per group on average). Ties share
ranks; sparse days or empty groups are not filled by breaking ties.
Target turnover is half the sum of absolute changes in weights on adjacent
groupable dates. Returns do not include costs or constitute a portfolio ledger.

只改未来退出价，不能改变已形成的分组。每组只计算组员收益全部已知的日期；
组间差与超额看共同完整日。Rank IC 仍基于有效配对。分别核对信号、样本末
未到期、受阻、入场缺价、已退出和未结清数量。延期退出按下一可用报价，
实持期限另列。缺失不是零，完整样本仍可能有选择偏差。旧研究请重算后比较。

By default a supplied list stays fixed, an index uses one dated snapshot
and a current-only feed is labelled accordingly. For a rolling study set
`universe_mode: "rolling"`, `market`, `trading_dates` (sorted, unique
YYYY-MM-DD sessions including warm-up), and `membership` to full snapshots.
Do not pass `codes` or `universe` in that mode. A member record has `code`
and optional `industry`, `sector`, `subindustry`, `weight` (fraction,
metadata only). Supply enough names for the selected factor and evaluation.

成分快照形如 `{"published_on":"2025-01-02","effective_on":"2025-01-06","members":[{"code":"600000.SH","industry":"bank"}]}`。
这是字段示例，不是完整可检验股票池。按公布次日起且已生效的最新名单计算。
调出影响后续排名，不抹掉旧信号的退出价格。调用方负责成分和交易所日历的
真实性、完整性与预热期；此模式不会自动购买或推断历史成分。

Each full snapshot may include `valid_through` (inclusive, YYYY-MM-DD).
After expiry, sessions without a new visible snapshot have **unknown**
membership. They are excluded from new ranks and signals, not from exit
pricing. A superseded list cannot come back. Omit the field to retain the
v5.4 behavior of carrying the latest visible snapshot forward indefinitely.

<a id="replay"></a>
## 4. Freeze and replay / 冻结、验证与缺档

For ongoing authorized collection, use the [local encrypted journal](archive.md).
The standalone freeze files below remain separate and unencrypted.

`fundamentals.snapshot` 的 `coverage` 按来源声明范围。比如：

```json
{"as_of":"2025-05-01","records":[],"coverage":[
  {"source":"one","from":"2025-03-01","through":"2025-04-30","issues":["partial_page","observation_gap"]},
  {"source":"two","issues":["reference_only"],"ref":"annual report page 3"}
]}
```

The range is evaluated against `observed_by` when specified, otherwise
`as_of`. It is caller-declared, not independently verified. Known gaps:
`latest_only`, `partial_page`, `observation_gap`, `archive_gap`,
`access_expired`, `reference_only`. Do not send values for the last two.
The result reports selected rows and undated inputs separately. An empty
list, a range with no visible values and an unavailable original do not
establish that no revisions occurred.

To pin the selected evidence, pass the returned `snapshot_id` as
`expected_snapshot_id` on replay. It covers the cutoffs, coverage,
selected record IDs, first observation dates and conflict flags, not
discarded or future records. It is **not** a storage handle.

仅在允许本地留存时运行以下命令。把第 2 节对账的两条事实放入
`{"as_of":"2025-03-01","records":[...]}`，保存为 UTF-8 的 `request.json`。
使用已安装包的命令；源码构建后也可用 `node build/snapshotCli.js`。

```sh
finance-snapshot freeze --input request.json --scope desk-a --allow-retention --out march.json
finance-snapshot verify --input march.json --scope desk-a --sha256 FILE_HASH_FROM_FREEZE
```

Store the receipt separately. Freeze creates a new file only, outside the
quote cache, containing only the selected records and replay parameters.
Verify checks the file digest, scope label and snapshot ID offline.
Use the verified file's `request` object as the arguments of
`fundamentals.snapshot`. Unknown dates, unavailable originals and empty
selections cannot be frozen. A scope label detects mix-ups; it is not an
access control system. Keep each plain JSON archive under the appropriate
filesystem permissions. Neither command retrieves data or renews access.

### Audit one reporting period / 单期对账

For `fundamentals.audit`, pass `issuer`, `period`, `end`, `start` for flows,
a unique `concepts` list and two objects `left`, `right`. Each side has
`source`, `records` (statement/v1) and an optional `partial_page` flag.
Both sides use the expected list as the denominator, even for an empty page.
With `balance_sheet: true` and `period: "instant"`, the expected list also
includes `assets`, `liabilities`, `equity`. Supply total equity, not just
the parent share. Subtotals and unrelated fields do not enter the identity.

Compare only the same version, filing day and dimensions. Inspect `coverage`
for missing fields, exclusions, duplicates and balance diagnostics. A
declared distinct origin is not proof of independent collection. An optional
`rounding_step` on each audit record states the nearest-rounding increment
in its original unit. The default is exact. Intersecting intervals are
reported as `rounding_overlap` only when the nominal difference is nonzero;
the signed difference remains visible. See [methodology](calculation-methods.md).

<a id="methods"></a>
## 5. Statement methods / 从净利到经营现金流

Pass one visible reporting edition in `records`. These v1 methods accept
nonfinancial companies, US-GAAP consolidated statements and group totals.
Use `sector: "nonfinancial"`, `as_of` and optionally `observed_by`.
Each source line needs its own `ref`. The input is already normalized by
the caller to the stated concept and sign, not inferred from an XBRL label.

- `fundamentals.current_ratio`: use `period: "instant"`, with
  `current_assets` and `current_liabilities`.
- `fundamentals.cash_flow_bridge`: use `period: "annual"`. Supply a full
  fiscal year (52/53 weeks or 365/366 days). Use the signed contributions
  printed in the indirect cash flow statement, **not** raw balance changes.
  Optional `previous` is an array for the immediately preceding fiscal year.
  Align the two editions and check year length before interpreting growth.
  The bridge compares only adjustments present in both years, moving other
  contributions into the corresponding unallocated residual for the change.

The following JavaScript builds the arguments for `data_api_call` using
[NVIDIA FY2025](https://www.sec.gov/Archives/edgar/data/1045810/000104581025000023/nvda-20250126.htm)
(consolidated income and cash flow statements, USD millions).

```js
const lines = {
  net_income: 72880, stock_compensation: 4737, depreciation_amortization: 1864,
  deferred_tax: -4477, investment_gains_losses: -1030, other_reconciling: -502,
  receivables: -13063, inventories: -4781, prepaids_other_assets: -395,
  payables: 3357, accrued_liabilities: 4278, other_liabilities: 1221,
  operating_cash_flow: 64089
};
const records = Object.entries(lines).map(([concept, value]) => ({
  issuer: "CIK1045810", source: "issuer", version: "0001045810-25-000023",
  filed: "2025-02-26", period: "annual", start: "2024-01-29", end: "2025-01-26",
  standard: "US-GAAP", scope: "consolidated", attribution: "group",
  currency: "USD", unit: "百万元", concept, state: "reported", raw: String(value),
  ref: (concept === "net_income" ? "income:" : "cashflow:") + concept
}));
const request = {
  name: "fundamentals.cash_flow_bridge", view: "full",
  arguments: { sector: "nonfinancial", method_version: "v1", as_of: "2025-02-26", records }
};
console.log(JSON.stringify(request));
```

结果按美元返回：净利 72,880 百万美元，调整 −8,791，经营现金流 64,089。
只去掉应收一行，已解释调整变为 +4,272，残差为 −13,063 百万美元。
不能据此归因为回款恶化。需另查账龄、收入变化和信用政策。
对照 [Apple FY2024](https://www.sec.gov/Archives/edgar/data/320193/000032019324000123/aapl-20240928.htm)
的现金流量表：93,736 + 24,518 = 118,254 百万美元。两例均为公开报表的
逐行复算，不是两个独立供应商的实盘对账。

The bridge checks `total_adjustments` separately and never adds it to its
components. Losses are flagged. A zero denominator gives a null quotient.
No missing line is treated as a reported zero. A zero residual means the
supplied figures tie, not that every line or the business cause is known.
To roll back, omit new parameters and use the v5.4 pairwise comparison.
Keep the v5.5 package for standalone v1 archives and v5.6 for the new journal.
