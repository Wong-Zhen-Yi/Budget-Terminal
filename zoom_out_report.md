# Goldfish Review Report

**Target:** `design_draft.md` (full file, lines 1-466)

## Reviewer Status

| Reviewer | Status |
| --- | --- |
| `egm-zoom-out` | completed (not fully isolated, see notes) |
| `egm-inventive-catalyst` | completed |

Notes:

* `egm-zoom-out` verdict: does not pass.
* `egm-zoom-out` reported that it also read `concepts_brief.md`, which was not in its supplied context. The file prompted some of its code checks and overlaps with its findings on the missing gate before the rewrite and on in-app Lean. Treat its review as not fully isolated. It reported that it did not read `goldfish_review_report.md`.
* `egm-inventive-catalyst` did not check the draft's claims against source code. Its persona treats its findings as advisory, rated Major or Nit.
* The synthesizer opened the cited code in `rateGate.ts`, `workerClient.ts`, `piClient.ts`, `youtubePlayer.ts`, `PriceChart.tsx`, `MainWorkspace.tsx`, `cloudSyncData.ts` and `AGENTS.md`, and confirmed the cited points by search in `generate-schemas.ts`, `mobileRoutes.ts`, `mcp/server.ts`, `bridge.ts` and `cacheWorker.ts`. The search of `mcp/server.ts` confirmed the stdio transport only, not its calls to the bridge. Other reviewer statements were not independently checked.
* Corrected reference: Q14 is at lines 126-127 (one reviewer cited 133-134).
* The `egm-zoom-out` summary stated 12 Major and 2 Nit findings. Its listed findings are 11 Major and 3 Nit.

## Severity Counts

Counts are after merging overlapping findings.

| Severity | Count |
| --- | --- |
| Blocker | 1 |
| Major | 15 |
| Nit | 4 |

Code paths below are relative to `apps/desktop/` unless stated otherwise.

## Prioritized Findings (Blockers -> Major -> Nits)

### No gate before the full rewrite - Severity: Blocker
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 40-61 and 182-462; Q14 (lines 126-127)
* **Discrepancy Description**: Nothing is measured and no failure is reproduced. GPUI charts, CEF, in-app Lean and reading Electron storage are untested. The draft gives no order of work and no go or stop point. Written pass conditions are required only for the trials under Other libraries. Q14 asks what happens when a trial misses its limits, but most risks have no trial.
* **Rationale & Recommendation**: Porting could be largely done before it is known whether Goals 2, 6 and 7 can be met or whether a core component works. Add short stages: set targets from measurements of Electron (Q1), describe and reproduce failures (Q2, Q3), then trial each untested component against written limits and a fallback. Do this before porting pages.

### Phone reliability has no connection design - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`, `egm-inventive-catalyst`
* **Affected Scope:** Line 51; Goal 7 (lines 78-80); Q3 and Q10 (lines 111-112, 120-121); line 374
* **Discrepancy Description**: The draft says new connection rules are needed but states none. Pairing, reconnection and grace period are deferred. The only choice offered is how long to keep access after a failed check, during which a removed device may stay connected. "The check could not run" and "the device is not allowed" are not separated.
* **Rationale & Recommendation**: This is one of the four reported problems, and a Rust server does not change it. Define the connection states and what disconnects, reconnects and resends. Revoke at once on a definite denial or a removal made in the app. Apply a bounded grace period only to inconclusive checks, retry within it, and block changes and other sensitive actions until verification succeeds. Leave only timing values and unreproduced cases open.
* **Secondary liabilities:** A larger state machine, risk of misclassifying check results, and failure tests for each state. A removal the app cannot learn about during an outage can still keep read access until the limit ends.

### Data reliability design stops at retry placement - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Line 50; Goal 6 (lines 75-77); lines 234-261
* **Discrepancy Description**: The draft moves pacing and retries to Rust and reports requests as failed when the helper stops. It does not cover three current behaviours: priority for the visible page (`electron/services/yahoo/rateGate.ts:14-16,60`), the pause of all requests after a 429 (`rateGate.ts:37-38`), and one request timeout failing every pending request (`electron/services/yahoo/workerClient.ts:48-57,88-91`).
* **Rationale & Recommendation**: The last two are plausible shared failure causes that a direct port would keep. The priority lane is useful behaviour that could be lost. For each, state keep or change. Include per-request timeout isolation.

