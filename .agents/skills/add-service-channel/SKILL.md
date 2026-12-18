---
name: add-service-channel
description: Steps for adding or changing a Budget Terminal IPC/service channel (a new window.api method, a new provider read or a saved-record mutation), including MCP classification. Use when a change adds a method to DesktopApi or a entry to operationCatalog.ts.
---

# Adding a service channel

One contract serves three transports: the Electron renderer (IPC), the phone UI (HTTP `/api/call/<channel>`) and MCP clients. Never fork the API per transport.

1. **Contract** (`electron/shared/contract.ts`): request and payload types, a `CHANNELS` entry, and the method on `DesktopApi`. Reads take `{ force?: boolean; background?: boolean; backgroundOrder?: number }` like their neighbours. Return `Envelope<T>`.
2. **Operation catalog** (`electron/shared/operationCatalog.ts`): a `SERVICE_OPERATIONS` entry. `createApi.ts`, preload, IPC, the phone routes and MCP are all generated from it. Use `managedRead` for provider reads (`forceReload` if F5 should force it, `progressive` if it streams partial results) and `savedMutation` for saved records; its `transports` decide who can call it.
3. **Handler** (`buildHandlers` in `electron/services/dispatcher.ts`): call the service. Build results with `ok`/`partial`/`failed`/`err` from `electron/shared/envelope.ts`; keep missing values distinct from zero; a partial failure degrades a panel, not the page.
4. **Providers**: Yahoo only through `electron/services/yahoo/rateGate.ts`; new hosts need limits in `electron/services/apiUsage.ts` and `diversifiedHttp.ts`. Respect `docs/public-data-routing.md` and `docs/adr/0003-*` for quotes and perps.
5. **MCP classification**: the app refuses to start if an operation with `transports.mcp` has no entry in `mcp/operations.ts` (its description), so add one, plus `mcp/permissions.ts` if it reads saved data, or use desktop-only transports. Saved-record mutations need `requestId` and compare-and-swap on `meta.revision`.
6. **Generate and check**: `npm run build:mcp`, then `npm run probe:mcp`. Update `docs/local-mcp.md` and the plugin skill under `plugins/budget-terminal/skills/`.
7. **Renderer**: a read in `src/api/reads.ts` (key from `queryKeys` in `src/api/client.ts`, lifetime from `queryFreshness` in `src/api/queryPersistence.ts`). Pages observe it with `useRead`, startup warms it with `warm`; `npm run probe:reads` fails if either loads page data any other way.
8. **Probe**: extend `scripts/probe-<area>.ts` with an offline fixture. Persistence probes must point `APPDATA`, `LOCALAPPDATA` and `BUDGET_TERMINAL_DATA_DIR` at temporary directories before importing persistence modules.

`npm run verify` picks `build:mcp` and `probe:mcp` automatically when `contract.ts`, `operationCatalog.ts`, `dispatcher.ts` or `mcp/` change.
