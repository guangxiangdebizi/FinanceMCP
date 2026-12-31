# Rolling universes / 逐日成分与交易状态

The [rolling study](historical-research.md#3-signal-cohorts--因子检验口径变更)
uses caller-supplied full membership snapshots and a market calendar.
Constituents, industry labels and index weights change only after publication
and on or after the effective date. Index weights are metadata, not target
weights. Expired snapshots leave a gap; no current list is substituted.

## Optional full-session status / 可选的全日交易状态

Add `trading_status` to a rolling `factors.evaluate` request. This **synthetic
fragment** covers just one security:

```json
{"trading_status":[
  {"code":"ABC","state":"active","published_on":"2024-01-02","effective_on":"2024-01-02","valid_through":"2024-01-03"},
  {"code":"ABC","state":"suspended","published_on":"2024-01-04","effective_on":"2024-01-04"},
  {"code":"ABC","state":"active","published_on":"2024-01-05","effective_on":"2024-01-05"}
]}
```

- Include every security, warm-up sessions and potential exits **after**
  removal. Omitting the entire parameter retains quote-based behavior.
  With the parameter, missing states are `unknown`, never inferred from quotes.
- Use market-local dates. Only provide full-session states known by that
  day's decision cutoff. Unlike membership, a trading state can apply on
  its publication day. Use `unknown` for intraday or uncertain events. The
  engine cannot infer announcement hours or guarantee opening fills.
- The latest effective, already published record applies. A later publication
  breaks ties. `valid_through` is inclusive; omission means one session only,
  except `delisted` which is terminal. Do not reuse a symbol across listings.
  A superseded interval does not resume after a shorter one expires.
- Only `active` bars enter time windows, ranks and industry transforms.
  A short confirmed suspension preserves preceding traded bars; unknown
  gaps and missing or zero closing prices restart the window. A valid open
  on a day without a close still serves existing orders. Zero execution
  prices are unavailable, not a total loss. The cache key includes the
  aligned status matrix.
- When adjustment inputs are available, only active rows form the factor
  chain. A missed active day or unknown gap prevents use of the previous
  observed close as an ex-rights anchor; matched official factors can
  still bridge it. Otherwise the chain stops at the gap.

成分、成交和持仓分别判断。未上市、停牌、退市不能成交，状态未知也不假设成交。
调出后不再产生新信号，已有信号的退出仍看该证券的状态和价格。到期不能卖出则
顺延，样本结束仍无有效退出价记为未结清，不虚构退市清算价或收益。
状态模式下核对：

- `signals = pending + blocked + unknownEntry + missingEntry + entered`
- `entered = exited + unresolved`；`delayed` 是 `exited` 的子集。

How this was checked: [offline comparison and public samples](../test/docs/universe-checks.md) (source checkout only).
