# Headless core

How Budget Terminal's services relate to Electron today, and what stands between them and
running without it. Saved-record rules are in [database.md](database.md), MCP in
[local-mcp.md](local-mcp.md), phone access in [mobile-access.md](mobile-access.md).

Audited on 2026-12-11 at commit `5771983f`.

## Summary

Most of the core is already plain Node. Of the 186 TypeScript modules in
`apps/desktop/electron/services/`, 171 never load Electron. `services/dispatcher.ts`, which runs
every data operation, has no static path to Electron at all. That is why the offline probes can
run it under `tsx`.

What is tied to Electron is the *start-up*: `main.ts` and `ipc/handlers.ts` do the wiring that
makes those services behave correctly.

## Which services import Electron

| Kind | Modules | Why |
| --- | --- | --- |
| Import Electron when loaded (14) | `agentsHost`, `appUpdates`, `articlePdf`, `browser`, `cloudSyncHost`, `diagnosticHost`, `launchOnStartup`, `marketApiKeysHost`, `mobileHost`, `mobileWindow`, `notificationsHost`, `telegramHost`, `windowState`, `youtubePlayer` | Windows, dialogs, notifications, `safeStorage`, `app.getPath` |
| Reach it through another module (1) | `mobileArticleArchive` (via `articlePdf`) | PDF rendering in a hidden window |
| Load it only when a function runs (3) | `hood`, `politics` (`net.fetch`), `mobileImages` (`nativeImage`) | Robinhood and Capitol Trades reject Node's TLS client; images are resized for phones |
| Use Electron types only (2) | `rendererStartup`, `rendererCacheShutdown` | Types are erased; useless without a window |
| Never load it | Everything else, including all four saved-data stores, every provider client, `dispatcher`, `cache`, `dataSession`, `mobileHttp` and `mobileRoutes` | |

Outside `services/`: `main.ts`, `preload.ts`, `ipc/handlers.ts`, `ipc/serviceHandlers.ts`,
`mcp/host.ts` and `mcp/screenshot.ts` import Electron. `mcp/dispatcher.ts`, `mcp/bridge.ts` and
`mcp/routes.ts` do not.

## How IPC channels map to services

Two tables in `electron/shared/operationCatalog.ts` define every channel.

```
Renderer ── window.api (preload, createApi) ── IPC ─┐
Phone    ── mobileHttp ── mobileRoutes ─────────────┼─► dispatcher.ts ─► service function
MCP      ── mcp/bridge ── mcp/dispatcher ───────────┘
```

**`SERVICE_OPERATIONS`** holds the data operations. Each has a channel, a kind (read, mutation,
control or progress) and flags for which transports may call it. `dispatcher.ts` maps each name to
one function and adds priority, coalescing of identical reads, source provenance and saved-data
notices. IPC, MCP and phones all pass through it, so a data operation is implemented once.

| Operations | Implemented in |
| --- | --- |
| Quotes, charts, options, fundamentals, news, portfolio analytics, screens, calendars | `rawMarketServices` in `provider.ts`, which calls `yahoo/*`, `news/*` and others |
| Portfolio, personal finance, cards, settings | `provider.ts` → `portfolioStore`, `cardsStore`, `settingsStore` |
| Articles | `articlesStore` |
| Focus pages (`mu`, `nvda`, `sofi`, ...) | One module each |
| `browserStatus`, `browserResearch`, `marketApiKeys`, `mutateMarketApiKeys`, `appMetrics` | Electron host modules, loaded on demand or injected |

**`SHELL_INVOKE_CHANNELS`** holds desktop-only actions: updates, windows, dialogs, clipboard,
Agents, notifications, MCP settings, mobile access, idle mode and cloud sync. They are registered
one by one in `ipc/handlers.ts` and go straight to their host module.

Changes flow back as IPC events from `EVENT_SUBSCRIPTIONS`. Saved-data changes start in
`savedDataEvents.ts`; `handlers.ts` forwards them to each window and to phones.

## What the MCP server and agent-harness call

