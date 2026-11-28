# Goldfish Review Report: Intermediate Zoom-Out

**Target:** `design_draft.md` (full file, lines 1-466)

**Compared against:** `zoom_out_report.md`. The target has not been edited since that report.

## Reviewer Status

| Reviewer | Status |
| --- | --- |
| `egm-zoom-out` | completed (verdict: does not pass) |

## Notes

* Isolation: the reviewer reported that it did not open, or receive content from, any excluded root-level Markdown file. Excluded file names appeared to it only in the supplied git status.
* Some reviewer searches returned lines from `EGM.md` files inside subdirectories. These are not in the repository root.
* The reviewer did not read `README.md` because of the isolation rules, so alignment with it is unchecked.
* The synthesizer opened or searched the cited code and documents for the main claims. Not checked: TypeScript and probe line counts (N3, N4), the search for a call that disables GPU acceleration, the line numbers in `src/stores/valuation.ts` and at `src/stores/charts.ts:70,202`, and any external library claim.
* Text marked **Synthesizer note** corrects or qualifies a reviewer statement.
* IDs: N1-N8 are new in this pass. E1-E20 are the findings of `zoom_out_report.md` in its listed order.

## Severity Counts

| Severity | Count |
| --- | --- |
| Blocker | 1 |
| Major | 18 |
| Nit | 6 |

The counts include confirmed and corrected earlier findings and new findings. E16 is merged into E3. E4 and E20 are rejected and not counted.

## Path Convention

Code paths are relative to `apps/desktop/`, except paths starting with `docs/`, `node_modules/` or `<root>/` (the repository root).

## Prioritized Findings (Blockers -> Major -> Nits)

### E1. No gate before the full rewrite - Severity: Blocker
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 40-61, 126-127, 182-462
* **Relation to earlier report:** Confirmed, still unaddressed.
* **Discrepancy Description**: The draft gives no order of work and no stop point. Written pass conditions appear only for the trials under Other libraries (line 403). CEF is untrialled (line 447). Nothing is measured and no failure is reproduced.
* **Rationale & Recommendation**: Add short stages: measure Electron and set targets, reproduce the data and phone failures, then trial each untested component against written limits and a fallback before porting pages. Use the existing measurement tools (N4), include the comparison in N1, and take the decision in N2 first.

### N1. No alternative to the full rebuild is recorded - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 17-21, 28-55, 98
* **Relation to earlier report:** New.
* **Discrepancy Description**: The draft says a change of language and interface library does not by itself solve all four problems, rules out fixing the current build, and records no alternative. Three listed causes can be changed in the current code: the second build can be skipped (`node_modules/electron-vite/dist/cli.js:95`, `--skipBuild`; `package.json:48`); the two retry layers are two call sites (`electron/services/yahoo/client.ts:40`, `src/api/startupScheduler.ts:118`); the phone disconnect comes from treating a failed check as a changed identity (`electron/services/mobileTailscale.ts:87-104`, `mobileHost.ts:30`). Whether these cause what the author sees is not established.
* **Rationale & Recommendation**: Add an Alternatives section covering at least: fix these causes in Electron; keep the React screens over a Rust core; full rebuild. If native GPU drawing is a goal in its own right and decides the matter, state that. Use targeted Electron experiments, on a scratch branch if the non-goal stays, to learn what the rebuild must fix.

### N3. Parity scope is open-ended and its reference moves - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 23-24, 59, 69-70, 98, 122-127
* **Relation to earlier report:** New. E1 covers order of work and gates, not scope.
* **Discrepancy Description**: "All features" has no frozen reference revision, no feature list yet and no drop list. Line 24 and the non-goal at line 98 leave Electron unchanged, but Q11 asks whether new features continue there. Q14 allows "the feature" to change, which Goal 3 does not allow. The page registry holds 67 pages (`electron/shared/contract.ts:1363-1431`). The reviewer counted about 50,000 TypeScript lines in `src/` and 63,000 in `electron/` (not checked). The draft gives no size.
* **Rationale & Recommendation**: Pin the reference commit, decide on a feature freeze, and allow an approved list of dropped or deferred features. The reviewer rates this the largest available simplification for a single user.

