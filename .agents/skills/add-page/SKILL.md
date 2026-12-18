---
name: add-page
description: Checklist for adding a new Budget Terminal page or rebuilding an existing one (Focus pages, market pages, research pages). Use whenever a task adds a tab to the app, redesigns a page, or moves a feature into its own page.
---

# Adding or rebuilding a page

A page touches about 15 files. Sessions have shipped pages with a missing icon, a missing
startup warm task, or a Refresh button the probes forbid. Work through this list; `probe:page-registry`
and `probe:readiness-ui` check most of it.

Reference: the Memory page, commit `541ac208` (`git show 541ac208 --stat`), is a complete recent example.

## Before writing code
1. Read `docs/adr/0002-*` (no in-page diagnostics, status words or Refresh buttons) and `docs/adr/0005-*` (startup preloading).
2. If it is a **Focus page**, design it from that topic's own questions. Do not open another Focus page for layout ideas (AGENTS.md).
3. Look at the real data first: call the matching Budget Terminal MCP tool if the app is running, or run the service's live probe. Note sizes (row counts, empty fields) before choosing a layout.
4. Use the locked palette tokens from `src/styles/theme.css`. No new theme colours.

## Data layer (skip what already exists)
- Pure calculations in `electron/shared/<area>.ts` (no React or Electron imports), so an offline probe can test them.
- Service in `electron/services/<area>.ts` returning `Envelope<T>`. New hosts: rate limits in `electron/services/apiUsage.ts` and `diversifiedHttp.ts`, and a row in `src/components/settings/apiCatalog.ts`.
- New channel: follow the `add-service-channel` skill (contract, operation catalog, dispatcher, MCP).
- **Read** in `src/api/reads.ts`: the one definition of its key, request and freshness. Add the key to `queryKeys` in `src/api/client.ts` and its freshness in `src/api/queryPersistence.ts` (and `electron/shared/freshness.ts` if it has a service TTL).
- Query hook in `src/api/<area>Queries.ts`: `useRead(reads.<area>(), { placeholderData: previous => previous })`. Options say when it runs, never what it loads.
- If the global reload should force it, or it streams partial results, set `forceReload` or `progressive` on its entry in `electron/shared/operationCatalog.ts`.
- **Startup warm task** in `buildTasks` (`src/api/prefetch.ts`): `warm('<id>', '<Label>', reads.<area>())`. If it depends on a saved page selection, add that selection to `src/api/startupInputs.ts`. Without a warm task the page is reported ready and loads on first visit.

## Page
- `TABS` entry in `electron/shared/contract.ts`; place it in a workspace in `electron/shared/navigation.ts`.
- Icon in `src/components/chrome/NavigationIcon.tsx` (`pageIconPaths`).
- Route in `src/App.tsx` (`tabId === '<id>' ? <Page .../>`).
- Component in `src/pages/<Name>Page.tsx` (+ `.css` if needed). Call `onStatusChange` with the envelopes, as other pages do; never render freshness or status text in the page.
- **No Refresh button.** The title-bar reload (F5) is the refresh control.
- Fit one viewport at 1600x1000 and 1280x760 without page scroll; only tables or lists scroll. Narrow and phone widths stack into one column. Check `src/mobile/portrait.css` for page-specific phone rules.
- Focus pages also appear on the Focus Dashboard (`src/pages/FocusDashboardPage.tsx`, `src/components/focus/FocusCardMetrics.tsx`).

## MCP and docs
- MCP tool for the new read (`mcp/operations.ts` description, permissions), then `npm run build:mcp` and `npm run probe:mcp`; document it in `docs/local-mcp.md` and the plugin skill under `plugins/budget-terminal/skills/`.
- Live check in `scripts/probe-maintenance-live.ts` if it reads a public feed.
- README page list and the relevant `docs/*.md`.

## Probes
- Offline: `scripts/probe-<area>.ts` for the shared calculations and service parsing (fixture in `scripts/fixtures/<area>.ts`), plus an npm script in `apps/desktop/package.json`.
- UI: `scripts/probe-<area>-ui.ts`. Copy the structure of `probe-memory-ui.ts`: run the warm task first, render, assert there is no second fetch on first visit, exercise the controls, check layout at two desktop sizes and a narrow one. Create the window with `webPreferences: { offscreen: true }` so it paints in agent shells.
- Update `probe-navigation.ts` if it lists pages explicitly.

## Finish
Use the `ui-check` skill (renders with `npm run render -- <id>`), then the `finish-change` skill.
