# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

The repository rules live in `AGENTS.md`: palette, page layout, Focus page independence, startup readiness, the ban on diagnostics banners, MCP sync, and user notes. They are imported here and are binding:

@AGENTS.md

## Commands

Run these from the repository root. The only workspace is `apps/desktop` (`budget-terminal-desktop`).

- `npm run dev` runs the root `scripts/dev.cjs`. On Windows it goes through `scripts/launch-windows.ps1 -Dev` to recover the Node runtime, then builds MCP and starts `electron-vite dev --watch`. The app is single-instance, so close any open window first.
- `npm run typecheck` runs `tsc --noEmit` (TypeScript 7). There is no linter or formatter.
- `npm run build` runs `build:mcp` and then `electron-vite build`, writing to `apps/desktop/out/`. It does not produce an installer.
- `node scripts/launch.cjs` launches a fixed production build.
- `npm run build:mcp` regenerates `mcp/schemas.json` and `mcp/output-schemas.json` and bundles `out/mcp/server.mjs` and `plugins/budget-terminal/server/server.mjs`. `npm run probe:mcp` checks that the schemas are current and runs the MCP access and workflow probes.
- `npm run verify` checks a change before you commit it: typecheck, `probe:page-registry` and the offline probes picked from the files you changed (plus `probe:launcher`, `build:mcp`/`probe:mcp` or `probe:agent-privacy` when those areas change). `--ui` also builds and runs the matching `*-ui` probes, `--list` prints the plan, extra arguments add probes by name. The rules are at the top of `scripts/verify.cjs`.
- `npm run render -- <page-id>` opens the built app in a throwaway demo profile, shows that page, resizes the real window to 1600x1000, 1280x760 and 960x700 (`--sizes`, `--mobile` for phone sizes, `--wait` seconds to settle) and writes screenshots plus `report.json` to `apps/desktop/out/renders/`. Use it for every visible change instead of writing a one-off screenshot script, and look at the PNGs: the layout scan catches page scroll, sideways overflow, clipped text and off-screen controls, not taste.
- `npm run launcher-note -- "The shared build ..."` adds the required one-line note to both double-click launchers.

### Tests (probes)

There is no test runner. Each test is a standalone `tsx` script at `apps/desktop/scripts/probe-<area>.ts` that uses Node assertions.

- `probe:page-registry` (offline, under a second) checks that every implemented page has a workspace, an icon, an `App.tsx` route and a startup warm task, or a listed reason it needs none.

- Run one probe: `npm run probe:charts -- --offline`. Many probes contact live providers unless you pass `--offline`. Live example: `npm run probe:stocks -- AAPL`.
- Probes not exposed at the root: `npm run probe:loading --workspace budget-terminal-desktop`. You can also run `npx tsx scripts/probe-<area>.ts` directly from `apps/desktop`.
- `*-ui` probes and `probe:security` drive real Electron windows and need `npm run build` first.
- Full maintenance pass after a build: `npm run probe:maintenance -- --ui` (offline plus UI, in isolated profiles). Run `npm run probe:maintenance-live` for public feeds. Results go to `apps/desktop/out/maintenance`.
- Launcher changes: `npm run probe:launcher`. Privacy guard: `npm run probe:agent-privacy`.

`docs/development.md` lists the standard verification set.

## Architecture

```
React renderer ─ window.api ─ IPC ─ registerServiceHandlers ─ electron/services ─ providers / JSON stores / cache
Mobile browser ─ HTTP /api/call/<channel> ─ (same handlers)
MCP clients ─ out/mcp/server.mjs ─ bridge ─ electron/mcp/routes.ts ─ (same handlers)
```

### Single contract, three transports
- `electron/shared/contract.ts` (very large) is the IPC contract. It defines the `CHANNELS` map, the `DesktopApi` interface, every request and payload type, `Envelope<T>`/`Freshness`, and the `TABS` page registry.
- `electron/shared/createApi.ts` turns `invoke`/`subscribe` functions into a `DesktopApi`. `preload.ts` passes it `ipcRenderer` and exposes the result as `window.api`. `src/mobile/client.ts` passes it `fetch('/api/call/<channel>')`, which `electron/services/mobileRoutes.ts` serves. Don't fork the API surface per transport.
- `electron/ipc/serviceHandlers.ts` registers every data/service channel. `handlers.ts` holds shell-only handlers.
- Services return `Envelope<T>` built with the `ok`/`partial`/`failed`/`err` helpers in `electron/shared/envelope.ts`. Partial failures degrade one panel and never blank the page. Keep missing values distinct from zero.

