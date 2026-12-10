@echo off
rem The shared build adds an Algos page for SMA, EMA, MACD, and Bollinger rule bots.
rem The shared build adds Grok Build as an Agents runtime beside Claude Code, Codex and Ollama.
rem The shared build plans the Linux daily shortcut so the desktop launcher can update while the development checkout stays put.
rem The shared build opens desktop shortcuts from a clean main checkout so a development branch can stay put.
rem The shared build records a daily app checkout plan so desktop shortcuts can update while a development branch stays put.
rem The shared build can package a macOS Budget-Terminal.dmg via npm run package:mac on a Mac.
rem The shared build clears transitive npm audit findings with root dependency overrides and refreshes Focus maintenance coverage notes.
rem The shared build keeps the cloud sign-in popup off at startup unless you opt in.
rem The shared build adds public maintainer readiness docs, security reporting, and issue templates.
rem The shared build asks before a cleared library replaces cloud data and keeps recovery copies of damaged stores.
rem The shared build clarifies sync waiting status, demo sync copy, and published privacy retention.
rem The shared build finds cloud sync when searching Settings for articles.
rem The shared build titles the backup file dialogs Export and Import saved data.
rem The shared build notes that automatic backups include articles.
rem The shared build aligns the MCP note with Clear all saved data.
rem The shared build matches the maintenance footnote to Clear all saved data.
rem The shared build finds backup and clear controls when searching Settings for articles.
rem The shared build clears articles with Clear all saved data and says so in the result.
rem The shared build drops the repeated pending label on cloud sync idle status.
rem The shared build names backup export, import and clear as saved data.
rem The shared build warns that backup clear and import cover articles too.
rem The shared build documents local JSON stores and cloud snapshot integration in docs/database.md.
rem The shared build explains cached update checks and clearer ahead or unsupported status.
rem The shared build keeps Check for updates on every Settings tab.
rem The shared build finds update settings via packaged install and build search.
rem The shared build labels source vs packaged update channel in Settings.
rem The shared build shows the short commit in Settings update status.
rem The shared build keeps packaged auto-update current on every main push and tolerates future platforms.
rem The shared build steers Linux site visitors to the one-enter install instead of the raw AppImage.
rem The shared build adds Copy buttons beside the one-enter Windows and Linux install commands.
rem The shared build checks that one-enter Windows and Linux install scripts stay published together.
rem The shared build sends the site Linux button to the one-enter install command.
rem The shared build puts one-click and one-enter install steps on the GitHub Release page.
rem The shared build leads the README Quick start with one-click Windows and one-enter Linux install.
rem The shared build publishes one-enter install scripts on GitHub Releases so curl and irm work.
rem The shared build puts one-click Windows and one-enter Linux install first in the install guide.
rem The shared build leads Get started with one-click Windows and one-enter Linux install.
rem The shared build adds a one-enter Windows setup script that downloads and opens the installer.
rem The shared build clarifies Settings update states: held and demo labels, status text, accent styling, and a confirm dialog before restart.
rem The shared build adds a one-enter Linux AppImage install script for non-technical users.
rem The shared build refreshes the site hero caption and marks the launch-post checklist current for v0.1.0.
rem The shared build prompts when a background update check finds an installable update, once per published commit.
rem The shared build puts Windows and Linux install steps on the GitHub Release notes.
rem The shared build makes Settings update actions match: Retry after a failed check, Install update when restart is unavailable, and Restart to update in the dialog.
rem The shared build documents the AppImage FUSE 2 requirement and the extract-and-run fallback.
rem The shared build links README Download entries straight to the Windows setup and Linux AppImage.
rem The shared build documents direct Windows and Linux installer links and how to run the AppImage.
rem The shared build points the GitHub Pages Download buttons straight at the Windows setup exe and Linux AppImage.
rem The shared build publishes v0.1.0 install wording, a branded social preview, and gallery screenshots without Ask Agent or Obscure chrome.
rem The shared build fixes electron-builder Linux config so v0.1.0 packages can build in CI.
rem The shared build packages Windows NSIS and Linux AppImage installers for GitHub Releases.
rem The shared build adds an MIT license, a shorter README with install details in docs/, and absolute social preview URLs for the Pages site.
rem The shared build fixes elongated phone headings on the GitHub Pages landing page.
rem The shared build refreshes the GitHub Pages hero with a short demo tour video and clearer Download CTAs.
rem The shared build tightens the GitHub Pages landing page for phone widths and normal section titles.
rem The shared build adds a GitHub Pages landing site assembled from site/ and the demo screenshot gallery.
rem The shared build refreshes the GitHub README screenshots from a fresh demo capture on 9 December 2026.
rem The shared build clears Personal Finance and Up/Down layout rough edges from the skipped list.
rem The shared build keeps Up/Down price-target upside text from clipping.
rem The shared build keeps the Personal Finance goal ring inside its panel on narrow widths.
rem The shared build stops Ollama Agents welcome copy from promising web search.
rem The shared build adds restrained modal, button, context-menu and sign-in motion.
rem The shared build shortens Personal Finance chart motion, drops visit autoplay, and respects reduced motion.
rem The shared build tightens local Ollama prompts, prefers text models over vision twins, and keeps portfolio briefing steps clear.
rem The shared build keeps Ollama failure text readable in Agents run details.
rem The shared build stops telling the local Ollama agent it can search the public web.
rem The shared build sends Ollama only everyday Agent tools so local chats can call portfolio and news.
rem The shared build keeps News search hints fully visible, eases Dictionary list clipping, and clears Price table and scatter crowding.
rem The shared build keeps Price loading and failures in the table and chart instead of a status strip beside Fetch.
rem The shared build keeps long Calendar holiday names readable with ellipsis instead of spilling out of the table.
rem The shared build shows live News filter counts instead of an animation that could stick at zero.
rem The shared build removes more in-page load/freshness strips, shows Disconnected instead of a stale Agent Error, and uses -- for missing portfolio values.
rem The shared build hides the Semiconductors page load-status strip so refresh and failures stay in Settings.
rem The shared build adds Settings → Labs buttons to install Ollama and download the local model.
rem The shared build starts Ollama on its own and unloads the local model when a reply finishes.
rem The shared build keeps generated MCP schemas the same on Windows and Linux.
rem The shared build adds low-resource idle mode (Settings, Labs): desktop rendering and polling pause after inactivity while Mobile Access keeps serving the same link.
rem The shared build starts the headless phone server from a Linux systemd user unit at sign-in so Mobile Access links stay available without opening the desktop.
rem The shared build shows the local Ollama model on the Agents page without opening Controls.
rem The shared build finishes local Ollama as a third Agents runtime beside Claude Code and Codex.
rem The shared build keeps Stop off scheduled trackers, accepts GIF attachments, and shows why Agents settings or chat delete are unavailable.
rem The shared build makes Agents errors, run times, focus and thinking labels easier to read.
rem The shared build requires a discrete GPU before the local Ollama agent can run.
rem The shared build adds Ollama as a local agent next to Claude Code and Codex.
rem The shared build routes Agents sign-in fixes to Check again, ignores disabled image-generation events, and keeps old generated images viewable.
rem The shared build clarifies Agents CLI/MCP copy, rejects unknown btd options, and aligns Haiku/Luna guidance.
rem The shared build replaces missing N/A with dashes, clears research-page freshness chrome, and keeps Polymarket off in-page Refresh.
rem The shared build replaces missing N/A placeholders with dashes, drops inline freshness footers on research pages, and cleans Polymarket button types.
rem The shared build drops Polymarket page Refresh buttons, points empty states at the title-bar reload, and clears Forex panel freshness footers.
rem The shared build keeps memory prices and the up/down cache private to your user, rejects hidden characters in news links, refuses links that cannot be opened, avoids Windows device names in save dialogs, stops other pages from framing the window, and keeps ticker, Telegram, and API-key fields from browser autofill.
rem The shared build keeps settings, cards and articles private to your user, saves exports under a file name only, and blocks external links that hide characters.
rem The shared build writes portfolio files for this user only, checks the mobile window token in constant time, and blocks external links that hide whitespace.
rem The shared build keeps saved holdings, personal finance and settings private to your user account.
rem The shared build adds a Copy reply button to Agent chats.
rem The shared build shows dashes instead of zeros in the Technical Indicators summary before a scan has run.
rem The shared build now shows the live filtered match count in the TabPicker header.
rem The shared build now traps keyboard focus inside Modal dialogs and restores trigger focus on close.
rem The shared build uses the Budget Terminal name for shortcuts and the update source.
rem The README describes background Mobile Access and Telegram.
rem The shared build now starts Telegram polling in --background sign-in mode without opening the desktop window, lazy-loading data services and the in-process research dispatcher on demand.
rem The shared build adds the background phone server that Launch on startup runs at sign-in.
rem Convex cleanup retires nine archived tables and the GitHub OAuth component. Cloud sign-in uses Google.
rem The shared build routes live stock quote eligibility and the merged Finnhub/Hyperliquid live stream through one quote router.
rem The shared build unifies service operations behind the declarative operation catalog, main-process dispatcher, and AST-based MCP schema generator.
rem The shared build caps CLI argument nesting below the MCP SDK limit and reads CLI stdin arguments as UTF-8.
rem The shared build reports CLI usage errors as JSON and rejects overflowing or deeply nested argument JSON.
rem The shared build lets the shell CLI find the checkout's MCP server from any folder.
rem The shared build adds a Python shell CLI for the local MCP server in agent-harness.
rem Local Convex development uses ports 3220 and 3221 via convex:dev:local.
rem The shared build sets up a new Telegram bot's command menu when you first message it, and explains that commands need receiving turned on.
rem The shared build explains step by step how to find your numeric Telegram user ID during bot setup.
rem The shared build lets you connect the Agents Telegram bot from the phone's Agents page.
rem Update checks keep Settings current and recover failed launches without rewriting the lockfile.
rem The shared build wraps full Polymarket card titles and fits cards to narrow screens.
rem The shared build loads Heatmap Nasdaq 100 and Dow 30 selections in the foreground so they no longer stall on mobile.
rem The shared build applies published updates before building, rolls back an update that fails to build, and offers Restart to update in Settings.
rem The shared build notes that the startup probe's Invalid visible symbols log line is an expected rejection test.
rem The shared build fixes review findings in verify, render and the startup, IPO and launch-on-startup checks.
rem The shared build adds npm run verify and npm run render, a page-registry check, decision records and project skills for agents, removes the IPO and Institutions Refresh buttons in favour of F5, preloads Settings ^> Launch on startup, and repairs the probes that had drifted from the app.
rem The shared build adds a Memory Focus page: DRAM, module, NAND and card spot prices per GB, an interactive all-memory $/GB history and its MCP tool.
rem The shared build backs Budget Terminal.exe from npm run setup:windows, so the exe always opens current source.
rem Mark platform-specific build dependencies as development-only in package-lock.json.
rem The shared build opens Incorporation Map beside S^&P500 with zoomable USGS maps and company dots.
rem The shared build adds an S^&P 500 incorporation map using SEC filing jurisdictions.
rem The shared build rebuilds Institutions around quarter consensus, conviction moves, a preloaded stock dossier and active managers.
rem The shared build rebuilds IPO around the year's class (median return, monthly pricings, return spread), a filterable aftermarket and a pipeline split into scheduled, terms-set and filed deals, with a SPAC filter.
rem The shared build keeps the incorporation map loaded, fetches only U.S. tiles and spreads company dots inside each state.
rem The shared build generates identical MCP schemas on Windows and Linux checkouts, and keeps this file in CRLF line endings.
rem The shared build adds a Linux double-click launcher (launchers/linux) that installs a private Node.js runtime when none is found.
rem The shared build serves the phone UI from the Vite dev server in development runs, with hot reload in the phone preview, and names the Vite version in development output.
rem Desktop Agents uses the latest Codex Terra and Luna models from the shared build.
rem The shared build shows only whole rows in Portfolio's Today by position strip (Top N of M when space is short), keeps the PERP tag readable on Price and Market Cap, and fits the Price table without sideways scrolling.
rem The shared build batches Yahoo quotes (Forex, Dashboard, Oil, Semiconductors, Homebuilders) and dates daily bars in each exchange's timezone so summer forex changes are no longer flat.
rem The shared build refines the UI: one MCP Offline chip, a sidebar that fits the window, shared heatmap colours, no in-page load notes, Options opening on SPY, and tidier Stocks, Crypto, Economic, Portfolio and Finance layouts.
rem The shared build makes the phone view browser-friendly: Back steps through pages, double-tap opens rows, wide tables keep the ticker in view, controls are finger-sized and Add to Home Screen opens full screen.
rem The shared build adds back/forward page history, Ctrl+1-9 favorites, Ctrl+PgUp/PgDn paging, ticker right-click menus, chart pop-out windows and remembered window placement.
rem The shared build installs Convex 1.51 and Convex Auth 2.1 for cloud sync. Cloud deployment uses the separate Convex setup commands.
rem The shared build adds a Launch on startup switch in Settings Labs that opens the most recent build when you sign in to Windows.
rem The shared build loads Focus headline figures as sources respond and uses market observation dates for Gold and Oil quotes.
rem The shared build keeps the Polymarket chart at its natural height on phones instead of stretching it to the trade table.
rem The shared build keeps fresh Technical Indicators results visible on phones whose clock runs slightly behind the computer.
rem The shared build opens the window only once the opening page has rendered, instead of a blank frame.
rem The shared build keeps BMNR mNAV visible when Yahoo market cap is unavailable by using share price times the filed share count.
rem The shared build keeps only the phone header and page strip fixed, so every page's title, toolbars and tables scroll together.
rem The shared build removes the demo, mobile and macOS/Linux launchers; this file is the only launcher.
rem The shared build includes Google sign-in alongside GitHub on the startup popup and in Settings cloud sync.
rem The shared build uses less idle CPU: no hidden API-usage polling, slower settled cloud-sync checks, and cheaper cache saves.
rem The shared build adds QR codes for the existing phone links in Settings Labs.
rem The shared build adds Claude as an Agents provider and Claude Code, Claude Desktop and MCP prompt support.
rem The shared build loads the open mobile page before background preloads for unseen pages, so Polymarket appears promptly.
rem The shared build lets phone pages such as Polymarket, Charts, Valuation, Economic and Dictionary scroll their headers away.
rem GitHub demo screenshots reflect the current app; this launcher rebuilds desktop and MCP source.
rem The shared build includes single-line mobile toolbars and swipeable tab groups.
rem The shared build adapts mobile layouts to compact, standard, large and landscape phone sizes.
rem The shared build adds /prompts to Telegram for the four Agents quick prompts.
rem Open the phone viewport from Settings, Labs, Mobile Access.
rem The shared build includes animated reload progress on desktop and mobile.
rem The shared build includes the Forex currency converter with SGD to USD selected by default.
rem The shared build includes the mobile Workspaces page with grouped page pills.
rem The shared build includes 17 staggered index callouts inside the mobile Global map.
rem The shared build includes compact Portfolio and research toolbars for phone layouts.
rem The shared build includes the mobile Dashboard 2.0 portfolio stack and Agent Chat card.
rem Select a viewport model and launch the connected mobile window from Settings Labs.
rem Mobile Access includes a button to copy the Tailscale setup commands after the shared build.
rem Telegram /mobile turns on Mobile Access and retrieves private links. /restart relaunches the app.
rem For the mobile News toolbar with collapsible filters and tools, run btd mobile.
rem The shared build includes the compact phone navigation and touch-friendly page picker.
rem The shared build includes the direct Tailscale link under Settings > Labs.
rem Temporary sample data opens with btd -Demo; there is no separate demo launcher.
rem The shared build includes the streamlined Charts workspaces and updated chart rendering.
rem The shared dependency install uses the project's pinned esbuild script approvals.
rem The shared build brings the Dashboard Lite chart layout to Dashboard 1.
rem Use btd for visible startup checks and a desktop app that runs independently of its terminal.
rem The shared build includes search across all Settings categories.
rem The shared build includes the live News Lite layout in Settings Labs.
rem Open docs/design-prototypes/news/news-workspace.html for the standalone News prototype.
rem The shared build includes Dashboard Lite and the experimental controls in Settings Labs.
rem The shared build opens the alphabetical Focus Dashboard with two headline metrics on every card.
rem The shared build includes BMNR's prominent filed cash balance and refined treasury layout.
rem The shared build includes the completed Anthropic IPO and Nasdaq ANT listing.
rem The shared build includes provider fallback fixes and Finnhub-free Heatmap and Semiconductors data.
rem The shared build includes live Finnhub portfolio ticker flashes on both dashboards.
rem The shared build applies source downloaded through Settings or btd update on the next launch.
rem Shared build includes both Ethereum views, the opening page preference, Obscure controls and current MCP schemas.
rem Agents connects when external MCP servers are offline.
rem Projections keeps BMNR chart data available when the options listing fails.
rem Ethereum Focus metrics and growthepie MCP schemas rebuild through the shared launcher.
rem The shared build restores the cloud deployment previously verified with GitHub sign-in.
rem GitHub sign-in uses the shared cloud's OAuth configuration check.
rem GitHub sign-in uses Budget Terminal's shared cloud deployment.
rem The shared build includes faster startup recovery and hides empty portfolio cards.
rem Pre-Market opens from the Overview workspace after the shared build.
rem The shared build includes NVDA Focus and its MCP tool.
rem The shared build includes Macro indicator trends, the Treasury yield curve and release countdowns.
rem Adaptive cache budgets and idle Quant worker cleanup rebuild through the shared launcher.
rem Agents retains Desktop and Telegram history for up to 30 days within storage limits.
rem Agents History rebuilds with Desktop and Telegram filters and a dedicated transcript reader.
rem The shared build keeps heatmaps in place when changing timeframes and removes inline data diagnostics.
rem Macro centers Activity, Prices and Employment beside the compass, release schedule and rates.
rem Macro cycle compass shows nine states and release changes through the shared build path.
rem Agents includes the Summarize macro quick prompt; rebuild current source through the shared launcher.
rem Macro Focus, shared economic startup data and MCP screenshot schemas rebuild through the shared launcher.
rem Heatmap historical replay builds automatically with paced Yahoo batches.
rem The shared build includes the UTF-8 fix for Heatmap historical replay.
rem Anthropic funding, customer depth, compute ratios and capital visualisations rebuild through the shared launcher.
rem HOOD Focus quarterly earnings charts, headline metrics and MCP schemas rebuild through the shared launcher.
rem Anthropic Focus research, source update checks and MCP tools rebuild through the shared launcher.
rem GOOGL Focus, quarterly SEC drivers and MCP schemas rebuild through the shared launch path.
rem News reader and scoped clipboard exports rebuild through the shared launcher.
rem The shared build uses Google-only cloud sign-in and retires saved GitHub sessions.
rem The shared build gives macOS and Linux the same btd commands as Windows, including restart and mobile.
rem The shared build opens a single terminal when the Linux desktop shortcut is double-clicked.
rem The shared build adds the Claude Code agent provider and stops a fresh device uploading default data to an empty cloud.
rem The shared build fixes Agents tool calls on Claude Code that failed with "request must be object".
rem The shared build syncs automatically after Google sign-in: no workspace choice, and a new device restores or uploads on its first sync.
rem The shared build replaces the Codex, Claude and Claude Code agent providers with the built-in Pi agent runtime.
rem The shared build connects Pi without an API key through the signed-in Claude Code CLI or an in-app subscription sign-in.
rem The shared build starts agents on Haiku when no model has been chosen.
rem The shared build installs an AppArmor profile when Ubuntu blocks Electron's sandbox, instead of failing at the Electron check.
rem The shared build makes Settings > Labs > Launch on startup work on Linux through an XDG autostart entry.
rem The shared build sizes the Dashboard 2.0 phone Portfolio Pie to its ring and legend so neither is clipped.
rem The shared build keeps Mobile Access links working after a rebuild and reloads a phone page whose files failed to load.
rem The shared build starts Budget Terminal in its own systemd scope on Linux, so closing the launching terminal or agent no longer crashes it.
rem The shared build shows a working Claude Code command in Local MCP client setup, naming the server before its data folder setting.
rem The shared build lays out Portfolio's Today by position strip as side-by-side ticker columns with up and down bars, so a short strip shows more tickers.
rem The shared build runs Agents on the signed-in Claude Code and Codex CLIs instead of Pi, offering only the newest Claude Haiku and GPT Luna, named by version.
rem The shared build labels agent tool calls with rejected arguments as correctable and stops counting them as lost coverage once the agent retries successfully.
rem The shared build stops agents refetching the same tool: oversized results list their collections and fields, and Claude Code accepts the full result budget.
rem The shared build starts each agent conversation and its Budget Terminal MCP session only when a prompt is sent, so connecting and New chat use no tokens.
rem The shared build uses Hyperliquid perps, then Yahoo, for stocks whose Finnhub quote only repeats the last close, such as pre-market before Finnhub streams a trade.
rem The shared build gives Polymarket its own navigation icon, and the loading probe checks pages as they now render, without freshness notes.
rem Finnhub streaming-first refresh, visible-stock priorities and idle/session savings rebuild through the shared launcher.
rem Settings dashboard keeps the five slowest pages stable during startup updates; rebuilt through the shared launcher.
rem Shared snapshot validation, account quotas and typed cloud contracts rebuild through the shared launcher; deploy backend policies separately.
rem Live two-device sign-in, rotation and isolated revocation verified; the shared launcher builds current auth source.
rem Auth workspace ownership, async credential storage and session controls rebuild through the shared launcher.
rem Auth restores saved sign-in and remembers Don't show again; rebuilt through the shared launcher.
rem GitHub sign-in requires the exact v2 callback registered in its OAuth App; see docs/convex-sync.md.
rem Convex Auth v2 and MCP rebuild through the shared launcher; reconnect cloud sync in Settings after upgrading.
rem Homebuilders has an independent housing-economics layout with mortgage scenarios and a builder capital map.
rem Homebuilders Focus page and read-only MCP tool rebuild from current source through the shared launcher.
rem Crypto panels fit the viewport with bounded data lists; rebuilt through the shared launcher.
rem Calendar fits the viewport with responsive month rows and bounded information panels; rebuilt through the shared launcher.
rem Agents live status isolates intermittent Telegram failures; rebuilt through the shared launcher.
rem Trading Volumes and Beta support pointer-centered scroll zoom and reset; rebuilt through the shared launcher.
rem TickerTick news and MCP descriptions rebuild from current source through the shared launcher.
rem Scorecard uses a company comparison matrix and focused analysis panel; rebuilt through the shared launcher.
rem Price page omits the successful-results source summary; rebuilt through the shared launcher.
rem Settings Page Load Order uses stable, readable columns; rebuilt through the shared launcher.
rem Portfolio LLM and ticker exports copy directly to the native clipboard on Windows, macOS and Linux.
rem Agents chat supports smooth middle-click scrolling in page and embedded views.
rem MCP tools and schemas rebuild from current source on every launch; see docs/local-mcp.md.
rem Gold and Oil pages are in the Focus workspace.
rem Finnhub prioritizes saved portfolio stocks for pre-market/live feeds and REST refreshes; see docs/finnhub-streaming.md.
rem Dependency security refresh: patched Electron and schema-generation dependencies; see docs/dependency-maintenance.md.
rem Focus provider verification: npm run probe:maintenance-live -- --focus
rem Maintenance checklist and verification commands: docs/maintenance/Maintainence.md
rem Windows terminal command: btd restart saves, rebuilds and reopens the app.
rem Run btd --help for all Windows terminal commands and options.
rem Telegram: natural screenshot requests use MCP and send photos without captions or follow-up text.
rem Trading Volumes defaults to a compact YTD table beside the expanded dot plot.
rem Crypto bypasses Finnhub for coins, stock proxies and live updates; shared builds refresh app and MCP.
rem Windows double-click entry point; shared setup and startup live in scripts/.
rem Keep dependency checks and build output visible in this terminal before opening the app.
rem Shared launcher presents five numbered stages with measured completion times.
rem Incremental charts, indexed live updates and cache checkpoints: docs/performance.md.
rem macOS and Linux start with sh scripts/launch-posix.sh; this is the only double-click launcher.
rem Curated design references live in docs/; output/ is for ignored local captures.
rem Settings dashboard groups quiet providers, keeps chart axes and page configuration counts readable through the shared launcher.
rem Repository guidelines clarify startup verification and temporary Electron profiles.
rem The shared launcher checks that the new Budget Terminal icons and wordmark are present before opening.
title Budget Terminal
cd /d "%~dp0..\.." || exit /b 1
echo.
echo   Preparing Budget Terminal launcher...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "scripts\launch-windows.ps1" -Attached
if errorlevel 1 goto :launchFailed
exit /b 0

:launchFailed
echo.
echo Budget Terminal could not open. Check the error above. Press any key to close.
pause >nul
exit /b 1