### N2. The rebuild turns one interface codebase into two - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 18-19, 99, 201, 208, 350-374
* **Relation to earlier report:** New. E11 and E20 cover only calculation and chart drift.
* **Discrepancy Description**: Under the component table, pages exist in GPUI for the desktop and in React for the phone. The draft names chart drift but not the lasting cost of building, testing and keeping consistent two versions of every page. Today the phone runs the same renderer (`src/mobile/main.ts:21` imports `../main`; `electron/services/mobileHost.ts:42` serves the built renderer; `docs/mobile-access.md:3,53`). `CLAUDE.md` (Architecture) says not to fork the API surface per transport.
* **Rationale & Recommendation**: State this as a primary trade-off and decide it before trials: accept two codebases with a rule for how a feature lands in both; limit the phone to a named subset (changes Goal 3); or keep one React interface (changes Goal 1). Shared chart test cases belong with this decision (see E20 under rejected findings).
* **Synthesizer note:** The phone guide says "most research views" use the same charts, filters and tables (`docs/mobile-access.md:53`), not all views.

### E7. In-app Lean is fixed before the rules exist - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 20-21, 81-84, 318-332
* **Relation to earlier report:** Confirmed and extended.
* **Discrepancy Description**: None of the four reported problems (lines 32-35) calls for Lean. It adds a toolchain to every user build (lines 439-441). No Lean or Rust files exist under `apps/`.
* **Rationale & Recommendation**: Move Goal 8 after parity, or limit it to a few named rules with a trial. A broad comparison of translators is not needed in order to defer it.

### E8. Number representation is premature - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 376-394
* **Relation to earlier report:** Confirmed and corrected.
* **Discrepancy Description**: The current store rewrites the whole document with `JSON.stringify` (`electron/services/portfolioStore.ts:408-417`), and sync text is built the same way (`electron/services/cloudSyncData.ts:25-31`). Preserving original number text (line 386) therefore goes beyond parity and can conflict with matching sync text (lines 387-388) for a spelling such as `1.50`. The choice is tied to E7 and cannot be decided apart from it.
* **Rationale & Recommendation**: Name the baseline: the same binary floating-point as today, matching Electron totals. Add exact decimals only for a named rule. Drop original-text preservation unless a case needs it.
* **Synthesizer note:** The conflict arises only if sync text reuses preserved file text. A separate sync serializer avoids it, at the cost of a second serialization path to keep correct.

### E9. In-window Chromium has no fallback - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 63-65, 443-462
* **Relation to earlier report:** Corrected. The earlier "no reason" point is rejected: pages are inside the window today (`electron/services/browser.ts:177-182`; `youtubePlayer.ts:86-98,150`), and CUJ 5 and lines 450-452 require parity. The separate always-on-top window cited earlier is picture-in-picture only (`youtubePlayer.ts:105-108`).
* **Discrepancy Description**: There is still no fallback and no working Linux example, and rendering into off-screen images is chosen before any trial.
* **Rationale & Recommendation**: Name the fallback and trial Linux first. Compare with a native child view, which is the current model (CEF and GPUI support for it is unverified). Treat a custom CEF package (Q18) as a major maintenance cost.

### E10. Web engine memory and startup - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 126-127, 263-267, 445-460
* **Relation to earlier report:** Confirmed. The open question of whether startup loading starts the engine is resolved by code.
* **Discrepancy Description**: Startup preload calls browser status (`src/api/prefetch.ts:166-167`; `src/api/browserQueries.ts:5`), which creates a web view and loads a blank page (`electron/services/browser.ts:292-303`). Ported as is, Chromium starts on every launch, which works against Goal 2.
* **Rationale & Recommendation**: Define Browser startup readiness without starting the engine, and include that in the startup rule change. Defer idle shutdown until memory is measured.

### E11. The phone calculates no values - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 157-162, 342-343, 352-372
* **Relation to earlier report:** Corrected. The draft implies reasons: shared chart calculations (lines 342-343) and Goal 8.
* **Discrepancy Description**: The rule is still broad. Chart replay recalculates support, resistance and Fibonacci in the screen at intervals of 50-180 ms (`src/components/chartsworkstation/MainWorkspace.tsx:24,55-66`), which would each need a round trip.
* **Rationale & Recommendation**: Require computer-side results where desktop and phone must agree or a checked rule applies. Otherwise send complete series or name local exceptions. Do not adopt WebAssembly by default, since it adds a build target.

