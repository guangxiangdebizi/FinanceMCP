# Checking rolling universes / 逐日成分复核

How the features in [the user guide](../../docs/universe-validation.md) were checked.

## Offline comparison / 本地逐日核对

From the source checkout after building:

```sh
node test/eval/check-universe.mjs history.json reference.json
node --test test/factors/factor-membership.test.mjs test/factors/factor-universe-audit.test.mjs
```

`history.json` contains `universe_mode: "rolling"`, `market`, `trading_dates`,
`membership`, optional `trading_status` and optional `start_date` / `end_date`.
The reference file is an independent array, one entry per session, e.g.:

```json
[{"date":"2024-01-04","ref":"example record","codes":["ABC","DEF"],
  "status":[{"code":"ABC","state":"suspended"}]}]
```

The script reports missing sessions, missing references, membership gaps
and differences separately. Use `sha256` instead of `codes` to check a
digest without listing names: trim, uppercase, sort, join with commas,
encode UTF-8 with no trailing newline and hash. `statusChecks` counts only
explicit reference states. `statusUnknown` counts those that cannot be
resolved. `statusUnchecked` counts known member-days without a reference
state. `membershipUnknown` counts sessions with no reconstructed set;
`membershipUnchecked` counts dates lacking a reference. Unknown states
do not pass. Any incomplete
comparison or mismatch sets a nonzero exit code. Neither independence nor
redistribution rights can be inferred from `ref`.

## Public evidence / 公开样本

**DJIA, two consecutive sessions.** Start with the common stocks in
[DIA's 2023-10-31 investment schedule](https://www.sec.gov/Archives/edgar/data/1041130/000119312523305126/d470151dn30d.htm)
as a proxy, using the end of the filing year as a conservative availability
bound, not an exact filing timestamp. Apply the
[February 20 index announcement](https://press.spglobal.com/2024-02-20-Amazon-com-Set-to-Join-Dow-Jones-Industrial-Average-Uber-to-Join-Dow-Jones-Transportation-Average):
AMZN replaces WBA on February 26; WMT stays. Compare the reconstructed
sets against symbol-column digests taken separately from the daily
[February 23](https://www.dow-jones-djia.com/2024/02/25/dow-30-components-closing-prices-for-friday-february-23-2024/)
and [February 26](https://www.dow-jones-djia.com/2024/02/26/dow-30-components-closing-prices-for-monday-february-26-2024/)
tables. Both sets of 30 match. Applying the change before the weekend
breaks the first comparison. The reference is a third-party archive, not
an official feed. This checks names only, not those pages' prices, index
weights or trading statuses.

**03333.HK，单证券事件日复放。** 按[交易所停牌通知](https://www1.hkexnews.hk/listedco/listconews/sehk/2023/0928/2023092800258.htm)
和[公司复牌公告](https://www1.hkexnews.hk/listedco/listconews/sehk/2023/1002/2023100200149.pdf)
还原 2023-09-28、09-29 停牌及 10-03 复牌，对照[公司停牌公告](https://www1.hkexnews.hk/listedco/listconews/sehk/2023/0928/2023092801875.pdf)
和[交易所复牌确认](https://www1.hkexnews.hk/listedco/listconews/sehk/2023/1003/2023100300111.htm)。
按[交易所取消上市公告](https://www.hkex.com.hk/News/Regulatory-Announcements/2025/2508203news?sc_lang=en)
还原 2025-08-25 退市，对照[结算通告](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/HKSCC/2025/ce_HKSCC_SKA_255_2025.pdf)。
四个事件日状态相符。单证券名单是研究设定，不是指数成分；这些日期不是连续回测日历。
行情、成交、行业变更与缓存隔离用合成测试验证。以上没有验证 A 股全市场、
供应商实时接口或真实成交。
