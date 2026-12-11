# Glossary

Terms used in code, probes, docs and conversations about Budget Terminal. Decisions behind
several of them are in [docs/adr](docs/adr/README.md).

- **Page / tab**: one entry in `TABS` (`electron/shared/contract.ts`), routed in `src/App.tsx`. `implemented: false` pages are hidden.
- **Workspace**: a sidebar group of pages (`WORKSPACES` in `electron/shared/navigation.ts`), such as Markets, Research, Focus.
- **Focus page**: a single-company or single-topic page in the Focus workspace (AMZN, NVDA, Memory, Semiconductors...). Each has its own layout; never copy another Focus page's design.
- **Envelope**: the `Envelope<T>` every service returns (`data`, `errors`, `meta`), built with `ok`/`partial`/`failed`/`err` in `electron/shared/envelope.ts`. Partial failures degrade one panel, not the page.
- **Freshness**: `meta.freshness` and retrieval timestamps on an envelope. Shown only in Settings and tooltips, never as status words in page labels (ADR 0002).
- **Read**: one piece of page data, defined once in `src/api/reads.ts`: its cache key, request and freshness. Pages observe it with `useRead`; startup prepares it with a warm task.
- **Warm task**: a startup preload job in `buildTasks` (`src/api/prefetch.ts`) that prepares a read and so fills a page's query cache before it is opened (ADR 0005).
- **Startup readiness**: the rule that every page's first visit paints without a request once startup finishes. Checked by `probe:page-registry`, `probe:loading` and `probe:readiness-ui`.
- **Global reload**: the title-bar reload button, F5 or ⌘R. Re-runs the active page's warm task with `force`, then the others. The only explicit refresh control (ADR 0002).
- **Diagnostics banner**: the removed full-width "Pages X/Y ready" strip. Must not come back in any form.
- **Perp mark / perps**: Hyperliquid USD equity-perpetual mark prices used for mapped stocks outside Finnhub's current session. Always labelled; percentage change is rolling 24-hour (ADR 0003).
- **Probe**: a standalone `tsx` check at `apps/desktop/scripts/probe-<area>.ts`. `--offline` avoids live providers.
- **UI probe**: a `*-ui` probe that renders real components in a hidden Electron window from fixtures. Needs `npm run build` first.
- **Demo profile**: a temporary copy of `fixtures/demo-user-data.json` used by `btd -Demo`, `npm run render` and screenshots. Never real data.
- **JSON store**: a saved-domain file under `$APPDATA/BudgetTerminalElectron/` (`portfolio.json`, `settings.json`, `strategies.json`, `articles.json`). Local source of truth; see [docs/database.md](docs/database.md).
- **Cloud snapshot**: the canonical package of the four synced stores uploaded to Convex `syncSnapshots`. Whole-package replace with a server revision; not per-row sync.
- **Background server**: the app started with `--background` by the sign-in entry. Runs Mobile Access and/or Telegram polling with no window; data services load on the first phone call or Telegram research request. Opening Budget Terminal hands off to the desktop, and closing the window returns to it (ADR 0006).
- **Phone preview**: the mobile UI in a phone-sized desktop window (`btd -MobilePreview`, `npm run render -- <page> --mobile`).
- **Change note**: the one-sentence file added under `docs/changes/` for every change (`npm run change-note`). Replaced the launcher notes that used to sit at the top of both double-click launchers.
- **Idle mode**: low-resource idle mode ([docs/idle-mode.md](docs/idle-mode.md)). After the timeout without desktop input the *desktop UI* is idle (polling, maintenance refreshes, quote pushes and animations pause); with no phone use either the *app* is idle (cloud sync and Tailscale checks slow down). Phones never wake the desktop UI (ADR 0007).
- **Obscure**: privacy mode that masks values on selected pages (`VALUE_MASKED_TABS`).
- **MCP**: the local Model Context Protocol server (`out/mcp/server.mjs`) exposing app data to Claude and other clients. Every service channel is either allowlisted in `mcp/operations.ts` or listed as desktop-only.
- **Capability**: a kind of market data (quotes, charts, fundamentals, options) that services ask `services/market/` for without naming a provider.
- **Local model runtime**: the llama.cpp server and GGUF models that Agents can use on this computer, ported from Hermes Agent. See [docs/agents.md](docs/agents.md#local-models).
- **Headless host**: the services running without Electron (`npm run serve`), for local programs. See [docs/architecture-headless.md](docs/architecture-headless.md).
