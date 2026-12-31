<div align="center">
  <a href="https://github.com/guangxiangdebizi/FinanceMCP">
    <img src="LOGO/LOGO.png" alt="FinanceMCP Logo" width="250" />
  </a>

  <h1>FinanceMCP <sub>Synapse</sub></h1>

  <p><strong>为 AI Agent 提供统一、可路由、可追溯的多市场金融数据</strong></p>
  <p>19 个稳定 MCP Tools + 免 Key 公开数据 · Tushare / Qveris / 恒生聚源 / Binance · stdio + Streamable HTTP</p>

  <p>
    <a href="https://www.npmjs.com/package/finance-mcp"><img src="https://img.shields.io/npm/v/finance-mcp?style=flat-square&logo=npm&color=cb3837" alt="npm version" /></a>
    <a href="https://www.npmjs.com/package/finance-mcp"><img src="https://img.shields.io/npm/dm/finance-mcp?style=flat-square&logo=npm" alt="npm downloads" /></a>
    <a href="https://github.com/guangxiangdebizi/FinanceMCP/releases"><img src="https://img.shields.io/github/v/release/guangxiangdebizi/FinanceMCP?style=flat-square&logo=github" alt="GitHub release" /></a>
    <a href="https://github.com/guangxiangdebizi/FinanceMCP/stargazers"><img src="https://img.shields.io/github/stars/guangxiangdebizi/FinanceMCP?style=flat-square&logo=github&color=f5c542" alt="GitHub stars" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/guangxiangdebizi/FinanceMCP?style=flat-square" alt="MIT license" /></a>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 20+" />
  </p>

  <p>
    <a href="https://mcptoplist.com/server/pulsemcp%2Fguangxiangdebizi-finance-market-data"><img src="https://mcptoplist.com/badge/pulsemcp%2Fguangxiangdebizi-finance-market-data.svg" alt="FinanceMCP rank on MCP Toplist" /></a>
  </p>

  <p>
    <a href="#quick-start">快速开始</a> ·
    <a href="#routing">数据源路由</a> ·
    <a href="#providers">API 获取</a> ·
    <a href="#tools">Tools</a> ·
    <a href="#security">安全</a> ·
    <a href="#stars">Star 趋势</a> ·
    <a href="README_EN.md">English</a>
  </p>
</div>

> [!WARNING]
> **服务状态：公网托管服务暂时停止。** 原公网域名已经到期，当前不提供官方在线体验或托管 `/mcp` Endpoint；后续可能更换域名，恢复时间与新地址将通过本仓库公告。npm 包、本地 stdio 使用和自行部署不受影响。