### Yahoo pacing control is given up to keep the library - Severity: Major
* **Reviewer Lens:** `egm-inventive-catalyst`
* **Affected Scope:** Lines 236-261
* **Discrepancy Description**: Rust handles pacing, but the draft accepts that the library may make network requests Rust cannot count or pace. The only action is measurement.
* **Rationale & Recommendation**: Keeping the library and controlling every request are not necessarily in conflict. Uncounted requests weaken Goal 6 and the repository rule that Yahoo requests stay behind the shared rate gate. Give the library a transport supplied by the app, so that Rust sends or authorizes each physical request, including session set-up. Add a trial that checks the library allows this, with a stated fallback.
* **Secondary liabilities:** Extra message hops, session cookie handling across the boundary, harder debugging, and breakage when library updates change transport behaviour.

### Helper interface and failure handling are understated - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`, `egm-inventive-catalyst`
* **Affected Scope:** Lines 184-197, 234-261 and 398-411
* **Discrepancy Description**: The helper is described as taking one request and returning one result. Pi tool calls go back to the app's services and wait for a reply (`electron/services/piClient.ts:269-288`). Pi also has its own retries (`piClient.ts:238`) and runs web tools in its own process (`piClient.ts:290-300`). Pi and Yahoo share one process, so a Yahoo-triggered restart can end an agent run, and an agent fault or long task can stall market data. Only a stopped helper is handled. A hung, overloaded or repeatedly crashing helper has no defined response. Moving failed library trials into the helper widens the shared failure area.
* **Rationale & Recommendation**: The interface needs calls in both directions, streamed events, cancellation and permission checks. Specify it, state which side enforces permissions and which network traffic Rust does not pace, and separate the agent and data failure domains with separate instances or isolated workers, starting the agent one on demand. Add request deadlines, a health check, restart backoff and a circuit breaker that leaves saved results visible. The request and reply shape in `workerClient.ts` can be reused for Yahoo.
* **Secondary liabilities:** More memory when two runtimes are active, agent cold start, and health limits that can end healthy long requests.

### One crash domain for all core functions - Severity: Major
* **Reviewer Lens:** `egm-inventive-catalyst`
* **Affected Scope:** Lines 221-232
* **Discrepancy Description**: "A crash of the Rust program stops every function" is accepted as the cost of in-process data access. Screens, Lean code, the CEF host, phone server, trackers, Telegram and the MCP link share one process, with no recovery described.
* **Rationale & Recommendation**: Several of these parts are untrialled. A fault in drawing or native library code would also stop phone access and alerts, and isolation may be worse than in Electron, which separates screen processes from the service process. Put the core and phone server in a process separate from the screens and web engine host. If one process is kept, add a supervisor that restarts it, contain failures per background task, and define what resumes after a restart. This need not change what happens when the window is closed.
* **Secondary liabilities:** A split adds latency, serialization, version matching and artifacts, and complicates passing web page images. A supervisor can cause restart loops and needs a restart limit.

### In-app Lean is fixed before the rules exist - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 20-21, 189 and 318-332; Goal 8 (lines 81-84); Q8 (lines 115-117)
* **Discrepancy Description**: The design commits to compiled Lean inside the shipped app while rules, scope and numbers are open. No alternative or fallback is given.
* **Rationale & Recommendation**: This adds a runtime, a foreign-function boundary and an untested three-platform build. Goal 8 already allows rules to be tested or checked at run time. Choose a few rules first. Compare in-app Lean with Rust types and tests, a Lean model checked against Rust on generated inputs (a test-level link only), and a Rust-to-Lean translator. Adopt in-app Lean only if the required guarantee needs it and a trial passes.

### Number representation is premature and makes totals disagree - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`, `egm-inventive-catalyst`
* **Affected Scope:** Lines 376-394
* **Discrepancy Description**: The draft fixes scaled integers, floating-point statistics, original number text kept on save, rounded working copies, and storage of the rounded form only after an edit, while places, ranges and rounding are unknown. It accepts that totals can differ from what the saved values add up to and from Electron's totals.
* **Rationale & Recommendation**: Every record type, merge and save path must carry two forms of a value. This is hard to reverse, addresses none of the four reported problems, and can work against Goal 3. Preserving text and calculating from it exactly are compatible for decimal addition and multiplication within a stated range; differences from Electron's floating-point results are a separate matter. Decide after Q8, starting from the simplest representation that reads and writes current records and sync text correctly. The reviewers differ on the form: one adds fixed-point only where a named rule needs it; the other parses saved text into an exact scaled value that keeps its own number of places, calculates with enough width, and rounds only at defined output points. Either way, define division rounding and out-of-range input in Q8.
* **Secondary liabilities:** Wider or variable-size numbers cost speed, make Lean proofs and Rust conversion harder, and still need digit limits.

