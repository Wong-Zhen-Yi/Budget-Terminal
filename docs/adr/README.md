# Architecture decision records

Short records of decisions that keep getting revisited, or that a probe enforces without
explaining why. Read the ones touching your area before changing it. If you reverse one,
edit its record (status, date, what replaced it) in the same change, and update any probe
that enforces the old decision.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-agents-run-on-signed-in-clis.md) | Agents run on the user's signed-in Claude Code, Codex and Grok CLIs | Accepted |
| [0002](0002-no-in-page-diagnostics-or-refresh-buttons.md) | No diagnostics, status words or Refresh buttons inside pages | Accepted |
| [0003](0003-stock-quote-routing.md) | Stock quotes: Finnhub only for the current session, then Hyperliquid perps, then Yahoo | Accepted |
| [0004](0004-cloud-sync-is-automatic.md) | Cloud sync starts automatically after Google sign-in | Accepted |
| [0005](0005-every-page-preloads-at-startup.md) | Every implemented page preloads at startup through a warm task | Accepted |
| [0006](0006-background-mobile-server.md) | Sign-in starts only headless background services (Mobile Access and Telegram), inside the same app process | Accepted |
| [0007](0007-idle-mode-pauses-desktop-work-only.md) | Idle mode pauses desktop work, never phone service, writes or active work | Accepted |