### Adding a service channel
1. Add the types and a `CHANNELS` entry in `contract.ts`.
2. Add the method to `createApi.ts`.
3. Register the handler in `serviceHandlers.ts`.
4. Classify the channel in `electron/mcp/routes.ts`. `createServiceRoutes` throws at startup if a registered channel is neither in the MCP allowlist (`mcp/operations.ts`, with descriptions and permissions in `mcp/catalog.ts`/`permissions.ts`) nor in `desktopOnlyChannels`.
5. Run `build:mcp` and `probe:mcp`, and update `docs/local-mcp.md`.

### Renderer data flow
- `src/api/*Queries.ts` are TanStack Query hooks over `window.api` (`src/api/client.ts` holds `api` and `queryKeys`). The query cache is persisted (`queryPersistence.ts`), so saved content renders at launch.
- Startup preloading of every page is implemented in `src/api/prefetch.ts`. `buildTasks` creates warm tasks per tab, and `startupScheduler.ts` runs, retries and refreshes them and reports readiness to `stores/dataHealth`, which Settings displays. A new page needs a warm task here as well as its query hooks, because of the startup-readiness rule.
- Page order and workspaces come from `electron/shared/navigation.ts` (`WORKSPACES`, `FOCUS_WORKSPACE`) together with `TABS`. `src/App.tsx` maps tab ids to page components.
- Zustand stores in `src/stores/` hold per-page UI selections such as symbol and timeframe. Prefetch reads them so the preloaded request matches what the page will ask for.
- Path aliases: `@shared/*` → `electron/shared/*`, `@/*` → `src/*`.

