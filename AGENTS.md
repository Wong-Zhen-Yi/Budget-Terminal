# Repository Guidelines

## Project Structure & Module Organization
Budget Terminal is an Electron + React + TypeScript application in the `apps/desktop` npm workspace. Treat this repository as the application source of truth.

- `apps/desktop/src/pages/` contains page components. Reusable UI, charts, query hooks, and state live in `apps/desktop/src/components/`, `apps/desktop/src/charts/`, `apps/desktop/src/api/`, and `apps/desktop/src/stores/`.
- `apps/desktop/src/assets/` and `apps/desktop/src/styles/` contain assets and shared styling.
- `apps/desktop/electron/services/` handles data access and persistence. `apps/desktop/electron/ipc/` and `apps/desktop/electron/preload.ts` connect services to the renderer. Local JSON stores, revisions and cloud snapshots: `docs/database.md`. Convex database and Google OAuth setup (including the AI agent runbook): `docs/convex-sync.md#setup-with-your-ai-coding-agent`.
- `apps/desktop/electron/shared/` contains contracts, types, and pure calculations shared across processes.
- `apps/desktop/scripts/probe-*.ts` contains verification scripts, and `apps/desktop/docs/chart-patterns/` contains chart reference images. Generated bundles go into `apps/desktop/out/`.

## Build, Test, and Development Commands
Run commands from the repository root:

- `npm install` installs workspace dependencies and bootstraps Electron.
- `npm run ensure:electron` verifies or bootstraps the Electron runtime when startup reports a missing installation.
- `npm run dev` starts the Electron application with electron-vite.
- `npm run typecheck` checks TypeScript without emitting files.
- `npm run build` produces bundles; it does not create an installer.
- `npm run probe:charts -- --offline` runs deterministic chart checks.
- `npm run probe:stocks -- AAPL` exercises stock services with live data.

Find additional probes in `apps/desktop/package.json`; workspace-only scripts use `npm run <script> --workspace budget-terminal-desktop`.

## Coding Style & Naming Conventions
Follow existing TypeScript style: two-space indentation, single quotes, and no semicolons. Use PascalCase component filenames (`StocksPage.tsx`), camelCase functions and variables, and `*Queries.ts` for query modules. Preserve strict typing and use `import type` for type-only imports. No ESLint or Prettier configuration is present.

Keep renderer access behind `window.api`, shared calculations free of React/Electron imports, service responses within `Envelope<T>`, and Yahoo requests behind the shared rate gate.

## Locked Colour Scheme
Preserve the current Budget Terminal dark colour scheme. Do not replace the palette, introduce a light mode, or recolour existing pages, navigation, controls, or charts unless the user explicitly requests a colour change. New UI must use the existing palette and semantic colour roles.

The shared palette in `apps/desktop/src/styles/theme.css` is the source of truth:

| Role | CSS token | Locked value |
| --- | --- | --- |
| Background | `--color-bg` | `#080b12` |
| Surface | `--color-surface` | `#0d1420` |
| Raised surface | `--color-surface-raised` | `#121b2b` |
| Hover surface | `--color-surface-hover` | `#172233` |
| Border | `--color-border` | `#1e2b3f` |
| Strong border | `--color-border-strong` | `#2c3e59` |
| Primary text | `--color-text` | `#d5dee9` |
| Muted text | `--color-text-muted` | `#7d8ea6` |
| Dim text | `--color-text-dim` | `#56677f` |
| Blue accent | `--color-accent` | `#2f6fd0` |
| Accent hover | `--color-accent-hover` | `#3b82e8` |
| Dim accent | `--color-accent-dim` | `#1b3f7a` |
| Positive / up | `--color-up` | `#26c281` |
| Negative / down | `--color-down` | `#f0554e` |
| Warning / flat market | `--color-warn` | `#d6b25e` |
| Positive background | `--color-up-bg` | `#0f2a20` |
| Negative background | `--color-down-bg` | `#2d1517` |

Reuse these tokens instead of adding competing hard-coded theme colours. Preserve existing page-specific and chart-series colours and their meanings; do not use this guideline to proactively recolour them. Keep the dark navy surfaces, cool light text, blue interactive accents, green gains, red losses, and amber warnings consistent across future changes.

## Page Layout
Pages should always aim to fit neatly within a single application viewport without scrollbars or large unused empty spaces (voids), unless explicitly specified otherwise. Keep content readable, balanced, and well spaced when designing or changing a page. Apply this guideline to future UI work; do not proactively redesign existing pages solely to enforce it.

## Independent Focus Page Designs
Every Focus page must have its own topic-specific information architecture, visual hierarchy and interactions. Do not copy or take design inspiration from another Focus page. Choose the layout, metrics and visualizations from the questions that matter for that subject. Shared low-level controls, charts, accessibility patterns and the locked palette remain reusable; whole-page templates and panel arrangements do not. Apply this rule to new Focus pages and requested redesigns.

## Startup Page Readiness
When Budget Terminal opens, start loading every implemented page, including pages the user has not visited. Once startup loading completes, switching to any page must show its ready content without a first-visit load. Do not limit startup loading to the active page, favorites, or recent pages, and do not defer a page's initial data load until its tab is selected. Keep startup progress and failures visible in Settings so a page that could not load is not silently treated as ready. Preserve this behavior when changing navigation, caching, query hooks, or data services.