> [!IMPORTANT]
> **v5.0.0** 新增恒生聚源和 9 个免 Key 数据源，可以用 `FINANCE_DISABLED` 单独关闭；并**修正了多处算错的数字**：MACD 柱、RSI、北向资金、十大成交股、概念资金流、PMI 分项等，与 v4 的结果会不同，口径见 [计算口径与单位](docs/calculation-methods.md)。19 个 Tool 名称与参数不变。
> **v5.0.1** 查询失败时会写明原因（Token 无效、网络错误码、超限等）；Binance 已停止交易的币对会给出提示；`nano.USDT` 指向现在的 XNO。
> **v5.1.0** 配置恒生聚源后，5 个常用工具默认按可用数据源精简参数说明。其他配置可用 `FINANCE_TOOL_PROFILE=lean`。目录搜索支持 `detail="schema"`，可随首选结果获取入参。仅支持日线的适配器会拒绝周线和月线请求。
> **v5.2.0** 新增 610 个可检索的指标与因子定义，支持自写公式、跨标的筛选、因子检验和本地缓存。修正行情单位、财报版本、基金持仓和上游错误提示。
> **v5.3.0** HTTP 与 stdio 均支持 MCP 2026-07-28。各档位按可用数据源收窄参数，明确指定复权方式后不再静默降级。区分事件无记录和数据源未覆盖，目录支持批量查看入参。新增 Bitpont 的 Aave V3 USDC 快照对比。
> **v5.4.0** [历史时点研究](docs/historical-research.md)：按披露日查财报、核对两份财务事实。因子分组在信号日锁定，支持自带历史股票池和交易日历。分组收益口径变更，不能直接拼接旧结果。
> **v5.5.0** [财报复算](docs/historical-research.md#replay)：在本机冻结并校验选中的事实，批量核对缺列、差额与舍入区间，按原表逐项拆解净利与经营现金流的差额。滚动名单可声明最后有效日，缺档不回填。
> **v5.6.0** [分权限追加和重放财报](docs/archive.md)，[按披露版本核对财报和单季数](docs/statement-validation.md)，[按交易状态检验滚动股票池](docs/universe-validation.md)。A 股日线省略 `adjust` 恢复 v5.0.1 口径，跨源研究请显式指定。
> **v5.7.0** 可选接入 [AssetFeed](#assetfeed-api-key)，按标的查每日提及次数与情绪指数。目录会在调用前提示额度消耗。只配置它不会隐藏免费工具。

> [!NOTE]
> 需要在 Trae、Cursor、Claude Code 和 Codex 之间共享模型 Prompt/KV-cache 路由及对话 lineage 时，可选启动独立的 [`finance-cache-gateway`](./docs/cache-gateway.md)。它使用单独的进程、端口和配置；不修改现有 MCP Tool、stdio 或 `/mcp` 接口，不启用时现有用法完全不变。

## 🔗 项目联动：FinNote 智能金融文档系统

FinanceMCP 已与 [MarkiNote](https://github.com/wink-wink-wink555/MarkiNote) 进行项目联动与融合，形成面向金融研究、AI 分析与智能文档管理场景的一体化系统 **FinNote**。该项目已参加上海市大学生计算机应用能力大赛并获得二等奖。

🌐 **在线体验：暂时停止，后续可能更换域名**
📝 **MarkiNote：[https://github.com/wink-wink-wink555/MarkiNote](https://github.com/wink-wink-wink555/MarkiNote)**

在 FinNote 的整体架构中，FinanceMCP 作为核心的 **金融数据与 MCP 工具服务层**，基于 Node.js、Express 与 Model Context Protocol（MCP）SDK 构建。目前通过 19 个稳定的 MCP 工具，为 AI Agent 提供股票、基金、债券、宏观经济、财经新闻、技术指标以及多市场行情等金融数据能力，并支持 stdio 与 Streamable HTTP 两种接入方式。

MarkiNote 则作为上层 **AI Agent 智能文档与知识管理系统**，负责承载自然语言交互、AI 分析结果展示、Markdown 文档生成、编辑与长期知识沉淀。在 FinNote 场景中，MarkiNote 通过 HTTP / MCP 服务链路调用 FinanceMCP，使金融数据能力能够直接进入 AI Agent 的推理与文档工作流。

整体流程形成：

**自然语言提问 → AI Agent 任务理解 → FinanceMCP 工具调用 → 多源金融数据获取 → AI 智能分析 → Markdown 文档生成 → 文档管理与知识沉淀**

因此，FinanceMCP 不仅可以作为独立的金融数据 MCP Server 接入 Claude、Cursor、Codex 等 MCP Client 或 AI Agent，也可以作为 FinNote 等上层 AI 应用的金融数据基础设施，为智能投研、金融分析和文档型 Agent 提供统一、结构化、可调用且可追溯的数据能力。

## ✨ 核心亮点

| | 能力 | 说明 |
|---|---|---|
| 🔌 | **无侵入式扩展** | 保持现有 19 个 Tool 名称和参数，数据源选择由请求上下文完成 |
| 🧭 | **智能路由** | 同时支持 Tushare、Qveris、Twingly、恒生聚源、Binance 与公开数据源 |
| 🔁 | **自动降级** | 首选来源未覆盖、超时、限流或不可用时按优先级继续尝试 |
| 🏷️ | **来源透明** | 每次返回都标注实际数据来源；发生降级时同时返回完整路由 |
| 🛡️ | **请求级隔离** | HTTP Key 通过 AsyncLocalStorage 隔离，日志统一脱敏 |
| 📈 | **多市场覆盖** | A 股、港股、美股、指数、基金、债券、期货、外汇、宏观与加密资产 |
| 🏦 | **恒生聚源** | 配置 Token 后，常用工具直接可用，另有 608 个只读接口可按关键词查找和调用，[用法](#gildata) |
| 🆓 | **免 Key 公开数据** | 预测市场、加密行情、美股公告与财报、美债与政策利率、期货持仓、各国宏观、外汇，开箱即用 |
| 🧮 | **技术指标引擎** | 自动预取历史，支持自写公式、K 线形态、Alpha 因子和技术面速览。[计算口径](docs/calculation-methods.md) |
| 🚀 | **双传输模式** | 同时支持本地 stdio 与远程 Streamable HTTP |

<a id="routing"></a>

## 🧭 数据源路由

```mermaid
flowchart LR
    C[AI / MCP Client] -->|现有 19 个 Tools| R{FinanceMCP Router}
    R -->|默认优先| T[Tushare]
    R -->|全球新闻| G[Twingly]
    R -->|可选扩展| Q[Qveris]
    R -->|可选扩展| H[恒生聚源]
    R -->|目录：提及量与情绪| A[AssetFeed] --> O
    R -->|Crypto| B[Binance]
    R -->|行情与目录| F[本地因子引擎及缓存]
    R -->|调用方提供的事实| D[本地版本回放与财报核对] --> O
    T & H & B --> F --> O
    R -->|News / Time| L[公开源与本地计算]
    Q -. 未覆盖 / 超时 / 限流 .-> T
    T -. 不适用 .-> B
    T & G & Q & H & B & L --> O[来源标注后的统一 MCP 结果]
```

### HTTP 请求头

```http
X-Tushare-Token: YOUR_TUSHARE_TOKEN
X-Qveris-Api-Key: YOUR_QVERIS_API_KEY
X-Twingly-Api-Key: YOUR_TWINGLY_API_KEY
X-Gildata-Token: YOUR_GILDATA_TOKEN
X-Assetfeed-Api-Key: YOUR_ASSETFEED_API_KEY
X-Finance-Source-Priority: twingly,qveris,tushare,binance,gildata
```

默认优先级：

```text
tushare,twingly,qveris,binance,gildata
```

路由行为：

1. 只传一种凭证时，优先使用该凭证对应的数据源。
2. 同时传入多种凭证时，默认 Tushare 优先；新闻工具随后尝试 Twingly，再尝试 Qveris 与公共源。
3. `X-Finance-Source-Priority` 可按请求调整顺序；未知项忽略、重复项去重、遗漏项按默认顺序补齐。
4. 首选数据源接口未覆盖或调用失败时自动降级；正常空结果不会触发重复请求。
5. Qveris 内部执行 **Discover → Inspect → Probe → Call**，每次 MCP 请求最多执行一次可能计费的 Call。

返回示例：

```text
数据来源: Tushare
数据源路由: Qveris（接口未覆盖） → Tushare（成功）

原有工具结果……
```

> [!NOTE]
> Qveris 是可选扩展。未提供 `X-Qveris-Api-Key` / `QVERIS_API_KEY` 时不会调用 Qveris，也不会消耗 credits。接口契约参见 [Qveris REST API](https://qveris.ai/docs/rest-api)。

> [!NOTE]
> Twingly 是可选的全球新闻源。未提供 `X-Twingly-Api-Key` / `TWINGLY_API_KEY` 时不会调用。FinanceMCP 只返回标题、来源、时间、文章与站点标识、URL、语言/地区、栏目和去重元数据，不返回或持久化文章全文。

> [!NOTE]
> 恒生聚源是可选扩展。未提供 `X-Gildata-Token` / `GILDATA_TOKEN` 时不会调用。配置后，可用已有的三个目录工具 `data_api_search` / `data_api_describe` / `data_api_call` 查找并调用聚源的只读接口。覆盖范围和 Token 申请见 [恒生聚源 Token](#gildata)。

### 免 Key 公开数据

Polymarket、SEC EDGAR、美国财政部、纽约联储、CFTC、世界银行、Frankfurter、Alternative.me、Bitpont 和 Binance 不需要任何凭证，同样通过这三个目录工具使用。不管接入多少数据源，工具列表只增加这三个；搜索时先匹配市场和业务，同等条件下免费优先。接口清单、国内连通情况和使用条款见 [docs/open-data-sources.md](docs/open-data-sources.md)。

例如，搜索“USDC 存款利率”，或向 `data_api_call` 传入 `{"name":"bitpont.aave_usdc","arguments":{}}`，对比 Ethereum 和 Base 上 Aave V3 原生 USDC 的存款 APY、浮动借款 APR 和可用流动性。只查一条链时，在 `arguments` 中指定 `network` 为 `ethereum` 或 `base`。只返回当前快照，不需要钱包地址。

### 自己决定开哪些、关哪些

所有数据源默认开启。不想用的写进环境变量 `FINANCE_DISABLED` 或请求头 `X-Finance-Disabled`，可以是数据源 ID，也可以是工具名：

```text
FINANCE_DISABLED=polymarket,alternativeme,fund_data
```

工具列表、数据源路由和搜索范围会立即跟着变。服务端和请求两边的设置会合并，请求只能多关，不能打开服务端关掉的。想把免 Key 目录和三个目录工具整体关掉，设置 `FINANCE_TOOL_PROFILE=core`。

数据源 ID：`tushare`、`twingly`、`qveris`、`gildata`、`binance`、`web`、`local`、`factors`、`fundamentals`、`polymarket`、`alternativeme`、`assetfeed`、`bitpont`、`secedgar`、`ustreasury`、`nyfed`、`cftc`、`worldbank`、`frankfurter`。

### 按数据形状自适应展示

表格由统一的展示层排版：单行显示为字段清单，各行相同的列只在表头上方写一次，列太多时按重要性保留，凡有省略都会写明。用工具参数 `view`、请求头 `X-Finance-View` 或环境变量 `FINANCE_VIEW` 选择 `auto`（默认）、`compact`（窄屏）或 `full`（不省略）。详见 [docs/tool-availability.md](docs/tool-availability.md)。

### 按凭证动态显示 Tools

`tools/list` 按当前请求的凭证筛选常用工具。只传 Twingly Key 时展示两个新闻工具，只传恒生聚源 Token 时展示它覆盖的 5 个常用工具。多个来源取并集。没有凭证时展示公共数据源与本地工具。AssetFeed 仅增加目录条目，不影响常用工具。目录开启时，`data_api_search` 的说明会列出可搜索的范围。`tools/call` 也执行相同校验。

<a id="providers"></a>

## 🔑 数据源与 API 获取

| 数据源 | 是否需要凭证 | 官方获取入口 | FinanceMCP 配置 |
|---|---|---|---|
| **Tushare Pro** | 需要 Token | [注册账号](https://tushare.pro/document/1?doc_id=38) · [获取 Token](https://tushare.pro/document/1?doc_id=39) | stdio：`TUSHARE_TOKEN`；HTTP：`X-Tushare-Token` |
| **Qveris** | 需要 API Key | [Dashboard / API Keys](https://qveris.ai/account?page=api-keys) · [官方文档](https://qveris.ai/docs) | stdio：`QVERIS_API_KEY`；HTTP：`X-Qveris-Api-Key` |
| **Twingly News Search** | 需要 API Key | [Dashboard / API Key](https://app.twingly.com/) · [News API](https://www.twingly.com/news-api/) | stdio：`TWINGLY_API_KEY`；HTTP：`X-Twingly-Api-Key` |
| **恒生聚源** | 需要 Token | [注册 / 获取密钥](https://ufe.gildata.com/allInDataTest/gildata-personal-center/#/login) · [官网](https://www.gildata.com/) | stdio：`GILDATA_TOKEN`；HTTP：`X-Gildata-Token` |
| **AssetFeed** | 需要 API Key | [API 说明](https://assetfeed.com/market-data/api) | stdio：`ASSETFEED_API_KEY`；HTTP：`X-Assetfeed-Api-Key` |
| **Binance Public API** | **不需要** | [Spot REST API 文档](https://developers.binance.com/docs/binance-spot-api-docs/rest-api) | 无需配置；加密资产行情自动使用公开接口 |
| **其他公开数据** | **不需要** | [清单与条款](docs/open-data-sources.md) | 无需配置；可选 `SEC_USER_AGENT` |
| **百度新闻** | **不需要** | 无需申请 API | 无需配置；`finance_news` 使用公开新闻检索 |
| **本地系统时钟** | **不需要** | 无 | 无需配置；仅供 `current_timestamp` 使用 |

### Tushare Token

1. 在 [Tushare](https://tushare.pro/) 注册并登录。
2. 进入 **个人中心 → 账号与 TOKEN**，复制 Token；完整步骤见 [官方 Token 指南](https://tushare.pro/document/1?doc_id=39)。
3. 将 Token 写入本地 `TUSHARE_TOKEN`，或在远程 MCP 请求中通过 `X-Tushare-Token` 传递。

> [!TIP]
> 🎓 **Tushare 高校学生认证可免费获得 2000 积分。** 当前官方流程要求完善学校和个人资料、加入高校用户群，并向管理员提交学生证或学信网截图及 Tushare ID。入口与最新步骤见 [学生免费积分获取](https://tushare.pro/document/1?doc_id=360)。Tushare 服务协议同时说明，高校学生和教师完成身份确认后分别可获得 **2000 / 5000 积分**权限。不同接口的积分门槛与频次不同，请以对应接口文档和[积分权限页面](https://tushare.pro/weborder/#/permission)为准。

### AssetFeed API Key

可选。配置后，`data_api_search` 能找到 `assetfeed.crowd_attention`：股票、ETF、加密货币、外汇或商品每天的提及次数和 0–100 情绪指数。加密货币和大宗商品要传英文 slug（如 `bitcoin`），并写明 `asset_class`。默认取 7 天，免费版最多 7 天。搜索和查看入参不消耗 AssetFeed 额度，取数时最多发送两次计费请求。数据有延迟，不含价格，不是交易信号。接口按其[公开文档](https://assetfeed.com/docs/market-data)对接，尚未用真实 Key 验收。

```json
{"name": "assetfeed.crowd_attention", "arguments": {"symbol": "NVDA"}}
```

### Qveris API Key

1. 登录 [Qveris](https://qveris.ai/)，打开 [Dashboard / API Keys](https://qveris.ai/account?page=api-keys)。
2. 创建并复制 API Key。Qveris 当前为新账号提供 1000 credits；Discover、Inspect 免费，实际 Call 可能按能力计费。
3. 将 Key 写入本地 `QVERIS_API_KEY`，或在远程 MCP 请求中通过独立的 `X-Qveris-Api-Key` 传递。

### Twingly API Key

1. 登录 [Twingly Dashboard](https://app.twingly.com/)，从右上角复制 API Key 并确认剩余额度。
2. 将 Key 写入本地 `TWINGLY_API_KEY`，或在远程 MCP 请求中通过独立的 `X-Twingly-Api-Key` 传递。
3. Twingly 仅作为 `finance_news` 与 `hot_news_7x24` 的可选上游；认证失败、限流、服务异常或无匹配结果时按配置自动回退。调用方参数校验失败不会回退到语义不同的新闻源。
4. `finance_news` 默认把空格分隔的内容作为多个必含词；需要精确短语时使用双引号，例如 `"Federal Reserve" inflation`。Twingly 最多接受 250 个组合词项，请求正文最多 16 KiB（按 UTF-8 字节计）；超出任一限制都会在发送上游请求前明确报错。
5. Twingly 单次最多返回 250 条新闻。`tools/list` 在 Twingly 是当前首选新闻源时会把 `hot_news_7x24.limit` 的 schema 上限设为 250；其他数据源可继续公布自身上限。

<a id="gildata"></a>

### 恒生聚源 Token

1. 在[恒生聚源个人中心](https://ufe.gildata.com/allInDataTest/gildata-personal-center/#/login)注册，从 **账户概览** 复制 API 密钥。调用会消耗你账户里的 MCP 聚粒，价格和额度以聚源页面为准。
2. 将密钥写入本地 `GILDATA_TOKEN`，或在远程 MCP 请求中通过独立的 `X-Gildata-Token` 传递。
3. FinanceMCP 连接的是聚源的**裸接口版** MCP。如果提示没有权限，请联系聚源（service@gildata.com）确认你的密钥已开通裸接口版。

配置后有两种用法：

| 用法 | 范围 |
|---|---|
| 常用工具，参数不变 | `stock_data`：A 股、港股、美股日、周、月线及技术指标<br>`index_data`：境内指数日、周、月线及技术指标<br>`company_performance`：A 股公司简介，利润表、资产负债表、现金流量表核心科目<br>`macro_econ`：CPI、PPI、GDP、货币供应量、PMI、社会融资规模<br>`finance_news`：按关键词查新闻 |
| 目录工具，按需查找 | 聚源开放的全部只读接口，2026-12-24 实测为 **608 个**，涵盖股票、基金、债券、指数、港股、美股、期货期权、宏观行业、财务和资讯公告。数量由聚源决定，以你的密钥实际可见为准 |

目录工具的用法：先用 `data_api_search` 搜关键词（例如“龙虎榜”），再用 `data_api_describe` 看参数，最后用 `data_api_call` 取数。接口再多，工具列表也只多这三个。

**减少模型上下文占用**。配置聚源后，默认按当前数据源收窄上述五个工具的参数和示例。只配置聚源时，公司财务只列公司简介和三张核心报表，需传 `ts_code`。公开源仍可用，例如未关闭 Binance 时还能查加密资产。配置其他数据源会合并它们支持的组合。日线接口不会代替周线或月线回答。具体权限仍由上游决定。

其他配置也可设置 `FINANCE_TOOL_PROFILE=lean` 或请求头 `X-Finance-Tool-Profile: lean` 启用精简说明。`full` 尽量保留详细说明，不再展示没有可用数据源的枚举；`core` 关闭目录。它们与结果排版参数 `view` 独立。

已知市场时可调用 `data_api_search`，例如 `{"query":"港股公司简介","detail":"schema"}`。返回首选接口的完整入参和其他候选名称。只有弱匹配时，返回摘要表格和提示，不附调用参数。核对市场与业务后可直接用 `data_api_call`。换候选时再调用 `data_api_describe`。省略 `detail` 仍返回原摘要表格。

`data_api_describe` 的 `name` 也可用数组，例如 `{"name":["factors.list","secedgar.filings"]}`。批量结果按首次出现的顺序去重，个别接口不可用时保留其他结果。调用已知接口时，如果入参校验失败，错误消息会附上当前可见的 JSON Schema。

常用工具的路由结果在 `structuredContent` 中提供 `source`、`route` 和 `status`。例如，大宗交易或龙虎榜查完没有记录是 `no_records`，不再换源；`uncovered` 表示数据源不能确认覆盖，会尝试后备源；`failed` 表示查询失败。参数错误需修改后重试。

对 A 股日线，`stock_data` 可指定 `adjust` 为 `qfq`、`hfq` 或 `none`。省略时，Tushare 因子齐全才前复权，聚源返回原价，Qveris 口径未知。要保留 v5.5 的前复权需求，请传 `adjust: "qfq"`。`structuredContent.basis` 标明口径、基准日、频率和单位。Tushare 和聚源的 `_meta["finance-mcp/dailyQuote"]` 提供请求代码、区间和日期升序的行情序列，不受表格展示行数限制。详见[口径与迁移](docs/tool-availability.md)和[双源核验](test/docs/quote-validation.md)。

### 无 Key 数据源

- **Binance**：FinanceMCP 当前只调用安全类型为 `NONE` 的公开行情接口，使用官方纯行情域名 `data-api.binance.vision`，不需要 Binance 账号、API Key 或交易权限。
- **百度新闻**：使用公开新闻搜索，不需要开发者凭证；若网络或上游检索不可用，可按配置的优先级尝试 Qveris 新闻能力。

> [!WARNING]
> 不要把真实 Token / API Key 写进 README、MCP 配置示例或提交到 Git。推荐使用 `.env`、客户端环境变量或每次 HTTP 请求的 Header。

<a id="quick-start"></a>

## 🚀 快速开始

### npm / stdio

```bash
npx -y finance-mcp
```

Claude Desktop、Cursor 等本地 MCP 客户端配置：

```json
{
  "mcpServers": {
    "finance-mcp": {
      "command": "npx",
      "args": ["-y", "finance-mcp"],
      "env": {
        "TUSHARE_TOKEN": "YOUR_TUSHARE_TOKEN",
        "QVERIS_API_KEY": "YOUR_QVERIS_API_KEY",
        "TWINGLY_API_KEY": "YOUR_TWINGLY_API_KEY",
        "GILDATA_TOKEN": "YOUR_GILDATA_TOKEN",
        "ASSETFEED_API_KEY": "YOUR_ASSETFEED_API_KEY",
        "FINANCE_SOURCE_PRIORITY": "tushare,twingly,qveris,binance,gildata"
      }
    }
  }
}
```

### Streamable HTTP

公网托管 Endpoint 当前暂停。新域名确认前，请使用上面的本地 stdio 配置，或自行部署 Streamable HTTP 服务：

```json
{
  "mcpServers": {
    "finance-mcp": {
      "type": "streamableHttp",
      "url": "https://your-finance-mcp.example/mcp",
      "timeout": 600,
      "headers": {
        "X-Tushare-Token": "YOUR_TUSHARE_TOKEN",
        "X-Qveris-Api-Key": "YOUR_QVERIS_API_KEY",
        "X-Twingly-Api-Key": "YOUR_TWINGLY_API_KEY",
        "X-Gildata-Token": "YOUR_GILDATA_TOKEN",
        "X-Assetfeed-Api-Key": "YOUR_ASSETFEED_API_KEY",
        "X-Finance-Source-Priority": "twingly,qveris,tushare,binance,gildata"
      }
    }
  }
}
```

凭证均可选，请删除不用的示例项。`Authorization: Bearer ...` 与 `X-Api-Key` 继续兼容为 Tushare Token；Qveris、Twingly、恒生聚源和 AssetFeed 使用各自的独立请求头。

<details>
<summary><strong>环境变量</strong></summary>

| 变量 | 默认值 | 说明 |
|---|---|---|
| `TUSHARE_TOKEN` | 空 | Tushare 凭证 |
| `QVERIS_API_KEY` | 空 | Qveris 凭证 |
| `QVERIS_BASE_URL` | `https://qveris.ai/api/v1` | Qveris REST API 地址 |
| `TWINGLY_API_KEY` | 空 | Twingly News Search 凭证 |
| `TWINGLY_BASE_URL` | `https://data.twingly.net/news/b/search/v1/search` | Twingly News Search API 地址 |
| `GILDATA_TOKEN` | 空 | 恒生聚源凭证 |
| `ASSETFEED_API_KEY` | 空 | AssetFeed 目录凭证，查询会消耗额度 |
| `FINANCE_SOURCE_PRIORITY` | `tushare,twingly,qveris,binance,gildata` | stdio 或服务端默认优先级 |
| `FINANCE_DISABLED` | 空 | 关闭指定的数据源或工具，逗号分隔 |
| `FINANCE_TOOL_PROFILE` | `auto` | 工具说明与目录：`auto` / `lean` / `core` / `full` |
| `FINANCE_VIEW` | `auto` | 表格展示：`auto` / `compact` / `full` |
| `PORT` | `3000` | HTTP 服务端口 |
| `MCP_HTTP_HOST` | `127.0.0.1` | HTTP 监听地址；容器部署使用 `0.0.0.0` |
| `MCP_ALLOWED_HOSTS` | 回环地址白名单 | 逗号分隔的 Host 主机名白名单（不含端口）；非回环部署建议显式配置 |
| `MCP_ALLOWED_ORIGIN_HOSTS` | 回环主机名 | MCP 2026-07-28 HTTP 请求允许的浏览器 Origin 主机名，逗号分隔，不含协议和端口 |
| `FINANCE_LIST_TTL_MS` | `60000` | 新版发现与工具列表的私有缓存有效期（正整数毫秒）；切换凭证、配置或版本后请重新拉取 |

</details>

#### 自建远程实例（可选）

当前不提供官方在线 Endpoint。如果你需要一个独立的 `/mcp` 地址，仓库根目录的
`Dockerfile` 可以直接部署：启动命令是 `node build/httpServer.js`，监听 `0.0.0.0`，
从环境变量读取 `PORT`，并提供 `GET /health`。后续若启用新的官方域名，将在本仓库公告。

[docs/deploy-dockhold.md](docs/deploy-dockhold.md) 以 [Dockhold](https://dockhold.eu)
为例（只是其中一种托管方式，并非关联或推荐平台），说明 HTTPS 端点、`TUSHARE_TOKEN`
与 `QVERIS_API_KEY` 的存放位置，以及为什么在公网可访问时强烈建议设置
`MCP_ALLOWED_HOSTS`。

<a id="tools"></a>

## 🧰 19 个 MCP Tools

| Tool | 功能 | 数据源 / 接口商 |
|---|---|---|
| `current_timestamp` | UTC+8 当前时间戳 | 本地系统时钟 |
| `finance_news` | 财经新闻关键词检索 | Twingly* · 百度新闻 · Qveris* · 恒生聚源 |
| `stock_data` | 多市场历史行情与技术指标 | Tushare Pro · Qveris* · 恒生聚源（日、周、月线） · Binance Public API（加密资产） |
| `stock_data_minutes` | A 股与加密资产分钟 K 线及指标 | Tushare Pro · Qveris* · Binance Public API（加密资产） |
| `index_data` | 指数行情、基本信息与估值 | Tushare Pro · Qveris* · 恒生聚源（日、周、月线） |
| `macro_econ` | GDP、CPI、PPI、PMI、Shibor、LPR、Libor、Hibor 等 | Tushare Pro · Qveris* · 恒生聚源（部分指标） |
| `company_performance` | A 股公司、财务、分红、股东与估值数据 | Tushare Pro（含正式合并报表日终筛选）· Qveris* · 恒生聚源（简介与三张报表） |
| `company_performance_hk` | 港股利润表、资产负债表与现金流量表 | Tushare Pro · Qveris* |
| `company_performance_us` | 美股财务报表与指标 | Tushare Pro · Qveris* |
| `fund_data` | 基金净值、持仓、分红与基础资料 | Tushare Pro |
| `fund_manager_by_name` | 基金经理及管理基金查询 | Tushare Pro |
| `convertible_bond` | 可转债全生命周期数据 | Tushare Pro |
| `block_trade` | 大宗交易明细 | Tushare Pro |
| `money_flow` | 个股、大盘、行业与互联互通资金流 | Tushare Pro |
| `margin_trade` | 融资融券与转融券数据 | Tushare Pro |
| `csi_index_constituents` | CSI 指数表现、成分权重与财务摘要 | Tushare Pro · Qveris* |
| `dragon_tiger_inst` | 龙虎榜机构交易明细 | Tushare Pro |
| `hot_news_7x24` | 7×24 财经热点与内容去重 | Tushare Pro · Twingly* · Qveris* |
| `futures_data` | 期货会员持仓排名 | Tushare Pro |

> **Qveris\*** 是动态数据能力路由层，会按查询自动选择已接入的实际接口商（例如 Finnhub、Tiingo 等）；最终选中的接口商、能力 ID 与数据来源会随 Tool 结果一起返回。未标记 Qveris 的 Tool 会明确返回“接口未覆盖”，再降级到表内原生数据源。

## 历史财报与口径核对

把下面的参数交给 `data_api_call`，用 SEC 公开记录查询在指定日终已经提交的数值。优先使用稳定的 CIK；股票代码用当前映射解析。

```json
{"name":"secedgar.financial_concept","arguments":{"company":"1045810","concept":"EarningsPerShareDiluted","as_of":"2024-02-22","version":"latest","limit":1}}
```

A 股 `company_performance` 的 `as_of` 需要 Tushare 权限、单个代码和 `period`。只在来源返回的正式合并报表版本中选取，不能证明历史完整。未覆盖时不回退成今天的最新版。

本地目录 `fundamentals.resolve_listing`、`fundamentals.snapshot`、`fundamentals.reconcile` 分别匹配历史代码、按公开日和采集日重建快照、逐项核对口径。只使用调用方传入的记录，不需申请密钥；可用 `FINANCE_DISABLED=fundamentals` 关闭。详见[参数、样例和边界](docs/historical-research.md)。

服务端可显式设置 `FINANCE_TUSHARE_STATEMENT_HISTORY=1`，让 `company_performance` 的历史查询分别请求三类合并报表。默认关闭，会额外消耗接口额度。仅本地 `finance-snapshot append/replay` 使用版本库授权，配置见[版本库](docs/archive.md)。

通过 `data_api_describe` 查看下列接口的入参，再用 `data_api_call` 调用。可单独关闭，例如 `FINANCE_DISABLED=fundamentals.cash_flow_bridge`。MCP 不写文件；有留存权限时，可另用本地命令 `finance-snapshot` 冻结快照。

| 目录接口 | 用途 |
| --- | --- |
| `fundamentals.audit` | 对照同一主体、同一报告期的两组记录，区分精确相等、舍入区间重叠和实际差额，核对资产负债等式 |
| `fundamentals.current_ratio` | 用流动资产和流动负债核算流动比率，分母为零不填值 |
| `fundamentals.cash_flow_bridge` | 从合并净利逐项核到经营现金流，可对比相邻财年；单列缺失明细的残差 |

后两项当前仅适用于非金融企业的 US-GAAP 合并口径。见[原表算例和可运行输入](docs/historical-research.md#methods)。

## 📊 技术指标

```text
macd(12,26,9)   rsi(14)   kdj(9,3,3)   boll(20,2)   ma(5) ma(10) ma(20)
```

在 `stock_data`、`stock_data_minutes` 和 `index_data` 的行情请求里传 `indicators`。系统预取计算所需历史，只返回查询区间。参数可省略，分号后可以写公式，例如 `macd rsi(6,14) ma20; gap: close/ma(close,20)-1`。

通过目录源 `factors` 使用以下接口。用 `data_api_describe` 查看每个接口的输入，或把下面的 JSON 直接交给 `data_api_call`。默认配置下，Binance 公开行情无需密钥。

| 接口 | 用途 |
|---|---|
| `factors.list` | 按关键词或分类查名称、参数、公式和口径 |
| `factors.compute` | 单标的时间序列或多标的同日对比 |
| `factors.snapshot` | 技术面速览、形态和评级 |
| `factors.screen` | 按 `where` 过滤，用 `rank_by` 排序 |
| `factors.evaluate` | 信号日固定分组，默认次日开盘；`universe_mode=rolling` 接受调用方的全量成分快照与交易日历 |

```json
{"name":"factors.compute","arguments":{"codes":["BTCUSDT"],"factors":"rsi(14) ma(5) macd","start_date":"2025-10-07","end_date":"2025-10-10"}}
```

610 按定义计数，包含 WorldQuant 101、国泰君安 189（不含第 30、143 号）和 42 个 Qlib Alpha158 模板。周期与输出列不重复计数。行业中性化、基准和横截面排名需要相应数据或标的池。详见[计算口径](docs/calculation-methods.md)。

stdio 和 HTTP 默认将已结束交易日的行情与计算结果缓存在 `~/.finance-mcp/data`。行情按需补缺，计算结果按公式、实际输入和版本复用。用 `FINANCE_CACHE_DIR` 指定专用目录，`FINANCE_CACHE_MAX_MB` 调整空间预算（默认 2048 MiB，定期清理），`FINANCE_CACHE=off` 关闭磁盘缓存。

## 🛠️ 本地开发

```bash
git clone https://github.com/guangxiangdebizi/FinanceMCP.git
cd FinanceMCP
cp .env.example .env
npm ci
npm test
```

```bash
npm run start:stdio   # stdio
npm run start:http    # http://127.0.0.1:3000/mcp
```

`node_modules/` 与 `build/` 是本地生成物，不纳入 Git 跟踪。npm 发布时会通过 `prepare` 自动构建，仅打包运行所需的 `build/`。

<a id="security"></a>

## 🛡️ 安全设计

- API Key 仅从请求 Header 或环境变量读取，不写入仓库。
- HTTP 请求凭证按请求隔离，敏感 Header 在日志中显示为 `[REDACTED]`。
- `QVERIS_BASE_URL` 默认强制 HTTPS；仅 loopback 地址允许 HTTP 回归测试。
- Qveris 候选能力经过只读过滤、参数 Probe、响应大小限制与超时控制。
- `.env`、依赖目录、构建产物、日志和本地研究资料均由 Git ignore 规则管理。

<a id="stars"></a>

## ⭐ Star 趋势

<p align="center">
  <a href="https://github.com/guangxiangdebizi/FinanceMCP/stargazers">
    <img src="docs/assets/star-history.svg" alt="FinanceMCP GitHub Star History" width="920" />
  </a>
</p>

如果 FinanceMCP 对你有帮助，欢迎点一个 ⭐。趋势图由仓库自己的 GitHub Actions 每周一自动更新，也支持手动刷新；使用仓库临时 `GITHUB_TOKEN`，不依赖第三方 Star 抓取服务或长期凭证。

## 🤝 生态与贡献

<p align="center">
  <a href="https://glama.ai/mcp/servers/@guangxiangdebizi/my-mcp-server">
    <img width="380" height="200" src="https://glama.ai/mcp/servers/@guangxiangdebizi/my-mcp-server/badge" alt="FinanceMCP server card on Glama" />
  </a>
</p>

- FinanceMCP 可作为 [FinNote / MarkiNote](https://github.com/wink-wink-wink555/MarkiNote) 的金融数据后端。
- 在线体验：公网托管服务暂时停止，后续可能更换域名
- MCP 生态收录：[Glama](https://glama.ai/mcp/servers/@guangxiangdebizi/my-mcp-server) · [MCP Toplist](https://mcptoplist.com/server/pulsemcp%2Fguangxiangdebizi-finance-market-data)
- 视频教程：[FinanceMCP 完整使用指南](https://www.bilibili.com/video/BV1qeNnzEEQi/)
- Bug 与功能建议：[GitHub Issues](https://github.com/guangxiangdebizi/FinanceMCP/issues)

欢迎提交 Issue 或 Pull Request。新增数据能力时优先兼容现有聚合 Tool，避免一接口一 Tool 的表面扩张。

## 📄 License

[MIT](LICENSE)