**MCP.** `apps/desktop/mcp/server.ts` is a stdio adapter that imports no services. It validates a
call against `schemas.json`, reads `.mcp/runtime.json` for a port and token, and posts to
`http://127.0.0.1:<port>/invoke`. The bridge inside Electron passes the call to `McpDispatcher`,
which applies read-only mode, category permissions, approval, revision checks and the write
journal, then calls the shared `dispatcher.ts`. `screenshot` calls Electron directly.
`companyOverview` and `portfolioBriefing` combine other tools; `operationStatus` reads the journal.

**agent-harness.** A Python CLI. It starts the built MCP server over stdio and uses three calls:
list tools, call tool, and `budget_terminal_connection_status`. It has no other route into the app.

Both therefore need the Electron app to be open.

## Top five obstacles

1. **Start-up wiring lives in Electron files.** `registerIpcHandlers()` gives Finnhub its key,
   portfolio and foreground loaders, watches `portfolio.json` and starts live quotes.
   `startServices()` recovers interrupted clears through `cloudSyncHost`. Without these the
   services run, but with stale or half-restored data.
2. **Secrets need `safeStorage`.** The Finnhub key and sync tokens are encrypted by Electron and
   cannot be read by plain Node.
3. **One owner per data folder, fixed at import time.** `acquireDataSession()` takes an exclusive
   lock, so a headless core and the app cannot run on the same folder together. Several modules
   also compute paths when first imported, so `APPDATA` must be set before any service loads.
4. **No transport-neutral contract.** Request and response types hang off `DesktopApi`
   (`window.api`), operations are identified by IPC channel, and events are sent to
   `BrowserWindow`s. Access rules belong to each transport, so a new one starts with none.
5. **Callers name providers.** Page services import Yahoo, Finnhub and Hyperliquid modules
   directly, so a headless host cannot add, remove or describe a data source in one place.

Smaller ones: Robinhood and Capitol Trades need Chromium's network stack, and PDFs, screenshots
and the shared browser need a window. Those stay desktop-only.

## The contract

`electron/shared/contracts/` is what any client may rely on. It imports no React, Electron or
Node code; `npm run probe:contracts` checks that.

| File | Holds |
| --- | --- |
| `operations.ts` | `ServiceRequest<Name>`, `ServiceResponse<Name>` and `ServiceContract`, derived from `DesktopApi` so there is one definition of each type |
| `events.ts` | `ServiceEvent`, and the mapping from saved-data notices to events |
| `index.ts` | The public entry. Also re-exports `Envelope<T>` and the operation catalog |

The events are `portfolio.updated`, `watchlist.updated`, `personalFinance.updated`,
`cards.updated`, `articles.updated` and `settings.updated`. An event says *what* changed and
carries no records; the client reads again. `services/serviceEvents.ts` publishes them from the
existing saved-data notices, whose desktop payload is unchanged.

Charts watchlists are stored in `portfolio.json`, so an edit to that file or an import raises
both `portfolio.updated` and `watchlist.updated`.

## Market data by capability

Services ask for **quotes**, **charts**, **fundamentals** or **options** from
`services/market/index.ts`. They never name a provider.

```
page service ─► market/index.ts ─► market/quotes.ts, charts.ts ─► registry ─► adapters/*
                                   (chooses the source, ADR 0003)
```

| Adapter | Capabilities | Prices |
| --- | --- | --- |
| `yahoo` | quotes, charts, fundamentals, options | Exchange prices. Every request goes through `paced()`, the shared rate gate |
| `finnhub` | quotes | Trades from the session in progress |
| `hyperliquid` | quotes, charts | Perpetual marks for mapped stocks and coins |
| `coingecko` | quotes | Coin spot prices |

An adapter declares a capability by filling it in, so a declaration cannot drift from the code.
A quote or chart source also says which instrument it prices, because a perpetual and a share
must never be mixed. `marketProviders()` lists who offers what.

To add a provider, write an adapter in `services/market/adapters/` and add it to `registry.ts`.
`npm run probe:market-data` fails if a service imports a provider directly or a Yahoo call leaves
the rate gate.

Left as they were: `crypto.ts`, `bmnr.ts` and `calendar.ts` still use one provider's own dataset
(coin listings, company treasuries, the earnings calendar), as do news, screens, IPOs, SEC
filings and DefeatBeta. These are not any of the four capabilities and have no alternative source.
The whole-page reads in `services/yahoo/` keep their folder for now and are re-exported by
`market/index.ts`.