### N7. The connected mobile window and launch on startup are not placed - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 63-65, 199-219, 423-441
* **Relation to earlier report:** New.
* **Discrepancy Description**: The connected mobile window is a desktop browser window that shows the React pages with device and touch emulation (`electron/services/mobileWindow.ts:12-26,62-70`; `docs/mobile-access.md:5-17`). It backs `btd mobile` and `-MobilePreview`. Launch on startup opens the last build with no launcher or rebuild (`electron/services/launchOnStartup.ts:11-18`). The draft does not say how either works in the Rust app.
* **Rationale & Recommendation**: Decide whether the mobile window uses CEF, the system browser or is dropped. This answers part of the open engine question in Goal 1. State what the sign-in entry starts and whether it runs the change check.
* **Synthesizer note:** Both files fall under path patterns in the component table (lines 204 and 207), and line 219 keeps `btd` behaviour. The remaining gap is the engine for the window and the sign-in launch behaviour.

### E2. Phone connection rules are not designed - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 51, 120-121, 374
* **Relation to earlier report:** Confirmed, recommendation trimmed.
* **Discrepancy Description**: Any Tailscale command error returns no identity (`electron/services/mobileTailscale.ts:87-104`), which disconnects the phone (`mobileHost.ts:28-31`). The draft states no replacement rule.
* **Rationale & Recommendation**: State one rule: a definite denial revokes at once; an inconclusive check keeps the last verified identity for a bounded period (Q10). Do not add device removal or a larger state machine; the phone guide offers turning Mobile Access off (`docs/mobile-access.md:61`).

### E5. The helper interface is understated - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 184-197, 234-261
* **Relation to earlier report:** Confirmed, recommendation trimmed.
* **Discrepancy Description**: Pi tool calls wait for a reply from the app (`electron/services/piClient.ts:211-219,269-288`), Pi retries on its own (line 238) and runs web tools itself (lines 290-309). The draft describes only the one-request Yahoo pattern. Yahoo already runs in a restartable worker (`electron/services/yahoo/workerClient.ts:48-64`).
* **Rationale & Recommendation**: Specify two-way calls, events, cancellation, permission ownership and a request deadline. Reuse the worker inside the helper so that a stuck Yahoo session does not end an agent run. Do not add second helper instances or circuit breakers until a failure shows the need.

### E12. No single source for message definitions - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 204, 211, 213-219, 413-421
* **Relation to earlier report:** Confirmed and extended.
* **Discrepancy Description**: MCP schemas are generated from `contract.ts` (`mcp/generate-schemas.ts:17,36`) and also validate phone requests (`electron/services/mobileRoutes.ts:3,58`). The retained Convex code imports `electron/shared` (`convex/sync.ts:4`, `convex/auth.ts:8`, `convex/googleAdapter.ts:8`), including a record schema (`electron/shared/cloudSnapshot.ts:32-72`). `electron/shared` cannot simply be replaced.
* **Rationale & Recommendation**: Name one source for MCP, phone and helper definitions, and say what happens to the TypeScript record schema that Convex needs.

### N6. Strict message rejection may create data failures - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 238 and 413-421 (rejection rule at lines 417-418)
* **Relation to earlier report:** New.
* **Discrepancy Description**: Rust rejects any message that fails its check, with no distinction between the message wrapper and the third-party payload inside it. The current code reads Yahoo fields defensively because fields are added and removed often (`electron/services/yahoo/client.ts:11-14`). Strict generated types over library results would also duplicate types the library owns.
* **Rationale & Recommendation**: Check the wrapper strictly (identity, kind, request, error). Read provider payloads tolerantly, field by field, keeping missing values distinct from zero. This protects Goal 6.

### E13. Working TypeScript is rewritten by default - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 210, 396-411
* **Relation to earlier report:** Confirmed, corrected and extended.
* **Discrepancy Description**: The stdio MCP adapter can be reused (`mcp/server.ts:53`), but the bridge owns no stores (`electron/mcp/bridge.ts:21`), so permissions, journal and routes must move to Rust. PDF reading is used by Focus services (`electron/services/gold.ts`, `hood.ts`, `mu.ts`, `nvda.ts`, `sofi.ts`), and Parquet reading by `electron/services/defeatbeta/`.
* **Rationale & Recommendation**: Keep the adapter. A JavaScript runtime is already required (line 251), so consider reuse in the helper first for PDF and Parquet, because a new PDF reader may change the text that parsers depend on. Trial cloud sync with N6 and E12 in view.

