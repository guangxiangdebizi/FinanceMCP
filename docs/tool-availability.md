# Credential-Scoped MCP Tools

FinanceMCP advertises only tools backed by sources available to the current
MCP request. The same source check runs before `tools/call`, so a client cannot
bypass discovery by submitting a hidden tool name directly.

## Source policy

- `tushare`: native market, macro, company, fund, flow, and futures tools.
- `qveris`: tools covered by the Qveris adapter's Discover/Inspect/Probe/Call
  route, including historical prices, indexes, macro data, company data, news,
  and CSI constituents.
- `binance`: public crypto price tools, plus catalog interfaces.
- `polymarket`, `alternativeme`, `bitpont`, `secedgar`, `ustreasury`, `nyfed`, `cftc`,
  `worldbank`, `frankfurter`: credential-free catalog interfaces only; see
  [open-data-sources.md](open-data-sources.md).
- `assetfeed`: `assetfeed.crowd_attention` reports daily mention counts and a
  sentiment index. Set `ASSETFEED_API_KEY` or send `X-Assetfeed-Api-Key`.
  Search and description are local for this source. A call makes up to two
  requests against your credits. Missing observations are not zeroes.
  The adapter follows the [API reference](https://assetfeed.com/docs/market-data);
  live-key verification is pending.
- `gildata`: daily quotes (A share, Hong Kong, US, mainland indices), company
  profile and statements, macro series, news, and the full interface catalog.
- `web`: public finance news.
- `local`: local-only utilities such as `current_timestamp`.
- `fundamentals`: local listing resolution, snapshot verification, reconciliation,
  statement audit, current ratio and cash flow bridge using caller-supplied facts.
  No credentials, background ingestion or server persistence. To disable one local
  endpoint in search, describe and call, add its fully qualified name to
  `FINANCE_DISABLED` or `X-Finance-Disabled`. The offline archive CLI is separate.
- `factors`: local factor definitions and computations; data access depends on
  the enabled quote sources. See [historical research](historical-research.md).

When a request carries one or more API credentials, only tools backed by those
credential sources are advertised. Explicit request credentials take priority
over server environment fallbacks, so a shared server-side token does not
expand another tenant's visible tool set.

A keyed source that backs no tool of its own (`assetfeed`) only adds catalog
interfaces. Its key alone does not narrow the list, so the public tools stay.

When no credential is configured, only public and local tools are advertised.
For example:

- Qveris key only: Qveris-covered existing tools.
- Tushare token only: Tushare-backed tools.
- Both keys: the union of Tushare and Qveris-covered tools.

## Catalog tools

A source with hundreds of interfaces implements `catalog` instead of adding
tools. `tools/list` carries exactly three tools for all catalogs together:
`data_api_search`, `data_api_describe` and `data_api_call`. Credential-free
catalogs are open to every caller, because public data grants a tenant nothing
new; a keyed catalog is searched only while its credential is present. The
description of `data_api_search` lists what the current request can search.
Without `source`, search merges catalogs, preferring free interfaces for comparable
matches. A free interface limited to one market comes after the keyed ones when the
question names no market, and is left out when it names a different one. If nothing
covers enough of the question, the nearest free interfaces are returned with a note
that only part of the words match. Only interfaces that the source marks read-only
can be called, and arguments are validated against the interface schema before
anything is sent.

Everything is on by default. `FINANCE_DISABLED` or `X-Finance-Disabled` takes
source IDs and tool names to switch off. The two lists add up, so a request can
switch off more but never switch on what the server operator removed. A source
that is off is not listed, routed to or searched.

Use `FINANCE_TOOL_PROFILE` or `X-Finance-Tool-Profile` to select a profile.

- `auto` uses compact definitions for the five common tools backed by Gildata when it is configured, and for any of them that would otherwise offer a value no enabled source can take. Without a key, `stock_data` offers crypto only.
- `lean` applies those definitions to other sources too, with catalogs still available.
- `core` uses automatic common-tool definitions and hides catalogs.
- `full` keeps detailed descriptions where compatible with the available routes, and includes catalogs.

Each capability row represents one supported combination. A value is exposed if at
least one enabled route can take it. Conditional restrictions are explained in the
schema and checked together before dispatch. A source may still reject a request
for reasons such as account permissions or unsupported securities. A daily-only
route will no longer accept weekly or monthly requests and return daily prices.
Every tool carries `annotations.readOnlyHint: true`, because none of them writes,
trades or changes an account.

## Discovery over HTTP and stdio

Both transports use the same MCP server for the [2026-07-28 revision](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http).
Send the protocol version, client information and capabilities in each request's
`params._meta`. The HTTP POST must also include `Mcp-Protocol-Version`, `Mcp-Method`
and, for tool calls, `Mcp-Name`. Accept both JSON and event streams. Modern requests
do not create a session. The legacy HTTP handshake and empty resource/prompt lists
remain available for clients using earlier revisions.

`server/discover` and `tools/list` provide [private cache hints](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching)
for one minute by default (`FINANCE_LIST_TTL_MS`, positive integer). These are client
hints only: the server rebuilds the list per request. Never share caches across
credentials. Invalidate cached lists on changes to credentials, priority, disabled
sources, profile or server version. For browser clients on other hosts configure
`MCP_ALLOWED_ORIGIN_HOSTS` with the allowed hostnames for modern requests.

## When a source fails

The router asks the next source after every failure except one: `invalid_input`
means the arguments themselves are wrong, so the caller gets that message. A code or
parameter that only one source cannot handle is `unsupported`, and the search goes
on. Whether a tool failed is decided by a marker (`failed()` in
`src/utils/failure.ts`) or MCP's own `isError`, never by the wording of the text.
Routed results carry `structuredContent.status`, `source` (provider ID or null) and
`route` (ordered provider IDs, statuses and safe reasons). `data` and `no_records`
stop the search. Only a complete empty event response (block trades or top seats)
confirms no records. `uncovered` and `failed` try another provider. When only
ambiguous empty answers remain, a source's explanation may be retained as text;
check the status rather than inferring a zero from it.

### Daily A-share prices

Explicit `adjust` is a constraint, not a preference. Qveris cannot attest to its
dynamic endpoint's adjustment, so only implicit requests can use it. If omitted,
v5.6 restores the v5.0.1 daily defaults: Tushare uses forward adjustment only
with complete factors; Gildata returns raw prices. For explicit forward adjustment
when migrating from v5.5, set `adjust: "qfq"`. Inspect `structuredContent.basis`:
`adjust`, `baseDate`, `frequency`, `currency`, `volumeUnit` and `amountUnit`.
Unavailable metadata is marked unknown. The unadjusted basis has no reference day.
Forward adjustment uses the last observed trading day within the request, as in
[Tushare's formula](https://tushare.pro/document/2?doc_id=146). FinanceMCP's
`hfq` uses the first visible trading day, excluding indicator warm-up, not an
absolute inception factor. For explicit adjustment, when a factor is missing, the engine can
derive the step from the previous closing price and the exchange's ex-rights
reference. Rounded prices may differ between sources.

For Tushare and Gildata, `_meta["finance-mcp/dailyQuote"]` contains `code`, `start`, `end`, the basis,
`live`, `truncated` and the full fetched `series` within the requested date
range, oldest first. Units refer to this series, not the scaled text headers.
Volume is as traded in shares, amount in quote currency, missing numbers null.
See [Tushare's daily fields](https://tushare.pro/document/2?doc_id=27) for the
upstream units. A compact text view does not reduce the series. See the
[cross-feed validation protocol](../test/docs/quote-validation.md) (source checkout only).

## Catalog calls

`data_api_search` defaults to a summary table. With `detail: "schema"`, the text
after the source heading is JSON containing the top match, its `inputSchema`,
`alternatives` and `notes`. Only the first candidate carries a schema. If only
weak suggestions remain or schema lookup fails, inspect the summary table and
its warning instead. A search never changes the tool list. Include an explicit
market in the query when known.

`data_api_describe.name` accepts a string or an array of names. Arrays return
JSON after the heading, in first-occurrence order. Each item contains its own
source and input schema or an error. A supplied `source` applies to every name.
For endpoint argument errors, `data_api_call` returns the schema visible to the
same request when available; it never repeats the actual data call.

## Views

Sources that return tables are laid out by `src/render/` from the shape of the
data: one row becomes a list of fields, a value repeated in every row is shown
once above the table, and columns beyond the budget are dropped by priority.
Whatever is left out is stated under the table.

| View | Columns | Rows | Use |
|---|---|---|---|
| `auto` | 8 | 50 | default |
| `compact` | 4 | 20 | narrow screens; large amounts in 万 or 亿 |
| `full` | all | all, up to 200,000 characters | exports |

The `view` argument beats `X-Finance-View`, which beats `FINANCE_VIEW`. The
client's name is never used. `structuredContent` carries the same selection
with raw values.

## Adding a source

1. Create `src/providers/<id>/index.ts` exporting a `DataProvider`
   (`src/providers/types.ts`): label, default priority, credentials, covered
   tools, `supports()` and `execute()`.
2. Add it to the list at the end of `src/providers/registry.ts`.

A credential-free REST source needs only declarations; see
`createOpenProvider` in `src/providers/openCatalog.ts`.

Tool visibility, credential extraction, log redaction, CORS headers, source
priority, routing and failure wording all follow from that registration. A
source with a `defaultPriority` of 1000 or more is a fixed fallback that callers
cannot reorder. `src/providers/extension.ts` lists optional extras, such as
additional header names for a credential.

`test/architecture/architecture.test.mjs` enforces the layering: providers do not import each
other or read `process.env`, and no other layer names a concrete source.
`test/architecture/provider-registration.test.mjs` shows a complete source registered once.
