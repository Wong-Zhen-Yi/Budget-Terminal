# Data, startup and backups

[Back to the README](../README.md)

## Daily workflows

- In a populated desktop **Dashboard 2.0**, choose Agents, Exposure or News in the center. Swap charts exchanges the pie and heatmap. Both choices persist on this device. An empty profile still opens Start here.
- Press **Ctrl+K** (⌘K on Mac) to search visible pages and actions. Try `add holding`, `portfolio exposure`, `net worth`, `backup`, `AAPL charts` or `NVDA valuation`. Use the arrow keys and Enter to select. Ticker suggestions interpret your input without verifying that the symbol exists.
- **Portfolio → Exposure** ranks included long positions by unrealized dollar gain or market value. Percentage point contributions divide each gain by total cost. They sum to the simple return on cost before rounding. These figures exclude cash, debt, options, closed trades, dividends and currency conversion. Missing USD marks suppress weights and overall returns. Sectors uses heatmap classifications. Change the slider to estimate the impact of moving each group independently while the rest stays flat. Funds count once, without underlying holdings.
- Choose **Journal** beside a position or type `MSFT journal` in the picker. In **Articles → Investment journal**, type a ticker and choose New thesis. Fill in the Markdown prompts and save. In reading mode choose New review for a dated draft based on the saved entry. Save that draft as a separate article to keep both versions. History filters the library by the exact ticker. Leave the `Journal · MSFT` topic intact to keep the link. Journal entries follow normal article permissions, exports, optional sync and backups.

## Startup and data freshness

Startup begins loading every implemented page, including hidden and unvisited
pages. The current page, favorites and recent pages help order the work; previously
observed load times also inform ordering. Pages share cached queries where
appropriate, and local-only pages use saved data. Once startup finishes, page
switching uses the prepared content. Startup progress and provider failures remain
visible; failed pages are not treated as ready. Background work yields to foreground
requests and reuses fresh cached results.

After startup completes, prepared remote pages refresh in the background at their
source expiry, including pages you have not visited. Failed refreshes retry after
one minute while retaining usable content and visible failure details. Local data
continues to use change events. Live price headers have their own timestamps and
do not shorten the freshness of chart history or company statements.

Remote page snapshots are saved incrementally in the local Electron profile, even
while Browser or Agents polling continues. Startup restores them before warming
**every** implemented page. Fresh snapshots do not need another provider request;
only missing, expired or incomplete results reload. Existing content stays visible
while expired data refreshes, and age/failure indicators are not reset to look fresh.
Refresh and F5 remain available when you want new data explicitly.

Settings > Data > **Cache and startup** controls independent disk budgets: by
default, 256 MiB of page snapshots retained for 30 days, 2 GiB of market data
(including reusable historical series), and 512 MiB of images and previews.
Images cannot evict market data. Existing caches are retained in place. Limits
apply immediately and survive restarts; lowering them evicts older entries.
Snapshot retention can range from 7 to 90 days and is separate from freshness.
Daily chart history checks every 30 minutes, company fundamentals every 24 hours,
and the stock-directory page every 24 hours. Live quote, intraday-chart and news
intervals remain unchanged. Manual Refresh still requests new data.

The panel reports bytes used, saved/restored queries, retention exclusions,
evictions, service cache reads, and startup/background refresh reasons. Counters
cover this session; saved bytes and entries reflect disk contents. Cached pages
show their retrieval time while refreshing, and keep update failures visible.
A normal
window close gives pending renderer saves up to three seconds to commit. Failed
refreshes retain usable previous snapshots. Old cache formats upgrade in place;
Settings' cache reset still clears saved remote data. A first run, cache reset,
expired snapshot or budget eviction can still require downloads. Browser sessions,
Agent conversations/images and local financial/settings records are excluded from
the remote snapshot cache and remain managed by their separate private stores.

