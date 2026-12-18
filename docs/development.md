# Development guide

[Back to the README](../README.md)

## Architecture

```
React renderer -> window.api -> Electron IPC -> shared services
                                               -> public data providers
                                               -> JSON stores / cache
```

- `apps/desktop/src/pages`: page components.
- `src/components`, `src/charts`, `src/api`, `src/stores`: UI, charts, queries and state.
- `electron/services`: provider access, rate limiting, caching and persistence.
  Saved records are JSON stores under the app data folder; see [database.md](database.md).
- `electron/shared`: typed contracts and pure calculations.
- `electron/ipc` and `electron/preload.ts`: restricted desktop bridge.
- `electron/headless`: the services without Electron (`npm run serve`); see [architecture-headless.md](architecture-headless.md).
- `scripts/probe-*.ts`: standalone verification scripts.
- `out`: generated bundles and probe artifacts, excluded from Git.

Service results use `Envelope<T>` with data, freshness metadata and non-fatal errors.
The Electron renderer uses context isolation, disabled Node integration and process
sandboxing. Its bundled CommonJS preload exposes specific API methods; IPC handlers
accept only the trusted shell's main frame. Navigation is blocked and HTTP(S) links
open externally. Clipboard writes are the only renderer permission allowed.

News article and thumbnail requests accept credential-free HTTP(S) URLs and only
public network addresses. Every redirect is checked, and a custom socket DNS lookup
rejects mixed public/private answers before connecting. IPv6 transition and mapped
addresses are rejected conservatively. Requests use fresh sockets and a timeout
covering DNS lookup and connection as well as response reading.

## Development server

`npm run dev` (`btd -Dev`) runs `electron-vite dev --watch`: Vite serves the desktop
renderer with hot reload, and main and preload changes rebuild and restart Electron.
The launcher prints the Vite version, and electron-vite prints the dev server URL.
The phone UI also comes from Vite in development. See `docs/mobile-access.md` for
`btd -MobilePreview -Dev`.

## Verification

`npm run verify` is the everyday check: typecheck, `probe:page-registry` and the offline probes for
the files you changed (`--ui` builds and adds the matching Electron UI probes, `--list` prints the
plan). `npm run verify -- --all` runs every offline probe and a build; GitHub runs it on each pull
request and before publishing (`.github/workflows/verify.yml`). It leaves out the probes that open
Electron when there is no display. `npm run render -- <page-id>` renders a page of the built app in a demo profile at several
window sizes (`--mobile` for phone sizes) and reports layout overflow; screenshots go to
`apps/desktop/out/renders/`.

The standard set below is the broader check. Run from the repository root:

```bash
npm run typecheck
npm run build
npm run probe:launcher
npm run probe:settings
npm run probe:backup --workspace budget-terminal-desktop
npm run probe:charts -- --offline
npm run probe:news -- --offline
npm run probe:stocks -- --offline
npm run probe:loading --workspace budget-terminal-desktop
npm run probe:session --workspace budget-terminal-desktop
npm run probe:relaunch --workspace budget-terminal-desktop
npm run probe:security --workspace budget-terminal-desktop
npm run probe:data-health --workspace budget-terminal-desktop
```

The security probe requires a desktop build and runs the real sandboxed preload in
Electron. Session checks cover cross-process exclusion and recovery after a crash.
Persistence probes use temporary data directories. The loading probe tests cache
coalescing, startup selection, stale fallback and foreground request isolation.

For the complete maintenance pass after building, run
`npm run probe:maintenance -- --ui` for offline and Electron UI probes in isolated
profiles. `npm run probe:maintenance-live` checks public feeds separately. Its Politics check
uses an isolated Electron profile because Capitol Trades can reject Node requests with HTTP 429
even when the desktop feed works. Run it with a display available on Linux.
These commands save their
results under `apps/desktop/out/maintenance` for inspection; provider failures
remain visible in the live report.

`npm run probe:cpu-idle --workspace budget-terminal-desktop` measures steady-state CPU of a
built demo app, including with low-resource idle mode active; `probe:idle-mode` and
`probe:idle-mode-ui` cover idle mode itself ([idle-mode.md](idle-mode.md)).

Use the matching offline probe after changing calculations or UI. Use live probes
when changing a provider, for example `npm run probe:stocks -- AAPL`. Live probes
contact external services and depend on their availability. More commands are listed
in `apps/desktop/package.json`; scripts not exposed at the root need the workspace
flag. Validate visible changes in the app as well as with TypeScript.

## Data-layer conventions

- Preserve partial results and distinguish missing values from zero.
- MA200 is calculated from daily bars and aligned to the displayed interval.
- RSI uses Wilder smoothing; Stocks MFI uses a 14-period rolling sum.
- Strip extra partial-period/zero-volume quote rows where the chart service requires it.
- Historical return calculations use adjusted prices and calendar-aware windows.
- Keep Yahoo requests behind the shared rate gate and reuse cached provider results.
- Portfolio and Dashboard weight denominators differ: Dashboard uses stock value;
  Portfolio includes counted cash. Label the basis when comparing results.

## Repository housekeeping

- Keep application code and runtime assets in `apps/desktop`. Approved logos and
  platform icons remain in `apps/desktop/resources`.
- Keep curated design references, prompts and prototype renderers in
  [`design-concepts`](design-prototypes/README.md#concepts-and-branding) and
  [`design-prototypes`](design-prototypes/README.md). Branding SVG masters live
  in `docs/design-concepts/branding`; `node scripts/export-branding.cjs` exports
  the app icon, Windows ICO, title-bar wordmark and README banner from them.
- Use the ignored root `output/` directory for local screenshots and experiments.
  Keep generated bundles in the ignored `apps/desktop/out/` directory.
- Leave local profiles, saved records, credentials and dependency directories in
  place when tidying the checkout. They are excluded from Git and may be needed
  by an installed or running application.

Installer packaging is configured: `npm run package` (or `package:linux` /
`package:win`) builds `Budget-Terminal.AppImage` and `Budget-Terminal-Setup.exe`.
See [packaging.md](packaging.md) and the packaged channel in [updates.md](updates.md).