### Main process
- Yahoo access lives under `electron/services/yahoo/`. All requests go through `rateGate.ts`, and some run in a worker (`workerClient.ts`). Heavy work runs in `electron/workers/` (cache, quant).
- Other providers: Hyperliquid equity perps (preferred for mapped stock marks and candles), Finnhub when a key is saved, CoinGecko (shared app-wide request budget), FRED, SEC EDGAR, TickerTick, Polymarket and others. `docs/public-data-routing.md` describes provider precedence and labelling.
- Saved records (portfolio, cards, articles, settings) are JSON stores in the user's app data. MCP edits use compare-and-swap through `meta.revision`. Persistence probes must point `APPDATA`/`LOCALAPPDATA` at temporary directories. How to add or change a store, what syncs, and the snapshot contract: `docs/database.md`.
- Security model: context isolation, sandboxed preload, no Node integration in the renderer, and IPC accepted only from the trusted main frame. Network fetches of article and thumbnail URLs enforce public addresses only.
- Other subsystems with their own docs: Agents (the user's signed-in Codex and Claude Code CLIs, `docs/agents.md`), Browser (`docs/browser.md`), Mobile Access over Tailscale (`docs/mobile-access.md`), local database / cloud snapshots (`docs/database.md`), Convex cloud sync (`apps/desktop/convex/`, `docs/convex-sync.md`), notifications and Telegram.

## Launchers and repository hygiene
- **Windows and Linux have 1:1 parity.** Every feature, command, option and behaviour must work the same on both. That includes every `btd` command and flag (`start`, `restart`, `mobile`, `update`, `-Dev`, `-Demo`, `-MobilePreview`, `-Logs`, `-Attached`, `-Setup`, `-RuntimeOnly`, `--help`), the double-click launcher, the connected mobile window and app features. Don't ship anything Windows-only or Linux-only: implement and verify it on both in the same change. The Windows side lives in `scripts/launch-windows.ps1` and `install-bt.ps1`. The Linux side lives in `scripts/launch.cjs` (`runCommandLine`), `launch-posix.sh` and `install-linux-launcher.cjs`. Keep the `btd --help` text identical on both.
- The double-click launchers are `launchers/windows/Launch Budget Terminal.cmd` and `launchers/linux/Launch Budget Terminal.sh`. Don't add others. The `.cmd` wraps `scripts/launch-windows.ps1`, which runs `scripts/launch.cjs`; the Linux `.sh` (and macOS directly) runs `scripts/launch-posix.sh`, which bootstraps Node via `scripts/bootstrap-mac.sh`/`bootstrap-linux.sh` when none is found. `npm run setup:windows` compiles a git-ignored `Budget Terminal.exe` into the daily checkout (`scripts/windows-app.cs`, built with the .NET Framework `csc.exe`) and adds Start Menu and desktop shortcuts to it. The daily checkout is the setup folder when that folder is clean `main`; otherwise it is `%LOCALAPPDATA%\BudgetTerminal\app`, and the setup folder is not switched or reset. `npm run setup:linux` points its desktop and app-menu entries at that same kind of checkout. The exe only runs the `scripts/launch-windows.ps1` beside it. It is not a third launcher, and it never bundles app code. `btd` remains bound to the checkout where setup ran. Every path runs install, Electron check, build (including MCP) and verify before opening the app. Keep them on that shared path when changing startup, and run `npm run probe:launcher`.
- How the "update the double-click launcher" rule works in practice: each change adds a one-line `rem The shared build ...` comment in `Launch Budget Terminal.cmd` and the same `# The shared build ...` comment in the Linux launcher, newest first under the first line. The launch logic doesn't change. Use `npm run launcher-note -- "The shared build ..."`, which keeps the Windows file's CRLF endings and escapes `&`, `|`, `<`, `>` for cmd.
- Demo and phone-preview builds have no launcher; start them yourself with `powershell -File scripts/launch-windows.ps1 -Demo` / `-MobilePreview` (or `btd -Demo`, `node scripts/launch.cjs --demo`). They copy `fixtures/demo-user-data.json` into a temporary profile. Use the demo for screenshots and UI smoke tests, never real data. The user never has to launch a demo build.
- Git hooks in `.githooks/` (installed by `npm install`): pre-commit and pre-push run `scripts/check-private-agent-data.cjs` to block Agents data and browser login profiles. Post-merge and post-checkout reinstall dependencies when a manifest changes.
- `output/` and `apps/desktop/out/` are ignored scratch and build directories. Don't commit them.

## Working here as an agent

- **Read the decisions first.** `docs/adr/` records the decisions probes enforce and earlier sessions kept reversing (Agents runtime, no in-page diagnostics or Refresh buttons, quote routing, automatic sync, startup preloading). `GLOSSARY.md` defines the project's terms.
- **Other sessions share this checkout.** See "Parallel Sessions" in AGENTS.md. Unexpected `git status` entries mean another session is mid-change; work in a worktree rather than building over it.
- **Project skills** in `.claude/skills/`: `add-page`, `add-service-channel`, `ui-check`, `finish-change`. Use them; they hold the checklists that sessions used to rediscover.
- **Live data shapes.** The Budget Terminal MCP server (when the app is running) returns real payloads for most services; read one before designing a page around a feed.
- **Edit files with Edit/Write**, not shell heredocs, `sed -i` or inline Python. The command safety check misreads those as destructive and stalls the session.
- **Your shell is not the user's desktop.** On this Linux machine agent shells run under T3 Code's AppArmor profile, which allows the user namespaces Electron's sandbox needs but blocks GPU access. So:
  - "It launches for me" does not prove the double-click launcher works. Reproduce the user's environment with `systemd-run --user --pty <command>` (unconfined).
  - `MESA-LOADER ... dri_gbm.so: Permission denied` lines in probe output are harmless noise.
  - Hidden Electron windows here produce no frames, so `ResizeObserver` and `requestAnimationFrame` never fire. UI probes that rely on them must create their window with `webPreferences: { offscreen: true }` (as `probe-memory-ui.ts` and `probe-charts-ui.ts` do). `npm run render` uses a visible window for the same reason. Offscreen windows can paint at about 20 fps, so wait for animation frames rather than a fixed 50–100 ms.
  - `capturePage()` failing with `UnknownVizError` means GPU compositing is unavailable: call `app.disableHardwareAcceleration()` before `app.whenReady()` in the probe's `main.cjs` (see `probe-dictionary-ui.ts`).
  - A visible probe window opens under the user's real mouse pointer, which can hover charts and tables. Dispatch `mouseleave` before asserting on hover-driven readouts (see `probe-stock-chart-layout-ui.ts`).
  - Select the element you mean: `document.querySelector('svg')` now finds an icon before the plot on most pages.
  - The scratchpad directory can be cleared between turns; keep anything you need in `apps/desktop/out/` (ignored).
- **Other codebases.** `main` is the Electron app, which is what ships. The `Budget-Terminal-2.0-Rust` branch holds a GPUI native preview (`docs/gpui-rebuild.md` on that branch), and Budget Terminal 3.0 is a separate repository. Don't mix their work into `main`.

## Agent skills

### Issue tracker

Issues are tracked in this repo's GitHub Issues through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
