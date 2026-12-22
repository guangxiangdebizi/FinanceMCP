# 目录搜索测试结果

由 `test/gildata-catalog-search.test.mjs` 生成。目录共 169 个接口：14 个取自真实 `tools/list`，1 个（AShareLiveQuote）名称取自真实响应、说明为自拟，其余为自拟的干扰项。它不是真实的 608 个接口，真实目录上的命中率需要联调时再测。

- 前 5 命中：35/36（97.2%）
- 第 1 命中：26/36（72.2%）

| 问题 | 目标接口 | 名次 | 第一名 |
|---|---|---|---|
| 贵州茅台最近一个月股价走势 | StockDailyQuote | 未进前 5 | ConvertibleBondInfo |
| A股每天的收盘价和换手率 | StockDailyQuote | 1 | StockDailyQuote |
| 查一下沪深股票的日K线 | StockDailyQuote | 3 | NorthboundHolding |
| 腾讯控股每天的收盘价 | HKStockDailyQuotes | 1 | HKStockDailyQuotes |
| 港股历史行情 | HKStockDailyQuotes | 2 | HKLiveQuote |
| 苹果公司股票过去一周涨跌幅 | USStockDailyQuotes | 2 | StockDailyQuote |
| 美股日线数据 | USStockDailyQuotes | 1 | USStockDailyQuotes |
| 沪深300指数的历史点位 | IndexDailyQuote | 4 | GlobalIndexQuote |
| 上证指数昨天涨了多少 | IndexDailyQuote | 2 | GlobalIndexQuote |
| 这家公司是做什么的，注册地在哪 | CompanyBasicInfo | 2 | HKCompanyInfo |
| 上市公司基本资料和所属概念 | CompanyBasicInfo | 1 | CompanyBasicInfo |
| A股公司的利润表和资产负债表 | FinancialStatement | 1 | FinancialStatement |
| 查营业收入和净利润 | FinancialStatement | 3 | MainBusinessComposition |
| 港股公司的现金流量表 | HKFinancialStatement | 1 | HKFinancialStatement |
| 香港上市公司财报 | HKFinancialStatement | 1 | HKFinancialStatement |
| 美国上市公司的资产负债表 | USFinancialStatement | 1 | USFinancialStatement |
| 美股营收和净利润 | USFinancialStatement | 1 | USFinancialStatement |
| 美股公司的净利率和流动比率 | USFinancialAnalysis | 1 | USFinancialAnalysis |
| 美股盈利能力分析 | USFinancialAnalysis | 3 | HKFinancialAnalysis |
| 中国CPI历年数据 | MacroIndustryEDB | 1 | MacroIndustryEDB |
| 货币供应量M2同比 | MacroIndustryEDB | 1 | MacroIndustryEDB |
| 行业经济指标查询 | MacroIndustryEDB | 1 | MacroIndustryEDB |
| 某只股票的负面新闻 | StockNewslist | 1 | StockNewslist |
| 个股相关的舆情 | StockNewslist | 1 | StockNewslist |
| 全网关于新能源汽车的新闻报道 | NewsInfoList | 2 | AutoSales |
| 按关键词搜财经资讯 | NewsInfoList | 1 | NewsInfoList |
| 怎么把股票名称换成内码 | ParamCandidateRecall | 1 | ParamCandidateRecall |
| 财务科目的枚举代码怎么查 | ParamCandidateRecall | 1 | ParamCandidateRecall |
| 查看公告正文 | ItemDetailQuery | 1 | ItemDetailQuery |
| A股盘中实时价格和买卖盘口 | AShareLiveQuote | 1 | AShareLiveQuote |
| 十大股东是谁 | TopTenShareholders | 1 | TopTenShareholders |
| 哪些股东在减持 | ShareholderChange | 1 | ShareholderChange |
| 限售股什么时候解禁 | RestrictedShareUnlock | 1 | RestrictedShareUnlock |
| 基金重仓了哪些股票 | FundHolding | 1 | FundHolding |
| 可转债的转股溢价率 | ConvertibleBondQuote | 1 | ConvertibleBondQuote |
| 主力资金流入情况 | StockMoneyFlow | 1 | StockMoneyFlow |
