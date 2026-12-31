# Checking A-share filings / A 股财报复核

How the features in [the user guide](../../docs/statement-validation.md) were checked.

## Reproduce / 复核

From a source checkout after building:

```sh
node --test test/financial/company-as-of.test.mjs test/financial/financial-audit.test.mjs test/financial/statement-editions.test.mjs
node test/eval/eval-statements.mjs PATH_TO_PRIVATE_ARRAY.json
```

The second command accepts a nonempty JSON array of `fundamentals.audit`
argument objects. Keep the input outside the repository. For each request,
the script checks both feed orders and emits only dates, coverage counts
and diagnostics. Map the output to the private input by array position and
side. Successful execution is not a passing quality grade. Independently
verify licensing and data lineage before treating two feeds as corroboration.

公开样本可在 `test/financial/statement-editions.test.mjs` 中复算：

- 海联讯 300277.SZ：[2024 一季报第 8 页](https://static.cninfo.com.cn/finalpage/2024-04-25/1219791574.PDF#page=8)
  合并营业收入 29,286,846.25 元。[更正公告第 14 页](https://static.cninfo.com.cn/finalpage/2024-08-02/1220778998.PDF#page=14)
  改为 28,841,947.57 元。8 月 1 日董事会审议不等于公开，按 8 月 2 日披露切换。
  公告第 4 页的万元汇总和第 14 页的元明细有舍入差，二者同源。
- 宁德时代 300750.SZ：[2024 一季报第 1 页](https://static.cninfo.com.cn/finalpage/2024-04-16/1219619642.PDF)
  营业收入 7,977,077.86 万元；[2025 一季报第 1 页](https://static.cninfo.com.cn/finalpage/2025-04-15/1223094849.PDF)
  勾选无需追溯调整，列示上年同期 79,770,779 千元。按就近舍入假设，名义差 400 元，
  两侧半步分别为 50 元、500 元，区间重叠。该科目作为未调整对照，不能把不同版次
  当成同一版精确相符。

两组均按公开披露日回放手工摘录的原报表，不是 Tushare、聚源在线验收或独立双源核实。
供应商接口测试使用离线响应；单季运算测试使用合成数值。
