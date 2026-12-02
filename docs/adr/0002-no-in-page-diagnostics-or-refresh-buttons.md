# 0002 No diagnostics, status words or Refresh buttons inside pages

- Status: Accepted (2026-11-02, extended 2026-11-22 and 2026-11-26)
- Where: AGENTS.md "No Global Diagnostics Banners"; enforced by `probe:readiness-ui` and `probe:loading`

## Decision
- No global diagnostics strip (the former Page Loading Status banner) and no bottom status strip.
- No status words in page labels or panel subtitles: Ready, Refreshing, Incomplete, Failed,
  stale, fresh, cache age. Retrieval times may sit in a tooltip.
- **No page-level Refresh buttons.** Explicit refresh is the global reload in the title bar
  (F5, ⌘R), which re-runs the active page's warm task with `force` and then checks the other
  pages. Query hooks read `forcing()` so the global reload bypasses fresh caches. Scorecard is
  the single allowed exception. `probe:readiness-ui` fails on any other `Refresh` button.
- Refetching, timeframe changes and cached data must not insert a status block or move the
  surrounding layout. Diagnostics live in Settings.

## Why
The user asked for the banner's removal repeatedly; per-page Refresh buttons and status notes
were the same clutter in another form. On 2026-12-01 the IPO and Institutions rebuilds both
added a Refresh button because this rule was only written in a probe; it is written here now.
