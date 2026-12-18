<p align="center">
  <img src="docs/assets/budget-terminal-banner.png" alt="Budget Terminal logo: a terminal prompt followed by three rising candlesticks" width="100%">
</p>

<h1 align="center">Budget Terminal</h1>

<p align="center">
  <strong>Your markets and money records, on your computer — and your AI agent can work with them.</strong><br>
  A free, local-first desktop app for market research, portfolio tracking, and personal finance,
  with local MCP tools for agents like Claude Code and Codex.
</p>

<p align="center">
  <strong>Free · MIT-licensed · No account needed · Your data stays on your device</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Electron-Desktop-47848F?logo=electron&amp;logoColor=white" alt="Electron desktop app">
  <img src="https://img.shields.io/badge/React-UI-149ECA?logo=react&amp;logoColor=white" alt="React user interface">
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&amp;logoColor=white" alt="Strict TypeScript">
  <img src="https://img.shields.io/badge/MCP-Local%20tools-7B61FF" alt="Local MCP tools">
  <img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license">
</p>

<p align="center">
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal-Setup.exe"><img src="https://img.shields.io/badge/Download_for-Windows-2f6fd0?style=for-the-badge" alt="Download Budget Terminal for Windows"></a>
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal.AppImage"><img src="https://img.shields.io/badge/Install_on-Linux-2f6fd0?style=for-the-badge" alt="Install Budget Terminal on Linux"></a>
  <a href="https://wong-zhen-yi.github.io/Budget-Terminal/"><img src="https://img.shields.io/badge/See_the-Website_%26_demo-172233?style=for-the-badge" alt="Budget Terminal website and demo"></a>
</p>

<p align="center">
  macOS runs from source for now — see <a href="#quick-start">Quick start</a>.<br>
  <a href="#screenshots">Screenshots</a> ·
  <a href="https://www.reddit.com/r/BudgetTerminal/">r/BudgetTerminal</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/discussions">Discussions</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/issues">Report an issue</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal">⭐ Star</a>
</p>

<p align="center">
  <img src="docs/assets/screenshots/demo-tour.gif" alt="Seven-second tour of Budget Terminal: Portfolio, Dashboard 2.0, Charts, Focus Dashboard, and Personal Finance" width="920">
</p>

<p align="center">
  <em>Portfolio → Dashboard → Charts → Focus → Personal Finance (demo data).</em><br>
  If this helps your research, <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal">star the repo</a> so others can find it.
</p>

---

## One workspace, from research to records

Budget Terminal brings public market data and your saved financial records into an
Electron app built with React and TypeScript. Move from a market overview to company
fundamentals, charts, options, and valuation while carrying the same ticker between
research pages.

| | What you can do |
| :--- | :--- |
| **Follow the markets** | Heatmaps, ETFs, forex, crypto, commodities, news, and economic events. |
| **Research companies** | Fundamentals, valuation, institutional activity, and focused topic pages. |
| **Study price action** | Charts, technical indicators, options, quantitative tools, and backtests. |
| **Track your money** | Portfolios, personal finance, Cards, and projections with local records. |
| **Extend the workspace** | Local [MCP](docs/local-mcp.md) tools, [Agents](docs/agents.md) on your CLI sign-in, and [phone access](docs/mobile-access.md). |

