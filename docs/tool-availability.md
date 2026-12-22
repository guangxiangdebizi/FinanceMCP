# Credential-Scoped MCP Tools

FinanceMCP advertises only tools backed by sources available to the current
MCP request. The same source check runs before `tools/call`, so a client cannot
bypass discovery by submitting a hidden tool name directly.

## Source policy

- `tushare`: native market, macro, company, fund, flow, and futures tools.
- `qveris`: tools covered by the Qveris adapter's Discover/Inspect/Probe/Call
  route, including historical prices, indexes, macro data, company data, news,
  and CSI constituents.
- `binance`: public crypto price tools.
- `web`: public finance news.
- `local`: local-only utilities such as `current_timestamp`.

When a request carries one or more API credentials, only tools backed by those
credential sources are advertised. Explicit request credentials take priority
over server environment fallbacks, so a shared server-side token does not
expand another tenant's visible tool set.

When no credential is configured, only public and local tools are advertised.
For example:

- Qveris key only: Qveris-covered existing tools.
- Tushare token only: Tushare-backed tools.
- Both keys: the union of Tushare and Qveris-covered tools.

## Adding a source

1. Create `src/providers/<id>/index.ts` exporting a `DataProvider`
   (`src/providers/types.ts`): label, default priority, credentials, covered
   tools, `supports()` and `execute()`.
2. Add it to the list at the end of `src/providers/registry.ts`.

Tool visibility, credential extraction, log redaction, CORS headers, source
priority, routing and failure wording all follow from that registration. A
source with a `defaultPriority` of 1000 or more is a fixed fallback that callers
cannot reorder. `src/providers/extension.ts` lists optional extras, such as
additional header names for a credential.

`test/architecture.test.mjs` enforces the layering: providers do not import each
other or read `process.env`, and no other layer names a concrete source.
`test/provider-registration.test.mjs` shows a complete source registered once.
