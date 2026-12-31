<div align="center">
  <a href="https://github.com/guangxiangdebizi/FinanceMCP">
    <img src="LOGO/LOGO.png" alt="FinanceMCP Logo" width="250" />
  </a>

  <h1>FinanceMCP <sub>Synapse</sub></h1>

  <p><strong>Unified, routable, and attributable multi-market financial data for AI agents</strong></p>
  <p>19 stable MCP tools + keyless public data · Tushare / Qveris / Gildata / Binance · stdio + Streamable HTTP</p>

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
    <a href="#quick-start">Quick start</a> ·
    <a href="#routing">Routing</a> ·
    <a href="#providers">API access</a> ·
    <a href="#tools">Tools</a> ·
    <a href="#security">Security</a> ·
    <a href="#stars">Star history</a> ·
    <a href="README.md">中文</a>
  </p>
</div>

> [!WARNING]
> **Service status: the public hosted service is temporarily unavailable.** The former public domain has expired, so there is currently no official live demo or hosted `/mcp` endpoint. A replacement domain may be introduced later and will be announced in this repository. The npm package, local stdio usage, and self-hosted deployments are unaffected.

> [!IMPORTANT]
> **v5.0.0** adds Gildata and nine credential-free sources, each of which can be switched off with `FINANCE_DISABLED`. It also **corrects figures v4 got wrong**: MACD bars, RSI, Stock Connect flows, top-ten turnover, concept flows, PMI components and more, so results differ from v4. See [calculation methods](docs/calculation-methods.md) (Chinese). The 19 tool names and parameters are unchanged.
> **v5.0.1** says why a query failed (bad token, network error code, rate limit), warns about halted Binance pairs, and points `nano.USDT` at XNO.
> **v5.1.0** With Gildata, five common tools now use concise, source-aware schemas by default. Other configurations can opt in with `FINANCE_TOOL_PROFILE=lean`. Search with `detail="schema"` to include the top result’s input schema. Daily-only adapters reject weekly and monthly requests.
> **v5.2.0** A searchable library of 610 indicator and factor definitions, custom formulas, screens, factor evaluation and a local cache. Also fixes quote units, statement versions, fund holdings and upstream error reporting.
> **v5.3.0** MCP 2026-07-28 on HTTP and stdio, source-aware parameters in every profile, strict price adjustment, explicit empty-event results, batch catalog descriptions and Aave V3 USDC snapshots from Bitpont.
> **v5.4.0** [Point-in-time research](docs/historical-research.md): filing-day cutoffs, exact statement comparisons and signal-date factor cohorts. Group returns use a new methodology; rerun older studies before comparing.
> **v5.5.0** [Replay and audit](docs/historical-research.md#replay): freeze selected facts locally, verify the exact snapshot, check statement coverage and reconcile net income to operating cash flow. Rolling lists can now expire without backfilling gaps.
> **v5.6.0** [Scoped statement history](docs/archive.md), [dated editions and quarterly flows](docs/statement-validation.md), and [trading states in rolling universes](docs/universe-validation.md). Daily A-share calls without `adjust` restore v5.0.1 defaults. Specify the basis for cross-source comparisons.
> **v5.7.0** Optional [AssetFeed](#assetfeed-api-key) catalog entry for daily mentions and sentiment by asset. Discovery shows the credit cost before a call. Adding this key alone leaves public tools available.

> [!NOTE]
> To share model prompt/KV-cache routing and conversation lineage across Trae, Cursor, Claude Code, and Codex, optionally run the standalone [`finance-cache-gateway`](./docs/cache-gateway.md). It uses a separate process, port, and configuration; existing MCP tools, stdio, and `/mcp` behavior remain unchanged when it is not enabled.

## 🔗 Project Integration: FinNote Intelligent Financial Document System

FinanceMCP has been integrated with [MarkiNote](https://github.com/wink-wink-wink555/MarkiNote) to form **FinNote**, an end-to-end system for financial research, AI-assisted analysis, and intelligent document management. The project participated in the Shanghai Collegiate Computer Application Ability Competition and received a Second Prize.

🌐 **Live Demo: temporarily unavailable; the domain may change later**
📝 **MarkiNote: [https://github.com/wink-wink-wink555/MarkiNote](https://github.com/wink-wink-wink555/MarkiNote)**

Within the FinNote architecture, FinanceMCP acts as the core **financial data and MCP tool service layer**. Built with Node.js, Express, and the Model Context Protocol (MCP) SDK, it currently exposes 19 stable MCP tools that provide AI agents with access to stocks, funds, bonds, macroeconomic data, financial news, technical indicators, and multi-market financial data. It supports both local stdio and remote Streamable HTTP transports.

MarkiNote serves as the upper-layer **AI Agent-powered document and knowledge management system**, handling natural-language interaction, AI analysis presentation, Markdown document generation, editing, and long-term knowledge preservation. In the FinNote use case, MarkiNote accesses FinanceMCP through the HTTP / MCP service workflow, allowing real-time financial data capabilities to participate directly in the agent's reasoning and document-generation process.

The resulting workflow is:

**Natural-language request → AI Agent task understanding → FinanceMCP tool invocation → Multi-source financial data retrieval → AI-assisted analysis → Markdown document generation → Document management and knowledge preservation**

FinanceMCP can therefore be used not only as a standalone financial-data MCP server for MCP clients and AI agents such as Claude, Cursor, and Codex, but also as the financial data infrastructure behind higher-level AI applications such as FinNote, providing unified, structured, callable, and attributable financial data for intelligent research, financial analysis, and document-oriented agents.

## ✨ Highlights

| | Capability | Description |
|---|---|---|
| 🔌 | **Non-invasive extension** | Keeps the existing 19 tool names and schemas; routing happens in request context |
| 🧭 | **Intelligent routing** | Supports Tushare, Qveris, Twingly, Gildata, Binance, and public data sources |
| 🔁 | **Automatic fallback** | Continues by priority when a preferred source is unsupported, unavailable, rate-limited, or times out |
| 🏷️ | **Transparent attribution** | Every result identifies its source and includes the fallback route when one occurred |
| 🛡️ | **Request isolation** | HTTP credentials are isolated with AsyncLocalStorage and redacted from logs |
| 📈 | **Multi-market coverage** | China, Hong Kong, US, indices, funds, bonds, futures, FX, macro, and crypto |
| 🏦 | **Gildata (恒生聚源)** | With a token, regular tools work right away and 608 read-only interfaces can be searched and called, [see how](#gildata) |
| 🧮 | **Indicator engine** | Automatic history prefetch, formulas, candlestick patterns, alphas and technical snapshots |
| 🚀 | **Two transports** | Local stdio and remote Streamable HTTP |

<a id="routing"></a>

## 🧭 Data-source routing

```mermaid
flowchart LR
    C[AI / MCP Client] -->|Existing 19 tools| R{FinanceMCP Router}
    R -->|Default first| T[Tushare]
    R -->|Global news| G[Twingly]
    R -->|Optional extension| Q[Qveris]
    R -->|Optional extension| H[Gildata]
    R -->|Catalog: mentions and sentiment| A[AssetFeed] --> O
    R -->|Crypto| B[Binance]
    R -->|Quotes and catalog| F[Local factors and cache]
    R -->|Caller-supplied facts| D[Local vintage selection and reconciliation] --> O
    T & H & B --> F --> O
    R -->|News / Time| L[Public sources and local compute]
    Q -. Unsupported / timeout / rate limit .-> T
    T -. Not applicable .-> B
    T & G & Q & H & B & L --> O[Attributed MCP result]
```

### HTTP headers

```http
X-Tushare-Token: YOUR_TUSHARE_TOKEN
X-Qveris-Api-Key: YOUR_QVERIS_API_KEY
X-Twingly-Api-Key: YOUR_TWINGLY_API_KEY
X-Gildata-Token: YOUR_GILDATA_TOKEN
X-Assetfeed-Api-Key: YOUR_ASSETFEED_API_KEY
X-Finance-Source-Priority: twingly,qveris,tushare,binance,gildata
```

Default priority:

```text
tushare,twingly,qveris,binance,gildata
```

Routing behavior:

1. With one credential, FinanceMCP prefers the matching provider.
2. With multiple credentials and no custom order, Tushare remains first; news tools then try Twingly before Qveris and public sources.
3. `X-Finance-Source-Priority` changes the order per request; unknown values are ignored, duplicates removed, and omitted providers appended in default order.
4. Unsupported or failed preferred sources fall back automatically. A valid empty result does not trigger duplicate upstream calls.
5. Qveris runs **Discover → Inspect → Probe → Call**, with at most one potentially billable Call per MCP request.

Example result prefix:

```text
数据来源: Tushare
数据源路由: Qveris（不支持）→ Tushare（成功）

Existing tool output...
```

> [!NOTE]
> Qveris is optional. FinanceMCP does not call Qveris or consume credits unless `X-Qveris-Api-Key` / `QVERIS_API_KEY` is present. See the [Qveris REST API](https://qveris.ai/docs/rest-api).

> [!NOTE]
> Twingly is an optional global-news source and is never called without `X-Twingly-Api-Key` / `TWINGLY_API_KEY`. FinanceMCP returns only titles, attribution, timestamps, URLs, language/region, and deduplication metadata; it does not return or persist article bodies.

> [!NOTE]
> Gildata is optional and is never called without `X-Gildata-Token` / `GILDATA_TOKEN`. With a token, the existing `data_api_search`, `data_api_describe`, and `data_api_call` tools can find and call its read-only interfaces. See [Gildata token](#gildata) for coverage and sign-up.

### Adaptive tables

Sources that return tables share one layout layer. One row becomes a list of fields, repeated values are shown once above the table, less important columns are dropped first, and every omission is stated. Choose `auto` (default), `compact` (narrow screens), or `full` (nothing omitted) with the `view` argument, `X-Finance-View`, or `FINANCE_VIEW`. See [docs/tool-availability.md](docs/tool-availability.md).

### Credential-scoped tool discovery

`tools/list` filters the MCP catalog by credentials on the current request. A
Twingly-only request exposes the two existing news tools, a Qveris-only request exposes only tools covered by the Qveris adapter, and a
Tushare-only request exposes Tushare-backed tools; both credentials expose the
union. With no credential, only public and local tools are listed. `tools/call`
enforces the same scope.

<a id="providers"></a>

## 🔑 Data providers and API access

| Provider | Credential | Official access | FinanceMCP configuration |
|---|---|---|---|
| **Tushare Pro** | Token required | [Create an account](https://tushare.pro/document/1?doc_id=38) · [Get a Token](https://tushare.pro/document/1?doc_id=39) | stdio: `TUSHARE_TOKEN`; HTTP: `X-Tushare-Token` |
| **Qveris** | API key required | [Dashboard / API Keys](https://qveris.ai/account?page=api-keys) · [Documentation](https://qveris.ai/docs) | stdio: `QVERIS_API_KEY`; HTTP: `X-Qveris-Api-Key` |
| **Twingly News Search** | API key required | [Dashboard / API Key](https://app.twingly.com/) · [News API](https://www.twingly.com/news-api/) | stdio: `TWINGLY_API_KEY`; HTTP: `X-Twingly-Api-Key` |
| **Gildata (恒生聚源)** | Token required | [Sign up / get a key](https://ufe.gildata.com/allInDataTest/gildata-personal-center/#/login) · [Website](https://www.gildata.com/) | stdio: `GILDATA_TOKEN`; HTTP: `X-Gildata-Token` |
| **Other public data** | **Not required** | [Sources and terms](docs/open-data-sources.md) (Chinese) | No configuration; prediction markets, SEC filings, US Treasury and policy rates, CFTC positions, World Bank indicators, and FX through the three catalog tools; optional `SEC_USER_AGENT` |
| **AssetFeed** | API key | [API reference](https://assetfeed.com/market-data/api) | stdio: `ASSETFEED_API_KEY`; HTTP: `X-Assetfeed-Api-Key` |
| **Binance Public API** | **Not required** | [Spot REST API documentation](https://developers.binance.com/docs/binance-spot-api-docs/rest-api) | No configuration; crypto market data uses public endpoints automatically |
| **Baidu News** | **Not required** | No developer API application required | No configuration; used by `finance_news` |
| **Local system clock** | **Not required** | None | No configuration; used only by `current_timestamp` |

### Tushare Token

1. Register and sign in at [Tushare](https://tushare.pro/).
2. Open **Profile → Account and TOKEN**, then copy the Token. See the [official Token guide](https://tushare.pro/document/1?doc_id=39).
3. Set `TUSHARE_TOKEN` locally, or pass the Token in `X-Tushare-Token` for remote MCP requests.

> [!TIP]
> 🎓 **Verified university students can receive 2,000 Tushare points for free.** The current official process asks students to complete their school/profile information, join the university user group, and submit a student ID or CHSI verification screenshot together with their Tushare ID. Follow the latest instructions on the [student-points page](https://tushare.pro/document/1?doc_id=360). Tushare's service terms state that verified university students and teaching staff can receive **2,000 / 5,000 points**, respectively. Point thresholds and request limits vary by endpoint; check the relevant API documentation and the [permissions page](https://tushare.pro/weborder/#/permission).

### AssetFeed API Key

Optional. With a key set, `data_api_search` finds `assetfeed.crowd_attention`: daily mention counts and a 0–100 sentiment index for a stock, ETF, coin, currency pair or commodity. Coins and commodities take a slug such as `bitcoin` together with `asset_class`. It loads 7 days by default, the most the free plan allows. Search and description use no AssetFeed credits. Fetching data makes up to two requests against your credits. The data is delayed, has no prices and is not a trading signal. It follows the [public API reference](https://assetfeed.com/docs/market-data) and has not been checked with a live key yet.

```json
{"name": "assetfeed.crowd_attention", "arguments": {"symbol": "NVDA"}}
```

### Qveris API key

1. Sign in to [Qveris](https://qveris.ai/) and open [Dashboard / API Keys](https://qveris.ai/account?page=api-keys).
2. Create and copy an API key. Qveris currently includes 1,000 credits for new accounts; Discover and Inspect are free, while an actual Call may be billed by capability.
3. Set `QVERIS_API_KEY` locally, or pass it in the dedicated `X-Qveris-Api-Key` header for remote MCP requests.

### Twingly API key

1. Sign in to the [Twingly Dashboard](https://app.twingly.com/), then copy the API key shown in the top-right corner and check the remaining quota.
2. Set `TWINGLY_API_KEY` locally, or pass it in the dedicated `X-Twingly-Api-Key` header for remote MCP requests.
3. Twingly stays behind `finance_news` and `hot_news_7x24`; authentication failures, rate limits, service failures, and empty matches fall through to the next configured provider. Caller input validation failures do not fall through to a provider with different search semantics.
4. `finance_news` treats whitespace-separated input as required terms by default. Use double quotes for an exact phrase, for example `"Federal Reserve" inflation`. Twingly accepts at most 250 combined terms and a 16 KiB UTF-8 request body; either limit is validated before the upstream request is sent.
5. Twingly returns at most 250 documents per request. When Twingly is the current preferred news source, `tools/list` advertises 250 as the `hot_news_7x24.limit` schema maximum; other providers may advertise their own limits.

<a id="gildata"></a>

### Gildata token

1. Register in the [Gildata account center](https://ufe.gildata.com/allInDataTest/gildata-personal-center/#/login) (Chinese) and copy the API key from **账户概览** (Account overview). Calls consume the MCP credits of your own account; see Gildata's pages for prices and quotas.
2. Set `GILDATA_TOKEN` locally, or pass it in the dedicated `X-Gildata-Token` header for remote MCP requests.
3. FinanceMCP connects to Gildata's **raw-interface** MCP server (裸接口版). If access is refused, ask Gildata (service@gildata.com) whether your key covers it.

With a token there are two ways to use it:

| Use | Coverage |
|---|---|
| Regular tools, same parameters | `stock_data`: daily, weekly and monthly bars with indicators for A shares, Hong Kong and US<br>`index_data`: mainland index bars and indicators<br>`company_performance`: A-share company profile and the main items of the three statements<br>`macro_econ`: CPI, PPI, GDP, money supply, PMI, total social financing<br>`finance_news`: news by keyword |
| Catalog tools, on demand | Every read-only interface Gildata offers: **608** when checked on 2026-12-24, covering stocks, funds, bonds, indices, Hong Kong, US, futures and options, macro and industry data, financials, news and filings. Gildata decides the number; what counts is what your key can see |

Search with `data_api_search` (Chinese keywords work best, e.g. `龙虎榜`), read the parameters with `data_api_describe`, then fetch with `data_api_call`. The tool list grows by these three only, however many interfaces there are.

With Gildata configured, the five regular tools above automatically narrow their options and examples to the available sources. Gildata alone requires `ts_code` for the company profile and three core statements. Public sources such as Binance may still handle other markets. Daily-only adapters reject weekly and monthly requests. Set `FINANCE_TOOL_PROFILE=lean` or `X-Finance-Tool-Profile: lean` to use concise descriptions with other sources too. Use `full` for more detail without unavailable enum values or `core` to hide catalogs.

Pass `{"name":["factors.list","secedgar.filings"]}` to `data_api_describe` for a batch. Duplicate names are returned once, in input order. An unavailable entry does not hide the others. Argument errors from a known endpoint include its input schema when available.

Routed results report `source`, `route` and `status` in `structuredContent`. A complete event query with no records stops fallback. Unknown coverage or a failure tries the next source. For daily A-share prices, `stock_data` honors explicit `adjust` values (`qfq`, `hfq`, `none`) or reports why it cannot. Check `structuredContent.basis` for units and the actual reference date. Tushare and Gildata include a chronological series in `_meta["finance-mcp/dailyQuote"]` independent of the table view. See [source and adjustment rules](docs/tool-availability.md).

For example, `data_api_search` with `{"query":"港股公司简介","detail":"schema"}` includes the first candidate's input schema. If only weak suggestions remain, it returns the summary table with a warning instead. Check the market and topic before using `data_api_call`. Describe a different candidate if needed. Omitting `detail` keeps the summary table.


### Keyless providers

- **Bitpont**: call `data_api_call` with `{"name":"bitpont.aave_usdc","arguments":{}}` to compare Aave V3 native USDC supply APY, variable borrowing APR and pool liquidity on Ethereum and Base. Set `network` inside `arguments` to `ethereum` or `base` for one chain. Current snapshots only; no wallet address required. Disable with `FINANCE_DISABLED=bitpont`.
- **Binance**: FinanceMCP calls only public market-data endpoints on `data-api.binance.vision` with security type `NONE`; no Binance account, API key, or trading permission is required.
- **Baidu News**: public news search requires no developer credential. If the network or upstream search is unavailable, routing may try a Qveris news capability according to the configured priority.

> [!WARNING]
> Never put a live Token or API key in a README, checked-in MCP example, or Git commit. Use `.env`, client environment variables, or per-request HTTP headers.

<a id="quick-start"></a>

## 🚀 Quick start

### npm / stdio

```bash
npx -y finance-mcp
```

Local MCP configuration for Claude Desktop, Cursor, and similar clients:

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

The public hosted endpoint is currently unavailable. Until a replacement domain is announced, use the local stdio configuration above or deploy your own Streamable HTTP service:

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

All credentials are optional. Remove unused placeholders. `Authorization: Bearer ...` and `X-Api-Key` remain compatible Tushare token forms; Qveris, Twingly, Gildata and AssetFeed use dedicated headers.

<details>
<summary><strong>Environment variables</strong></summary>

| Variable | Default | Purpose |
|---|---|---|
| `TUSHARE_TOKEN` | empty | Tushare credential |
| `QVERIS_API_KEY` | empty | Qveris credential |
| `QVERIS_BASE_URL` | `https://qveris.ai/api/v1` | Qveris REST API base URL |
| `TWINGLY_API_KEY` | empty | Twingly News Search credential |
| `TWINGLY_BASE_URL` | `https://data.twingly.net/news/b/search/v1/search` | Twingly News Search API URL |
| `GILDATA_TOKEN` | empty | Gildata credential |
| `ASSETFEED_API_KEY` | empty | AssetFeed catalog key; calls use credits |
| `FINANCE_SOURCE_PRIORITY` | `tushare,twingly,qveris,binance,gildata` | Default stdio/server priority |
| `FINANCE_DISABLED` | empty | Sources or tools to switch off, comma-separated, e.g. `polymarket,fund_data`; also `X-Finance-Disabled` per request |
| `FINANCE_TOOL_PROFILE` | `auto` | Tool descriptions and catalog – `auto` / `lean` / `core` / `full` |
| `FINANCE_VIEW` | `auto` | Table layout: `auto` / `compact` / `full` |
| `PORT` | `3000` | HTTP server port |
| `MCP_HTTP_HOST` | `127.0.0.1` | HTTP bind address; containers use `0.0.0.0` |
| `MCP_ALLOWED_HOSTS` | loopback hostnames | Comma-separated hostname allowlist (without ports); recommended for non-loopback deployments |
| `MCP_ALLOWED_ORIGIN_HOSTS` | loopback hostnames | Allowed browser Origin hostnames on MCP 2026-07-28 HTTP requests, comma-separated without scheme or port |
| `FINANCE_LIST_TTL_MS` | `60000` | Positive integer milliseconds for private discovery and list hints. Refresh after credentials, settings or versions change. |

</details>

#### Run your own remote instance (optional)

There is currently no official hosted endpoint. If you want a dedicated `/mcp`
URL of your own, the root `Dockerfile` deploys as-is: it starts
`node build/httpServer.js`, binds `0.0.0.0`, reads `PORT` from the environment,
and answers `GET /health`. Any future official domain will be announced in this
repository.

[docs/deploy-dockhold.md](docs/deploy-dockhold.md) is a worked example on
[Dockhold](https://dockhold.eu), one managed host among others and not an
affiliated or preferred one, covering the HTTPS endpoint, where `TUSHARE_TOKEN`
and `QVERIS_API_KEY` go, and why `MCP_ALLOWED_HOSTS` is strongly recommended
once the server is publicly reachable.

<a id="tools"></a>

## 🧰 19 MCP tools

| Tool | Purpose | Data provider / API |
|---|---|---|
| `current_timestamp` | Current UTC+8 timestamp | Local system clock |
| `finance_news` | Financial-news keyword search | Twingly* · Baidu News · Qveris* · Gildata |
| `stock_data` | Multi-market history and technical indicators | Tushare Pro · Qveris* · Gildata (daily, weekly, monthly) · Binance Public API (crypto) |
| `stock_data_minutes` | China A-share and crypto intraday bars and indicators | Tushare Pro · Qveris* · Binance Public API (crypto) |
| `index_data` | Index history, metadata, and valuation | Tushare Pro · Qveris* · Gildata (daily, weekly, monthly) |
| `macro_econ` | GDP, CPI, PPI, PMI, Shibor, LPR, Libor, Hibor, and more | Tushare Pro · Qveris* · Gildata (some indicators) |
| `company_performance` | China company, statement, dividend, ownership, and valuation data | Tushare Pro · Qveris* · Gildata (profile and statements) |
| `company_performance_hk` | Hong Kong income, balance-sheet, and cash-flow statements | Tushare Pro · Qveris* |
| `company_performance_us` | US financial statements and indicators | Tushare Pro · Qveris* |
| `fund_data` | Fund NAV, holdings, dividends, and profiles | Tushare Pro |
| `fund_manager_by_name` | Fund-manager and managed-fund lookup | Tushare Pro |
| `convertible_bond` | Convertible-bond lifecycle data | Tushare Pro |
| `block_trade` | Block-trade details | Tushare Pro |
| `money_flow` | Stock, market, sector, and cross-border flows | Tushare Pro |
| `margin_trade` | Margin financing, securities lending, and refinancing | Tushare Pro |
| `csi_index_constituents` | CSI performance, weights, and financial summaries | Tushare Pro · Qveris* |
| `dragon_tiger_inst` | Dragon-Tiger institutional trades | Tushare Pro |
| `hot_news_7x24` | Deduplicated 7×24 financial headlines | Tushare Pro · Twingly* · Qveris* |
| `futures_data` | Futures-member position rankings | Tushare Pro |

> **Qveris\*** is a dynamic capability-routing layer. It selects an integrated upstream provider for each request (for example, Finnhub or Tiingo) and returns the chosen provider, capability ID, and source attribution with the Tool result. Tools without Qveris in this table report the capability as unsupported before falling back to their listed native provider.

## Historical statements and reconciliation

Pass the following to `data_api_call` to select the latest available filing as of a day. A CIK avoids resolving a historical ticker with today's mapping.

```json
{"name":"secedgar.financial_concept","arguments":{"company":"1045810","concept":"EarningsPerShareDiluted","as_of":"2024-02-22","version":"latest","limit":1}}
```

For Chinese A shares, `company_performance` requires Tushare access, one symbol and an exact `period` to use `as_of`. It selects only returned consolidated statement versions. No fallback to a current-only feed or guarantee of complete revision history.

Use `fundamentals.resolve_listing`, `fundamentals.snapshot` and `fundamentals.reconcile` through the catalog to work with your own mappings or observations. No additional key is required. Set `FINANCE_DISABLED=fundamentals` to disable. See the [input examples and research limitations](docs/historical-research.md).

To query three consolidated statement types for historical `company_performance` requests, opt in with `FINANCE_TUSHARE_STATEMENT_HISTORY=1` on the server. This consumes additional provider quota and is off by default. Archive grants apply only to the local `finance-snapshot append/replay` commands.

Inspect the following endpoints with `data_api_describe`, then use `data_api_call`.
To opt out individually, set e.g. `FINANCE_DISABLED=fundamentals.cash_flow_bridge`.
MCP does not store the records. The separate `finance-snapshot` CLI can freeze them locally when retention is permitted.

| Catalog endpoint | Purpose |
| --- | --- |
| `fundamentals.audit` | Compare two supplied sets for one issuer and period. Check coverage, exact and rounding-only matches, differences and the balance equation. |
| `fundamentals.current_ratio` | Divide current assets by current liabilities. A zero denominator produces no ratio. |
| `fundamentals.cash_flow_bridge` | Reconcile consolidated net income to operating cash flow. Show the unexplained residual and optional changes between adjacent fiscal years. |

The last two methods currently cover consolidated US-GAAP statements of nonfinancial companies only. See [worked examples](docs/historical-research.md#methods).

## 📊 Technical indicators

```text
macd(12,26,9)   rsi(14)   kdj(9,3,3)   boll(20,2)   ma(5) ma(10) ma(20)
```

Pass `indicators` to price requests in `stock_data`, `stock_data_minutes` and `index_data`. Only the requested range is shown after warm-up. Parameters are optional. Combine built-ins and expressions, e.g. `macd rsi(6,14) ma20; gap: close/ma(close,20)-1`.

The `factors` catalog exposes `factors.list` (definitions), `factors.compute` (series or cross-section), `factors.snapshot` (technical summary), `factors.screen` (filter and rank) and `factors.evaluate` (forward returns, next-open execution by default). Use `data_api_describe` for schemas. Pass this example to `data_api_call` with public Binance data enabled:

```json
{"name":"factors.compute","arguments":{"codes":["BTCUSDT"],"factors":"rsi(14) ma(5) macd","start_date":"2025-10-07","end_date":"2025-10-10"}}
```

The 610 definitions include 101 WorldQuant alphas, 189 GTJA alphas (excluding 30 and 143) and 42 Qlib Alpha158 templates. Periods and multiple outputs do not count as separate definitions. Some formulas require industry data, benchmarks or a universe.

Both transports cache historical bars and computed series in `~/.finance-mcp/data`. Only gaps and unsettled days are fetched again before expiry. Results depend on formula, input values and engine version. Set `FINANCE_CACHE_DIR` to a dedicated directory, `FINANCE_CACHE_MAX_MB` for the periodic eviction budget (default 2048 MiB), or `FINANCE_CACHE=off` to disable disk caching.

## 🛠️ Development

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

`node_modules/` and `build/` are generated locally and intentionally untracked. npm's `prepare` lifecycle builds the project before publishing, and only the required `build/` output enters the package tarball.

<a id="security"></a>

## 🛡️ Security

- API keys are read only from request headers or environment variables and never committed.
- HTTP credentials are isolated per request; sensitive headers are logged as `[REDACTED]`.
- `QVERIS_BASE_URL` requires HTTPS except for loopback regression tests.
- Qveris candidates pass read-only filtering, parameter probing, response-size limits, and timeouts.
- Git ignore rules cover `.env`, dependencies, build output, logs, and local research artifacts.

<a id="stars"></a>

## ⭐ Star history

<p align="center">
  <a href="https://github.com/guangxiangdebizi/FinanceMCP/stargazers">
    <img src="docs/assets/star-history.svg" alt="FinanceMCP GitHub Star History" width="920" />
  </a>
</p>

If FinanceMCP is useful to you, consider leaving a ⭐. The repository's own GitHub Actions refreshes this chart every Monday (or on demand) with its temporary `GITHUB_TOKEN`, without third-party stargazer scraping or long-lived credentials.

## 🤝 Ecosystem and contributions

<p align="center">
  <a href="https://glama.ai/mcp/servers/@guangxiangdebizi/my-mcp-server">
    <img width="380" height="200" src="https://glama.ai/mcp/servers/@guangxiangdebizi/my-mcp-server/badge" alt="FinanceMCP server card on Glama" />
  </a>
</p>

- FinanceMCP can serve as the financial-data backend for [FinNote / MarkiNote](https://github.com/wink-wink-wink555/MarkiNote).
- Live endpoint: public hosting is temporarily unavailable; the domain may change later
- MCP ecosystem listings: [Glama](https://glama.ai/mcp/servers/@guangxiangdebizi/my-mcp-server) · [MCP Toplist](https://mcptoplist.com/server/pulsemcp%2Fguangxiangdebizi-finance-market-data)
- Video guide: [Complete FinanceMCP tutorial](https://www.bilibili.com/video/BV1qeNnzEEQi/)
- Bugs and feature requests: [GitHub Issues](https://github.com/guangxiangdebizi/FinanceMCP/issues)

Issues and pull requests are welcome. New provider capabilities should extend the existing aggregate tools whenever possible rather than creating one public tool per upstream endpoint.

## 📄 License

[MIT](LICENSE)
