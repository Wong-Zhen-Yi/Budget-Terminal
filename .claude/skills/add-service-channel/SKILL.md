---
name: add-service-channel
description: Steps for adding or changing a Budget Terminal IPC/service channel (a new window.api method, a new provider read or a saved-record mutation), including MCP classification. Use when a change adds a method to DesktopApi or a handler to serviceHandlers.ts.
---

# Adding a service channel

One contract serves three transports: the Electron renderer (IPC), the phone UI (HTTP `/api/call/<channel>`) and MCP clients. Never fork the API per transport.

1. **Contract** (`electron/shared/contract.ts`): request and payload types, a `CHANNELS` entry, and the method on `DesktopApi`. Reads take `{ force?: boolean; background?: boolean; backgroundOrder?: number }` like their neighbours. Return `Envelope<T>`.
2. **createApi** (`electron/shared/createApi.ts`): add the method.
3. **Handler** (`electron/ipc/serviceHandlers.ts`): register it. Build results with `ok`/`partial`/`failed`/`err` from `electron/shared/envelope.ts`; keep missing values distinct from zero; a partial failure degrades a panel, not the page.
4. **Providers**: Yahoo only through `electron/services/yahoo/rateGate.ts`; new hosts need limits in `electron/services/apiUsage.ts` and `diversifiedHttp.ts`. Respect `docs/public-data-routing.md` and `docs/adr/0003-*` for quotes and perps.
5. **MCP classification** (`electron/mcp/routes.ts`): the app refuses to start if a registered channel is neither in the MCP allowlist (`mcp/operations.ts` with its description, `mcp/catalog.ts`, `mcp/permissions.ts`) nor in `desktopOnlyChannels`. Saved-record mutations need `requestId` and compare-and-swap on `meta.revision`.
6. **Generate and check**: `npm run build:mcp`, then `npm run probe:mcp`. Update `docs/local-mcp.md` and the plugin skill under `plugins/budget-terminal/skills/`.
7. **Renderer**: query key in `src/api/client.ts` (`queryKeys`), freshness in `src/api/queryPersistence.ts`, and `reloadReadMethods` if the global reload should force it.
8. **Probe**: extend `scripts/probe-<area>.ts` with an offline fixture. Persistence probes must point `APPDATA`, `LOCALAPPDATA` and `BUDGET_TERMINAL_DATA_DIR` at temporary directories before importing persistence modules.

`npm run verify` picks `build:mcp` and `probe:mcp` automatically when `contract.ts`, `serviceHandlers.ts`, `client.ts` or `mcp/` change.
