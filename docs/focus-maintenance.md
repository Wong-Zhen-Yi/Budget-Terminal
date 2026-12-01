# Focus page maintenance

NVDA compares the latest, previous and year-ago quarters from NVIDIA's CFO commentary. Figures retain the publication's rounding and the latest commentary's platform classifications. The Newsroom archive is checked for new releases. Run `npm run probe:nvda` for parser and cache checks, `npm run probe:nvda -- --live` for the official disclosures, and `npm run probe:nvda-ui` after building for startup and viewport checks. The full market-provider check runs with `npm run probe:maintenance-live -- --only=nvda`.

Anthropic: `npm run probe:anthropic` runs deterministic source-parser, review-trigger, startup registration, permission and cache-fallback checks. Add `-- --live` to check official announcements, document fingerprints and SEC registration filings with an isolated data profile. After building, run `npm run probe:anthropic-ui --workspace budget-terminal-desktop` for research navigation, source links, update failures/recovery, warm startup/revisits and viewport checks. See [research maintenance](anthropic-focus.md) for the weekly review process.


Run `npm run probe:maintenance-live -- --focus` from the repository root to fetch every page in the Focus workspace using a temporary, isolated data profile. PLTR checks both its stock and fundamental endpoints; Semiconductors checks the entire catalog. All Yahoo requests share one process and its rate gate.

The command derives coverage from the Focus topic pages and fails if any topic lacks a live check. It checks Macro indicators and releases, Ethereum network and market data, Homebuilders ETF quotes, commodity quotes, stock charts and statements, semiconductor prices/history/profiles, and nonfinite numbers. It reports partial and stale feeds. Source warnings and complete envelopes are saved under the ignored `apps/desktop/out/maintenance/` directory. Replay a completed public-data report through the actual dashboard cards using `npm run probe:navigation --workspace budget-terminal-desktop -- --page-order-only --live-report=<report-path>`. A passing fetch verifies the current provider response and structural checks; it does not guarantee future provider availability or audit every reported figure.

Run deterministic calculation/parser/cache checks with:

```sh
npm run probe:maintenance -- --only=bitcoin,bmnr,pltr,hood,hims,sofi,mu,amzn,avgo,semiconductors,vst,memory,loading
```

After building, run renderer checks with:

```sh
npm run probe:maintenance -- --ui --only=bitcoin-ui,pltr-ui,hood-ui,hims-ui,sofi-ui,mu-ui,amzn-ui,avgo-ui,semiconductors-ui,vst-ui
```

Memory reads the public DRAMeXchange spot boards, monthly Internet Archive captures of those boards since 2014 and Our World in Data's long-run series. `npm run probe:memory -- --offline` covers unit parsing (bits on chip boards, bytes on module and card boards), eTT exclusion from the capacity-weighted baskets, archive backfill order and retry, and saved-history reloads. Without `--offline` it also reads each live source. If DRAMeXchange changes its homepage tables, update `parseDramExchangeBoards` in `apps/desktop/electron/shared/memory.ts` and its fixture in `apps/desktop/scripts/fixtures/memory.ts`.

Renderer probes exercise the existing explicit refresh hooks, retained snapshots, diagnostics, chart/layout behavior and warmed revisits. They must not restore removed refresh controls or global diagnostics banners.

The Vistra operations parser supports the third solar region first disclosed in its September 2026 filing and treats a disclosed production dash as zero. Unrecognized or missing production values still fail validation. HOOD propagates underlying stale financial statements to its lane and envelope freshness.

GOOGL has independent Search/Cloud economics, selectable revenue history, segment profit reconciliation, TAC and a quarterly cash allocation view. Its service is included in `--focus` live coverage. Run `npm run probe:googl` for SEC parser/cache checks (including Q4 versus annual columns), add `-- --live` for provider validation, and run `npm run probe:googl-ui` after building for startup, interaction, failure-retention and layout checks.