Settings > Data Health shows startup task timings and the latest observed feed
results, including snapshots loaded before a page is visited. Up to 500 panel
records persist in the local renderer profile; older
records are marked **Previous session** and do not count as current health. Clear
removes that history. The report retains source retrieval times; freshness follows
each dependency's expiry, so long-lived classifications do not make current quotes
appear stale. Real refresh failures and missing coverage remain visible.

Valuation, ETF and Portfolio Metrics show source, freshness, snapshot time and data
issues beside their results. ETF and portfolio history also show coverage. Snapshot
time is not an exchange quote timestamp or a statement's fiscal date. Cached and
partial results remain usable when a provider fails, with their limitations visible.

Market data comes from Yahoo Finance, SEC, fund issuers and other public providers.
Feed availability and coverage can vary. Yahoo requests share a rate gate; the
API usage bars in Settings show app-side request pressure, not a provider-reported quota.

## Saved data and backups

On Windows, the app saves data under
`%APPDATA%\BudgetTerminalElectron` and market caches under
`%LOCALAPPDATA%\BudgetTerminalElectron`. Other platforms default to
`~/.budget-terminal/data/BudgetTerminalElectron` and
`~/.budget-terminal/cache/BudgetTerminalElectron`. `APPDATA` and `LOCALAPPDATA`
can override these locations.

These data folders are outside the source checkout and are excluded from Git.
On the first launch after upgrading from a version that saved `portfolio.json`
under `apps/desktop/AppData/Roaming/BudgetTerminalElectron`, the desktop app
recovers that older portfolio if the current book is absent or still the empty
default. It keeps a copy of an empty current book before replacement and never
replaces a portfolio with holdings, cash, options, or custom organization.

Only one desktop process can own a data folder at a time. Launching the app again
brings the existing window forward, including when it is hidden or minimized.
A separate process using the same data folder still reports that the folder is
in use. The operating system releases ownership after a crash; no manual
lock-file cleanup is needed.

Stores start empty and writes are serialized and atomic. Settings → Data & storage →
**Backups & saved data** exports portfolios, the options tracker, personal finance,
Charts watchlists, Cards, articles and settings in one JSON backup. Imports replace
the corresponding saved data; the confirmation describes rollback behavior.
**Clear all saved data** removes those records, preserves settings, and writes a
rollback copy of the holdings store first.

A backup reminder appears in Settings when no export has been recorded or the last
backup was at least seven days ago. Every saved change to portfolios, options,
Personal Finance, Cards, articles or settings also updates `budget-terminal-backup.json` in
Downloads. The app replaces that same file atomically and reports failures without
discarding the local save or the previous backup. Imports and clearing saved data
update the file too. Keep a copy outside this computer. Open **Version history** in Backups & saved data for dated local copies with portfolio and article counts. Choose Restore and confirm to replace the saved package. A complete recovery copy is written first. Connected accounts may sync restored records. The history keeps the eight newest saves and the latest save in each of the seven most recent active days, four active weeks and six active months (UTC). These copies contain private records and remain on disk after clearing the library. They are ordinary JSON files in the local app data folder.

Renderer
preferences such as recent pages, chart drawings and data-health history are local
to the Electron profile and are not included in the JSON backup.

## Cloud sync privacy and retention

Optional Google sign-in copies the portable saved package to Budget Terminal's
Convex deployment. Local files remain the source of truth; the app works offline
without an account. See [database.md](database.md#privacy-retention-and-support)
and [convex-sync.md](convex-sync.md) for what syncs, what stays on the device,
encryption boundaries, retention, disconnect versus deletion, quotas and support.

The main window reopens at its last size, position and maximized state
(`window-state.json` in the Electron profile). If that monitor is no longer
connected, the window opens centered on the primary display. Pop-out chart
windows, opened from Charts or by right-clicking a ticker, start from the main
window's chart preferences. Changes made in a pop-out, including drawings, last
only until that window closes, and pop-outs close with the main window.
