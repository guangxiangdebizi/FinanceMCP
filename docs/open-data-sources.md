# 免 Key 公开数据源

这些数据源不需要注册，也不需要凭证。它们不增加单独的工具，都通过三个目录工具使用：

1. `data_api_search`：用中文描述要找的数据
2. `data_api_describe`：查看入参
3. `data_api_call`：调用

## 已接入

| 数据源 | 接口 | 国内直连* | 使用条件 |
|---|---|---|---|
| Polymarket | 搜索、热门市场、事件概率、概率走势、盘口 | 不通 | [条款](https://polymarket.com/tos)禁止资本市场专业机构和行情分发商使用其数据，除非另有书面许可 |
| Binance 现货 | 24 小时行情、盘口；K 线走 `stock_data` | 通 | [官方纯行情域名](https://developers.binance.com/docs/binance-spot-api-docs/faqs/market_data_only)，不需要账号 |
| Alternative.me | 加密恐惧与贪婪指数 | 通 | [可商用，须在数据旁注明来源](https://alternative.me/crypto/fear-and-greed-index/) |
| Bitpont | Aave V3 原生 USDC 存款 APY、浮动借款 APR、可用流动性及储备状态 | 未测试 | [使用条款](https://www.bitpont.com/terms/)和[免费额度](https://www.bitpont.com/developers/free-access/)，双链对比发出两次只读请求 |
| SEC EDGAR | 公告列表、财务科目历史、全文检索 | 通 | [每秒最多 10 次请求](https://www.sec.gov/about/developer-resources)，建议设置 `SEC_USER_AGENT` |
| 美国财政部 | 收益率曲线、国债总额、平均利率 | 通 | [可自由使用和再分发](https://fiscaldata.treasury.gov/api-documentation/) |
| 纽约联储 | 联邦基金利率、SOFR 等 | 通 | [可用于商业，须附声明](https://www.newyorkfed.org/privacy/termsofuse) |
| CFTC | 期货持仓报告 COT | 返回 403 | [公有领域](https://www.cftc.gov/WebPolicy/index.htm) |
| 世界银行 | 各国宏观年度指标 | 通 | [CC BY 4.0](https://datacatalog.worldbank.org/public-licenses) |
| Frankfurter | 欧洲央行参考汇率 | 通，较慢 | [可商用](https://frankfurter.dev/) |

\* 2026-12-23 从上海一条宽带直连各站点测得，只测了一次，不代表所有网络。

用 `data_api_call` 传入 `{"name":"bitpont.aave_usdc","arguments":{}}` 可对比以太坊与 Base 的当前储备。只查一条链时，在 `arguments` 中传入 `"network":"ethereum"` 或 `"network":"base"`。无需钱包地址。两条链分别显示区块时间；某条链无法核验时，只显示另一条并说明缺失原因。该接口不提供历史收益、银行利率或个人可提额度。详见[计算口径](calculation-methods.md#链上储备)。

条款会变，商用前请自行核对。

## 考察后没有内置

| 数据源 | 原因 |
|---|---|
| Kalshi | 开发者协议只允许为自己在 Kalshi 交易而收集和缓存数据，不得提供给第三方 |
| OKX | [API 协议 9.4](https://www.okx.com/en-us/help/okx-api-agreement) 限个人非商业用途，并禁止用于行情聚合服务，公开接口同样适用 |
| DefiLlama | [条款](https://defillama.com/terms)限个人非商业用途，并禁止自动化访问 |
| FRED | [API](https://fred.stlouisfed.org/docs/api/terms_of_use.html) 需要 Key，禁止缓存，并限制用于机器学习 |
| 国际清算银行 | [条款](https://www.bis.org/about/terms-conditions)限非商业用途 |
| CoinGecko、Deribit | 接口可用，条款没有核实 |

## 新增一个公开数据源

1. 实测接口可用，并读完使用条款。
2. 新建 `src/providers/<id>/index.ts`，用 `createOpenProvider` 声明每个接口的标题、常用说法、入参和取数方法。只覆盖一个国家或市场的接口要写 `market`。仅适用于特定标的时用 `appliesTo` 声明适用范围；明确不支持的查询写进 `notFor`。两者在排序前生效，指定数据源和弱匹配也不例外。
3. 在 `src/providers/registry.ts` 加一行。
4. 在 `test/eval/check-open-sources.mjs` 加一条示例入参，运行 `npm run build && node test/eval/check-open-sources.mjs`。

搜索、参数校验、超时、重试、大小限制、缓存、错误说明和表格展示都由公共层处理。遇到 429 或 5xx 会重试一次，最多等 10 秒：两次请求各 20 秒加上等待，仍在 MCP 客户端默认的 60 秒之内；对方要求等得更久时，直接把秒数告诉调用方。