### N5. Import plans a Rust reader where copying and a one-time export may suffice - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 281-316
* **Relation to earlier report:** New.
* **Discrepancy Description**: Reading Electron browser storage from Rust is untested custom work for a one-time move. An export of portfolio data, personal finance, watchlists, settings, cards and articles already exists (`electron/services/automaticBackup.ts:35-41`; `cloudSyncData.ts:34-37`). It omits chart drawings and valuation notes, which are in browser storage (`src/stores/charts.ts`, `valuation.ts`, `profileStorage.ts:5-9`). The current data lock is a SQLite exclusive lock (`electron/services/dataSession.ts:85-103`).
* **Rationale & Recommendation**: Copy the JSON record files, since their formats are kept. Export browser-storage keys with a small one-off script on the Electron runtime without changing the app, and trial this first. Use the existing export only to cross-check counts, because it passes through the stores. Reuse the lock. Keep the sign-in question (Q5) separate.
* **Synthesizer note:** Goal 4 forbids writing to Electron data (lines 71-72). Run the export script against a dated copy, because an Electron runtime may write to a profile it opens. Reuse the locking method, not `acquireDataSession` unchanged: it can run a legacy recovery that writes into the data folder (`dataSession.ts:75-82,104-105`).

### N4. Existing tests, fixtures and measurement tools have no role - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 42, 59-84, 107-108
* **Relation to earlier report:** New.
* **Discrepancy Description**: The draft plans a feature list, pass tests, comparisons with Electron and baselines without naming what exists. There are 176 probe files (`scripts/probe-*.ts`) and fixtures. CPU sampling (`scripts/probe-cpu-idle.ts:1-12`), memory samples (`electron/services/appMetrics.ts:14-27`), per-page startup timings (`src/api/startupScheduler.ts:133-141`) and `scripts/probe-desktop-startup.ts` exist. No application-wide startup, CPU or memory result is claimed (`docs/efficiency-results.md:76`), which agrees with line 42.
* **Rationale & Recommendation**: Measure the Q1 baselines with these tools. Use probe fixtures and TypeScript calculation outputs as expected results for the Rust port, and derive the feature list from the probes and the page registry.

### E15. Launch and failed builds - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 142-148, 423-441
* **Relation to earlier report:** Confirmed, recommendation trimmed.
* **Discrepancy Description**: Behaviour after a failed build is undefined (line 434). The planned rule changes omit the `AGENTS.md` rules on building current MCP source on the launcher path and updating the launchers with every change. The phone guide also states that an open link survives a rebuild (`docs/mobile-access.md:29`).
* **Rationale & Recommendation**: State the failure behaviour, rely on the build tools for incremental work, and add checks only for inputs they miss. Defer versioned build sets.

### E18. Reuse of interface libraries is not considered - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 203, 334-348
* **Relation to earlier report:** Raised from Nit.
* **Discrepancy Description**: 17 files under `src/` import `lightweight-charts`, and 43 `.tsx` files contain inline SVG (some are icons). The chart section lists only price-chart series.
* **Rationale & Recommendation**: Inventory visuals, tables and text input, then assess existing GPUI libraries before planning custom ones. Their coverage is unverified.

### E3 and E16. Existing request scheduling behaviour is not named - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 142-148, 234-279
* **Relation to earlier report:** Corrected and merged. Both were Major.
* **Discrepancy Description**: Much of the earlier recommendation already exists: priority lanes and page order (`electron/services/yahoo/rateGate.ts:11-22,98-105`), merging of identical requests (`electron/services/cache.ts:344-386`), freshness limits (`src/api/prefetch.ts:180-261`) and refresh retries (`src/api/startupScheduler.ts:101-113`). The pause after a 429 (`rateGate.ts:290-297`) is a safeguard, not a shown cause of failure. Failing all pending requests on one timeout is deliberate, to stop stuck fetches holding slots (`electron/services/yahoo/workerClient.ts:85-91`).
* **Rationale & Recommendation**: List these as behaviour to keep. Change timeout isolation only with request cancellation or a reproduced failure. The earlier "resume unfinished work after restart" recommendation is rejected.
* **Synthesizer note:** Line 271 says fresh data is reused, while lines 148 and 265 say every page is fetched. One sentence saying that fresh saved results satisfy startup loading would reconcile them.

### E6. One crash domain - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 221-232
* **Relation to earlier report:** Corrected from Major. The proposed process split is rejected.
* **Discrepancy Description**: The phone and other services already run in the Electron main process (`electron/services/mobileHost.ts:37-46`), so a crash there already stops them. The new exposure is drawing and native-library faults. CEF has its own helper processes (line 448).
* **Rationale & Recommendation**: State what is recovered at the next start. A split would add the inter-program messaging the design removes, with no measured need.