On desktop, press **Ctrl+K** (⌘K on Mac) and try `NVDA valuation`,
`portfolio exposure`, `add holding`, `MSFT journal` or `backup`.
[Dashboard customization, portfolio analysis and journal reviews](docs/user-guide.md#daily-workflows)
use the existing workspaces.

## Screenshots

Captured from the rendered desktop app with the checked-in
[demo portfolio](fixtures/demo-user-data.json). Holdings are fictional.
Market panels use public providers and may show delayed or unavailable data.
See [capture details](docs/assets/screenshots/README.md).

<p align="center">
  <img src="docs/assets/screenshots/charts.png" alt="Charts page with price history, volume, technical tools, and demo watchlists" width="920">
</p>
<p align="center"><em>Charts — price history, technical tools, options, and backtests.</em></p>

<p align="center">
  <img src="docs/assets/screenshots/global.png" alt="Global page with world market overview panels" width="920">
</p>
<p align="center"><em>Global — markets, macro, and events at a glance.</em></p>

<p align="center">
  <img src="docs/assets/screenshots/personal-finance.png" alt="Personal Finance page with fictional cash, debt, bills, and reserve goal" width="920">
</p>
<p align="center"><em>Personal Finance — accounts, bills, and goals, stored locally.</em></p>

<details>
<summary><strong>More screenshots (Portfolio, Dashboard, Focus, Dictionary, mobile)</strong></summary>

![Portfolio](docs/assets/screenshots/portfolio.png)

![Dashboard 2.0](docs/assets/screenshots/dashboard-2.png)

![Focus Dashboard](docs/assets/screenshots/focus-dashboard.png)

![Dictionary](docs/assets/screenshots/dictionary.png)

<p align="center">
  <img src="docs/assets/screenshots/mobile-portfolio.png" alt="Mobile Portfolio" width="30%">
  <img src="docs/assets/screenshots/mobile-dashboard-2.png" alt="Mobile Dashboard 2.0" width="30%">
  <img src="docs/assets/screenshots/mobile-workspaces.png" alt="Mobile Workspaces" width="30%">
</p>

</details>

## Why local-first?

Your financial records are exactly the data most people don't want sitting in
someone else's cloud. So Budget Terminal keeps them on your computer by default —
no account, no hosted copy, nothing to leak from a server that doesn't exist.
Agents still get to help: local [MCP](docs/local-mcp.md) tools let Claude Code,
Codex, and similar clients query your research and records on your own machine,
and optional [Tailscale mobile access](docs/mobile-access.md) puts the same
workspace on your phone over your own network. Note: the MCP server runs locally,
but records a cloud CLI agent reads are sent to that agent provider (such as
Anthropic, OpenAI, or xAI), unless you run an on-device local GPU model.

Sync is available if you want it, but it's **opt-in**: [Convex sync](docs/convex-sync.md)
(Google sign-in) stores a whole snapshot of your data (up to 750 KB UTF-8) so
your devices stay in step. **Status & limits:** it is **not end-to-end encrypted**
(stated in Settings before you enable it), disconnect keeps the cloud copy (no
one-click cloud deletion yet), local JSON files are unencrypted with an automatic
backup written to Downloads on saved changes, and production rollout acceptance
is still in progress ([production-release.md](docs/production-release.md)). You
can point Settings → Cloud sync at your own Convex deployment URL without
rebuilding from source.

## Honest limitations

Budget Terminal is a **personal research and records workspace**, not a broker
and not investment advice. It cannot place trades.

- **Market data** comes from public providers and may be delayed, incomplete,
  or temporarily unavailable. Treat it as research context, not a trading feed.
- **The Windows installer is not code-signed yet**, so SmartScreen will warn —
  choose **More info**, then **Run anyway**. Source and releases are public if
  you'd rather inspect or build it yourself.
- **macOS** has no packaged download yet; it launches from source.
- **Supported installs:** Windows and Linux packaged builds, plus source
  launchers on Windows, Linux, and macOS.

Questions? The [website FAQ](https://wong-zhen-yi.github.io/Budget-Terminal/#faq)
covers the common ones; otherwise try
[r/BudgetTerminal](https://www.reddit.com/r/BudgetTerminal/) or
[Discussions](https://github.com/Wong-Zhen-Yi/Budget-Terminal/discussions).

## Quick start

### Packaged install (no Node.js or Git)

**System requirements:** Windows 10/11 64-bit (`x64`) or Linux 64-bit (`x64`).
ARM64 machines and macOS launch from source. Allow ~200 MiB for the app plus
local market caches.

Prefer a **tagged release** (`v0.1.0` and later) from
[Releases](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases) for day-to-day use —
tagged installs stay on the **stable** update channel. The `latest-build`
prerelease tracks every `main` push and can change without a version bump — use
it only when you want the newest build. Each release includes `SHA256SUMS.txt`
for manual verification.

- **Windows (one click, ~150 MiB, x64):** download
  [Budget-Terminal-Setup.exe](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal-Setup.exe)
  and open it. If SmartScreen appears, choose **More info**, then **Run anyway**.
  Or in PowerShell: `irm https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/install-windows-setup.ps1 | iex`
- **Linux (one enter, ~183 MiB, x64):** paste this in a terminal:

```bash
curl -fsSL https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/install-linux-appimage.sh | bash
```

### From source

Manual `npm install` requires Node `22.23.4+`, `24.22.1+`, or `26.12.1+` and
`npm >= 10.9.8` (the launchers install or repair a supported runtime automatically).

```bash
git clone https://github.com/Wong-Zhen-Yi/Budget-Terminal.git
cd Budget-Terminal
```

- **Windows:** double-click [Launch Budget Terminal.cmd](launchers/windows/Launch%20Budget%20Terminal.cmd)
  (or run `npm run setup` then `btd`).
- **Linux:** double-click [Launch Budget Terminal.sh](launchers/linux/Launch%20Budget%20Terminal.sh),
  or run `npm run setup:linux` once for desktop shortcuts and `btd`.
- **macOS:** `sh scripts/launch-posix.sh` from the checkout.

The app loads every implemented page at launch. Startup progress and build
version/commit info stay in Settings. Try the [demo profile](docs/install.md#demo-data)
(`btd -Demo`) for sample portfolios without touching your records.

Requirements, SHA-256 verification, uninstall/data removal, and platform notes:
[Install guide](docs/install.md).

## Explore the workspaces

**70 implemented pages**, including Settings and two optional Labs pages
(Dashboard Lite and News Lite).

| Workspace | Pages |
| :--- | :--- |
| **Overview** | Dashboard, Dashboard 2.0, Dashboard Lite (Labs), Pre-Market, News, News Lite (Labs), Calendar, YouTube, Dictionary |
| **Markets** | Heatmap, Up/Down, Trading Volumes, Beta, Market Cap, Price, ETF, S&P500, Forex, Crypto, Polymarket |
| **Research** | Browser, Stocks, Discovery, Fundamentals, Scorecard, DefeatBeta Terminal, Valuation, Institutions |
| **Focus** | Focus Dashboard, Macro, BMNR, Bitcoin, Ethereum, PLTR, HOOD, HIMS, SOFI, MU, GOOGL, Anthropic, AMZN, AVGO, NVDA, Semiconductors, Homebuilders, VST, Gold, Oil, Memory |
| **Trading** | Charts, Options, Technical Indicators, Quant, Backtest, Algos |
| **Macro & events** | Global, Economic, Bonds, Money, IPO, Politics |
| **My money** | Portfolio, Personal Finance, Cards, Projections |
| **Articles** | Articles |
| **Agents** | Agents |
| **Notifications** | Notifications |
| **Settings** | Settings |

Star pages to pin Favorites. Use **Ctrl+K** or **backtick** for page search.
Provider routing and quote labels are in [public data routing](docs/public-data-routing.md).

## Your data and your workspace

- **Local records and backups.** Financial records stay outside the checkout.
  Settings provides JSON export/import and automatic backups. See [user guide](docs/user-guide.md#saved-data-and-backups).
- **Desktop and phone.** Optional [Mobile Access](docs/mobile-access.md) serves the same records over Tailscale.
- **Local MCP tools.** Connect research and saved-record tools to Claude Code, Codex, and other clients. See [MCP setup](docs/local-mcp.md).
- **Optional cloud sync.** Google sign-in syncs snapshots when you opt in. See [Convex sync](docs/convex-sync.md), [database integration](docs/database.md) and [privacy / retention](docs/database.md#privacy-retention-and-support).

## Documentation

- [Website](https://wong-zhen-yi.github.io/Budget-Terminal/) — landing page with demo video ([`site/`](site/README.md))
- [Install and launch](docs/install.md) — launchers, updates, demo mode, Linux/Steam Deck notes
- [User guide](docs/user-guide.md) — readiness, freshness, backups
- [Security policy](SECURITY.md) — how to report vulnerabilities privately
- [Maintainer support](docs/maintainer-support.md) — triage, channels, release notes
- [Local MCP](docs/local-mcp.md) — client registration and tools
- [Development](docs/development.md) — architecture and verification
- [Database integration](docs/database.md) — local JSON stores, revisions and cloud snapshots
- [Convex database setup](docs/convex-sync.md#which-setup-do-you-need) — step-by-step cloud sync, AI coding agent runbook, Google OAuth and local Convex setup
- [Agents](docs/agents.md) · [Browser](docs/browser.md) · [Mobile Access](docs/mobile-access.md) · [Updates](docs/updates.md)

## Contributing

If Budget Terminal is useful, please
[⭐ star the repository](https://github.com/Wong-Zhen-Yi/Budget-Terminal).

[Bug reports](https://github.com/Wong-Zhen-Yi/Budget-Terminal/issues/new/choose)
and feature ideas are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for the
short version, or ask in
[Discussions](https://github.com/Wong-Zhen-Yi/Budget-Terminal/discussions) /
[r/BudgetTerminal](https://www.reddit.com/r/BudgetTerminal/).
Use the bug template (OS, install path, version, steps). For code
changes, follow [AGENTS.md](AGENTS.md) and run:

```bash
npm run typecheck
npm run probe:charts -- --offline
```

Keep credentials, personal financial records, browser profiles, Agent history, and
generated bundles out of commits. Security issues: see [SECURITY.md](SECURITY.md).

## License

MIT — see [LICENSE](LICENSE).

---

<p align="center">
  <strong>Budget Terminal</strong><br>
  Your markets and money records, on your computer.<br>
  <a href="https://wong-zhen-yi.github.io/Budget-Terminal/">Website</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal-Setup.exe">Windows</a> ·
  <a href="#quick-start">Linux</a> ·
  <a href="https://www.reddit.com/r/BudgetTerminal/">r/BudgetTerminal</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/discussions">Discussions</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal">Star on GitHub</a>
</p>