Define a page's data once in `apps/desktop/src/api/reads.ts` and register its startup work in `apps/desktop/src/api/prefetch.ts`; `npm run probe:reads` checks that the page and startup use the same definition. To verify readiness, start on another page, wait for startup loading to finish, then open the new page for the first time and check that its initial content is already available. Check Settings for the page's startup result and any failures.

## Testing Guidelines
Most application tests are standalone `tsx` probes using Node assertions or explicit checks. Extend the matching `probe-<area>.ts`. Run typecheck and relevant offline probes for code changes, live probes for provider changes, and a UI smoke test for visible changes. Run `npm run probe:launcher` when launcher behavior changes.

`npm run verify` runs typecheck, the page registry check and the offline probes matching the files you changed; add `--ui` to build and run the matching Electron UI probes, and `--list` to see the plan. `npm run verify -- --all` runs every offline probe and a build, as CI does on pull requests and before each release. For visible changes, `npm run render -- <page-id>` renders the real built app in a demo profile at several window sizes (`--mobile` for phone sizes), saves screenshots to `apps/desktop/out/renders/` and lists page scroll, sideways overflow, clipped text, off-screen controls and controls covered by other elements.

When a probe fails, fix it in the same change, whether the cause is your change or an earlier one: a stale assertion, a missing fixture, or a real bug. Do not leave a probe failing on `main` for the next session to rediscover. If it truly cannot be fixed now, say so in your final report and in the commit message.

Persistence probes must redirect `APPDATA` and `LOCALAPPDATA` to temporary directories before loading persistence modules or launching the app. When starting the real Electron app, also set `BUDGET_TERMINAL_DATA_DIR` to a temporary directory to isolate its instance lock and Chromium profile. Electron fixture apps can explicitly set `userData` and `sessionData` to temporary paths before taking an instance lock or creating a browser session.

## Commit & Pull Request Guidelines
Use concise, imperative commit subjects, matching history: `Improve charts load status & refresh behavior`. Keep commits focused. PRs should describe the problem, resulting behavior, validation commands and outcomes, related issues when applicable, and screenshots for UI changes. Preserve unrelated working-tree edits and exclude generated bundles, credentials, and personal data.

## User notes
- Record a brief change note for every repository change, including documentation changes: `npm run change-note -- "<what changed>."` adds one file under `docs/changes/`. Do not add notes to the launchers; two branches editing the same launcher line always conflicted. The only double-click launchers are `launchers/windows/Launch Budget Terminal.cmd` and `launchers/linux/Launch Budget Terminal.sh`. Keep build logic on the shared launch path and edit a launcher only when launching changes.
- Agents start demo and phone-preview builds themselves using `btd -Demo`, `btd -MobilePreview`, or the matching `scripts/launch.cjs` flags.
This is a public repo make sure that there are no private information like passwords, emails and API keys especially for the browser page
Focus pages should not look the same nor take inspiration from one another it should all be differentiated based on the topic of the page

## Keep MCP Up to Date
Keep Budget Terminal's local MCP integration in sync with application changes. When adding or changing MCP-relevant services, shared contracts, pages, or permissions, update the tool registry, routes, descriptions, input/output schemas, local plugin, and `docs/local-mcp.md` as applicable in the same change. Preserve intentional desktop-only exclusions and existing privacy and permission controls.

Run `npm run build:mcp` to regenerate schemas and refresh both the standalone adapter and local plugin bundle, then run `npm run probe:mcp` for MCP changes. Keep the double-click launcher on the shared build path so it always builds the current MCP source before opening the app. Reconnect MCP clients after tool or schema changes so they discover the updated catalog. Do not commit generated bundles or local runtime descriptors, session tokens, or private app data.

## No Global Diagnostics Banners
The **Page Loading Status banner** (also called the **startup diagnostics banner**, formerly the `LoadingStatus` component) is the full-width strip above page content showing "Pages X/Y ready", "Page needs attention", "Showing saved content", retrieval timestamps, raw errors, and retry buttons. The user has repeatedly requested its removal. Do not restore it or add an equivalent global diagnostics strip. Keep detailed startup progress, failures, and diagnostics in Settings. Preserve startup preloading for every implemented page. Keep page labels free of readiness status notes such as Ready, Refreshing, Incomplete or Failed; detailed diagnostics belong in Settings. The bottom status strip must also remain hidden.

This applies inside pages and panels too. Changing a timeframe, refreshing, or serving cached data must not insert a status block or move the surrounding controls, charts, or tables. Keep provider diagnostics in Settings and show any necessary empty state within the existing content area.

Pages do not get their own Refresh buttons. Explicit refresh is the global reload in the title bar (F5, ⌘R), which re-runs the active page's startup warm task with `force`; query hooks read `forcing()` so it bypasses fresh caches. Scorecard is the only exception. `probe:readiness-ui` enforces this. See `docs/adr/0002-no-in-page-diagnostics-or-refresh-buttons.md`.

## Parallel Sessions
Several agent sessions often work in this checkout at once. If `git status` shows changes you did not make, another session is active: leave those files alone, do not run a build that would overwrite the shared `apps/desktop/out/` with their half-finished code, and do your work in a separate git worktree (or ask for a worktree thread). Keep each session's changes in their own commits so they are not mixed with another session's work.