### In-window Chromium has no recorded reason or fallback - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Goal 1 (lines 63-65); lines 443-462
* **Discrepancy Description**: Goal 1 requires web pages to be drawn inside the app window, and the Web content section fixes rendering into images drawn by GPUI. The candidate is untrialled, no working Linux example was found, and video formats are open (Q18). No reason for in-window drawing is given.
* **Rationale & Recommendation**: This is custom integration for input, text entry, video and picture-in-picture, and it brings back a browser engine that the rebuild otherwise removes (Goal 2). The current YouTube pop-out is already a separate always-on-top window (`electron/services/youtubePlayer.ts:105-108`). State why in-window drawing is required. Compare a separate Chromium-owned window, at least for YouTube and picture-in-picture. Trial Linux first and name the fallback. State the goal as the behaviour to preserve and put the rendering method in the plan.

### Web engine memory has no lifetime policy - Severity: Major
* **Reviewer Lens:** `egm-inventive-catalyst`
* **Affected Scope:** Q14 (lines 126-127); line 265; lines 445-460
* **Discrepancy Description**: Memory use with web content open is listed as a possible failure of Goal 2, with no engine lifetime policy or fallback. It is unclear whether startup page loading starts the engine.
* **Rationale & Recommendation**: The engine's cost need not be present when web content is unused. Start it on first need and shut it down after idle time unless media, picture-in-picture or agent access is active. Define startup readiness for the Browser and YouTube pages, set separate memory limits with web content open and closed, and write the fallback before the trial.
* **Secondary liabilities:** First-open delay, loss of live page state after shutdown, more lifecycle states, and a possible conflict with the startup readiness rule that needs agreed wording.

### Phone calculates no values, adding work and round trips - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`, `egm-inventive-catalyst`
* **Affected Scope:** CUJ 3 (lines 157-162); lines 350-374
* **Discrepancy Description**: All TypeScript calculations in screens move behind requests, and each new indicator or projection value waits for the computer. No goal or reported problem is given as the reason. Some indicator toggles are local visibility changes today (`src/charts/PriceChart.tsx:228-231`). Other values are calculated in the screen (`src/components/chartsworkstation/MainWorkspace.tsx:58-66`) and would need new messages.
* **Rationale & Recommendation**: A round trip makes the phone depend more on the connection reported as unreliable. Consistent values need one source of code, not necessarily one place of execution. Trial compiling the pure calculation code, including any needed Lean functions, to WebAssembly for the phone. Alternatively, require computer-side results only where desktop and phone must agree or a checked rule applies. Where the computer calculates, send needed series together, toggle them locally, keep the old result visible while updating, and cancel superseded requests. If a computer-only rule is kept, state the reason and the cost.
* **Secondary liabilities:** WebAssembly adds a build target, download size, phone processor use and version skew. Sending values in advance costs bandwidth and computer work.

### No single source for message definitions - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 213-219 and 413-421
* **Discrepancy Description**: Rust definitions cover the phone and helper only. MCP schemas are generated from TypeScript types (`mcp/generate-schemas.ts`), and phone requests are validated against the generated `mcp/schemas.json` (`electron/services/mobileRoutes.ts:3,58`).
* **Rationale & Recommendation**: This splits the current one-contract, three-transport pattern (`CLAUDE.md`, Architecture). MCP definitions could drift or lose their source when the TypeScript contract is removed. Name one source for phone, helper and MCP. Use the committed `mcp/schemas.json` and `mcp/output-schemas.json` as the compatibility reference.

### Working TypeScript parts are rewritten by default - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Line 210; lines 396-411
* **Discrepancy Description**: MCP and cloud sync are tried in Rust first. The MCP adapter is already a separate stdio process (`mcp/server.ts`) that calls the app over a local HTTP bridge (`electron/mcp/bridge.ts`).
* **Rationale & Recommendation**: Keeping the adapter and implementing the bridge side in Rust preserves the tool surface with less new code. A Rust sync port must also reproduce JavaScript text building (`electron/services/cloudSyncData.ts:29-30`). Evaluate reuse first for these two and rewrite only where a stated goal or measurement requires it. Assign an owner for app-side permissions, journal and dispatch.

### Multi-file consistency is left to per-operation recovery - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`, `egm-inventive-catalyst`
* **Affected Scope:** Lines 281-316
* **Discrepancy Description**: Keeping JSON files leaves related records able to fall out of step after a crash. The draft requires forced writes, dated copies and recovery rules for each affected operation, but defines no shared way to detect or repair a partial write. It also adds SQLite for the market cache.
* **Rationale & Recommendation**: JSON storage does not rule out all-or-nothing updates, and separate recovery rules are easy to miss. Compare one shared commit journal (record the change, force it to disk, apply file replacements, mark complete, replay or roll back at startup) with storing user records as JSON text in a separate SQLite database with JSON export. The repository already uses SQLite (`electron/workers/cacheWorker.ts:3`).
* **Secondary liabilities:** A journal adds disk writes and recovery code that needs fault testing. SQLite makes records harder to inspect and affects Q16 and cloud sync text matching.

