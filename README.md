<p align="center">
  <img src="docs/assets/budget-terminal-banner.png" alt="Budget Terminal logo: a terminal prompt followed by three rising candlesticks" width="100%">
</p>

<h1 align="center">Budget Terminal</h1>

<p align="center">
  <strong>A desktop workspace for market research, portfolio tracking, and personal finance.</strong><br>
  Explore markets, follow companies, and keep your financial records together.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Electron-Desktop-47848F?logo=electron&amp;logoColor=white" alt="Electron desktop app">
  <img src="https://img.shields.io/badge/React-UI-149ECA?logo=react&amp;logoColor=white" alt="React user interface">
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&amp;logoColor=white" alt="Strict TypeScript">
  <img src="https://img.shields.io/badge/MCP-Local%20tools-7B61FF" alt="Local MCP tools">
  <img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license">
</p>

<p align="center">
  <a href="https://wong-zhen-yi.github.io/Budget-Terminal/">Website</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal-Setup.exe">Windows</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal.AppImage">Linux</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal">⭐ Star</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/issues">Report an issue</a>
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

## Screenshots

Captured from the rendered desktop app with the checked-in
[demo portfolio](fixtures/demo-user-data.json). Holdings are fictional.
Market panels use public providers and may show delayed or unavailable data.
See [capture details](docs/assets/screenshots/README.md).

<p align="center">
  <img src="docs/assets/screenshots/portfolio.png" alt="Portfolio with Demo Core Portfolio positions and daily moves" width="920">
</p>

<p align="center">
  <img src="docs/assets/screenshots/dashboard-2.png" alt="Dashboard 2.0 with demo portfolio, allocation, and heatmap" width="920">
</p>

<p align="center">
  <img src="docs/assets/screenshots/charts.png" alt="Charts page with price history, volume, and demo watchlists" width="920">
</p>

<details>
<summary><strong>More screenshots (Personal Finance, Focus, Dictionary, mobile)</strong></summary>

![Personal Finance](docs/assets/screenshots/personal-finance.png)

![Focus Dashboard](docs/assets/screenshots/focus-dashboard.png)

![Dictionary](docs/assets/screenshots/dictionary.png)

<p align="center">
  <img src="docs/assets/screenshots/mobile-portfolio.png" alt="Mobile Portfolio" width="30%">
  <img src="docs/assets/screenshots/mobile-dashboard-2.png" alt="Mobile Dashboard 2.0" width="30%">
  <img src="docs/assets/screenshots/mobile-workspaces.png" alt="Mobile Workspaces" width="30%">
</p>

</details>

## What to expect

Budget Terminal is a **personal research and records workspace**, not a broker
and not investment advice. Market panels use public providers and may be delayed,
incomplete, or temporarily unavailable.

- **Supported installs:** Windows and Linux packaged builds, plus source launchers
  on Windows, Linux, and macOS (macOS from checkout).
- **Optional features:** Tailscale [mobile access](docs/mobile-access.md), local
  [MCP](docs/local-mcp.md), Agents on *your* CLI sign-in, and opt-in
  [Google cloud sync](docs/database.md#privacy-retention-and-support).
- **Your data:** financial records stay on device by default. Cloud sync is
  whole-snapshot, not end-to-end encrypted — see the privacy section before enabling it.

## Quick start

### Packaged install (no Node.js or Git)

Prefer a **tagged release** (`v0.1.0` and later) from
[Releases](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases) for day-to-day use.
The `latest-build` prerelease tracks every `main` push and can change without a
version bump — use it only when you want the newest build.

- **Windows (one click):** download
  [Budget-Terminal-Setup.exe](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal-Setup.exe)
  and open it. If SmartScreen appears, choose **More info**, then **Run anyway**.
  Or in PowerShell: `irm https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/install-windows-setup.ps1 | iex`
- **Linux (one enter):** paste this in a terminal:

```bash
curl -fsSL https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/install-linux-appimage.sh | bash
```

### From source

```bash
git clone https://github.com/Wong-Zhen-Yi/Budget-Terminal.git
cd Budget-Terminal
```

- **Windows:** double-click [Launch Budget Terminal.cmd](launchers/windows/Launch%20Budget%20Terminal.cmd)
  (or run `btd` after the first setup).
- **Linux:** double-click [Launch Budget Terminal.sh](launchers/linux/Launch%20Budget%20Terminal.sh),
  or run `npm run setup:linux` once for desktop shortcuts and `btd`.
- **macOS:** `sh scripts/launch-posix.sh` from the checkout.

The app loads every implemented page at launch. Startup progress stays in Settings.
Try the [demo profile](docs/install.md#demo-data) (`btd -Demo`) for sample portfolios
without touching your records.

Platform notes (Steam Deck, AppArmor, updates, troubleshooting): [Install guide](docs/install.md).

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
are welcome. Use the bug template (OS, install path, version, steps). For code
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
  Markets, research, and personal finance in one desktop workspace.<br>
  <a href="https://wong-zhen-yi.github.io/Budget-Terminal/">Website</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal-Setup.exe">Windows</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal.AppImage">Linux</a> ·
  <a href="https://github.com/Wong-Zhen-Yi/Budget-Terminal">Star on GitHub</a>
</p>