### E14. Multi-file consistency - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 281-316
* **Relation to earlier report:** Corrected from Major.
* **Discrepancy Description**: A journal with rollback and startup recovery, plus a dated copy, exists for sync and backup apply (`electron/services/cloudSyncData.ts:134-169`; `cloudSyncHost.ts:412`), and there is a separate MCP write journal. The market cache is already SQLite (`electron/workers/cacheWorker.ts:18-23`; `docs/performance.md:10-16`), so SQLite for the cache is not a new addition.
* **Rationale & Recommendation**: Say that the existing pattern is ported. No new shared journal or SQLite record store is justified.

### E17. Page memory policy - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 85-86, 265-279
* **Relation to earlier report:** Confirmed, recommendation trimmed.
* **Discrepancy Description**: "Only pages in use are held in memory" reverses the current pinning of startup data (`docs/performance.md:37-41`). Memory budgets already exist (`docs/performance.md:18-35`).
* **Rationale & Recommendation**: Start from those budgets and decide eviction after measurement. Do not add display snapshots or likely-next-page sets now.

### E19. Existing scripts and tools - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 199-219, 439-441
* **Relation to earlier report:** Confirmed and extended.
* **Discrepancy Description**: The component table has no launcher, updater, privacy check or demo data entry. `btd update` runs only on `main` (`<root>/scripts/update.cjs:7,37-38`), so it refuses on a Rust branch. Once Rust fast-forwards `main`, an Electron checkout on `main` would update into it.
* **Rationale & Recommendation**: Mark the launcher, updater, privacy check and demo data as reuse or replace. Say how Node, Rust, Lean and CEF are supplied, and plan the update switch together with Q11.

### N8. Platform scope is unclear - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 24-26, 73-74, 91-93, 124-125, 130-131
* **Relation to earlier report:** New.
* **Discrepancy Description**: macOS is a goal for a machine the author only expects to use, and Q13 asks nothing about a Mac test machine. Goal 11 allows no exception for Linux Wayland, while Q13 asks whether Wayland must work in the first release.
* **Rationale & Recommendation**: Make macOS non-blocking until a machine exists. Reconcile Goal 11 with Q13 and Q17.

## Rejected Earlier Findings

### E4. Yahoo pacing control is given up - Rejected
The current gate also paces library calls, not network requests (`electron/services/yahoo/client.ts:38-45`). The library is created in a worker with no app-supplied transport (`electron/services/yahoo/workerClient.ts:18-22`). The draft gives up no control that exists today. Keep the draft's measurement step (lines 258-259). Routing every physical request through Rust has no measured need.

### E20. Desktop and phone chart drift - Rejected as a separate item
A shared chart description is an extra abstraction with no demonstrated need. Shared test cases are enough, and the structural issue is N2.

## State of Every Earlier Finding

| ID | Earlier finding (earlier severity) | Current state |
| --- | --- | --- |
| E1 | No gate before the rewrite (Blocker) | Confirmed, Blocker |
| E2 | Phone connection design (Major) | Confirmed, Major, trimmed |
| E3 | Data reliability and retries (Major) | Corrected, Nit |
| E4 | Yahoo pacing (Major) | Rejected |
| E5 | Helper interface (Major) | Confirmed, Major, trimmed |
| E6 | One crash domain (Major) | Corrected, Nit; process split rejected |
| E7 | In-app Lean (Major) | Confirmed, Major, extended |
| E8 | Number representation (Major) | Confirmed and corrected, Major |
| E9 | Chromium reason and fallback (Major) | Reason point rejected; fallback gap Major |
| E10 | Web engine memory (Major) | Confirmed with code evidence, Major |
| E11 | Phone calculations (Major) | Corrected, Major |
| E12 | Message definitions (Major) | Confirmed, Major, extended |
| E13 | TypeScript rewrite (Major) | Confirmed and corrected, Major, extended |
| E14 | Multi-file consistency (Major) | Corrected, Nit |
| E15 | Launch and failed builds (Major) | Confirmed, Major, trimmed |
| E16 | Startup scheduling (Major) | Largely exists; merged into E3, Nit |
| E17 | Page memory (Nit) | Confirmed, Nit, trimmed |
| E18 | Interface libraries (Nit) | Raised to Major |
| E19 | Existing scripts (Nit) | Confirmed, Nit, extended |
| E20 | Chart drift (Nit) | Rejected; see N2 |