### Launch waits for a build and failed builds are undefined - Severity: Major
* **Reviewer Lens:** `egm-zoom-out`, `egm-inventive-catalyst`
* **Affected Scope:** CUJ 1 (lines 142-148); lines 423-441
* **Discrepancy Description**: A launch after a change waits for the full build. Tests cover a failed build, but no resulting behaviour is defined. The launcher gets its own source and dependency change detection, and a missed change opens old code. The planned rule changes name `CLAUDE.md` only, not the `AGENTS.md` rule (line 80) that the launcher always builds current MCP source.
* **Rationale & Recommendation**: Cargo and Lake already do incremental up-to-date checks. Let build tools decide for Rust and Lean, measure unchanged-launch time, and add a custom check only for uncovered inputs or a missed time target. Consider building after source updates, keeping the last verified app and helper as one versioned set, and switching only after verification. State whether launch opens the previous set while a build runs or fails, and show that state in Settings. Reconcile this with CUJ 1 and include the `AGENTS.md` rule in the planned changes.
* **Secondary liabilities:** Disk space for two build sets, background processor use, possible use of one-version-old code, and a newer data format that an older set cannot read.

### Startup request scheduling is not designed - Severity: Major
* **Reviewer Lens:** `egm-inventive-catalyst`, `egm-zoom-out`
* **Affected Scope:** CUJ 1 (lines 142-148); lines 263-279
* **Discrepancy Description**: Request volume is expected to stay about the same, so provider limits are treated as bounding readiness time. CUJ 1 says every page is fetched, while Startup loading says saved data is reused until its freshness limit. It is unclear whether startup skips fresh results, and no page order is given.
* **Rationale & Recommendation**: The rate limit is fixed; request order and volume are design choices. State that startup fetches only stale or missing data, if intended. Have the Rust scheduler merge identical requests, serve the visible page and user actions first, and resume unfinished work after restart. All pages must still start loading at launch, as `AGENTS.md` requires.
* **Secondary liabilities:** Low-priority pages can be starved without age-based promotion, merged requests share failures, and the scheduler needs more tests.

### Page memory policy is set before measurement - Severity: Nit
* **Reviewer Lens:** `egm-inventive-catalyst`, `egm-zoom-out`
* **Affected Scope:** Goal 9 (lines 85-86); lines 265-279
* **Discrepancy Description**: "Only pages in use are held in memory" is fixed before memory is measured and is stronger than Goal 9. A slow first disk read is listed as a risk with only a time limit to follow.
* **Rationale & Recommendation**: Set the eviction policy after measurement. The choice is not limited to holding every page or reading raw results on demand: save compact, display-ready page snapshots, read them off the drawing thread, and keep a small memory-limited set of likely next pages.
* **Secondary liabilities:** Extra disk space, snapshot invalidation and format versions, and some idle memory.

### UI library reuse is not considered - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 334-348
* **Discrepancy Description**: The app will write its own charts, and no existing GPUI library is assessed for charts, tables or text input. The reviewer found no Rust code in the repository to reuse.
* **Rationale & Recommendation**: Survey GPUI component libraries before building these, for example `gpui-component` (its coverage is not verified).

### Existing scripts have no place in the plan - Severity: Nit
* **Reviewer Lens:** `egm-zoom-out`
* **Affected Scope:** Lines 18-19 and 199-219
* **Discrepancy Description**: `btd` behaviour must be preserved, but the components table has no launcher, updater, privacy check or demo data component.
* **Rationale & Recommendation**: Add them, marked reuse or replace. Start from the repository root `scripts/` folder, including the Node bootstrap scripts and `check-private-agent-data.cjs`, and state how the JavaScript runtime is supplied.

### Desktop and phone chart drift is left open - Severity: Nit
* **Reviewer Lens:** `egm-inventive-catalyst`
* **Affected Scope:** Lines 336-348
* **Discrepancy Description**: Shared indicator values are specified, but drift in appearance and behaviour is only listed as a risk.
* **Rationale & Recommendation**: Two renderers can share one definition of series, scales, colour roles and drawing coordinates. Define a chart description in Rust that both consume, with shared test cases.
* **Secondary liabilities:** Larger messages, a schema to version, and limits on renderer-specific features.
