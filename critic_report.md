# Goldfish Review Report

**Target:** `design_draft.md` (lines 1-466, FeatureRange; the document has no implementation plan)

**Mode:** REVIEW, single pass. Context given to each reviewer: `AGENTS.md`, `CLAUDE.md`.

## Reviewer Status

| Reviewer | Status | Standard | Raw findings (Blocker / Major / Nit) | Forbidden root Markdown read (self-reported) |
| --- | --- | --- | --- | --- |
| `egm-design` | completed | feature-spec-standard | 4 / 14 / 3 | No |
| `egm-structural` | completed | feature-spec-standard | 2 / 7 / 6 | No |
| `egm-style` | completed | none | 0 / 12 / 10 | No |

**Consolidated:** 5 Blockers, 23 Majors, 12 Nits. Both reviewers that applied the standard judged that the draft does not meet it.

**Reading this report:** Line numbers without a file path refer to `design_draft.md`. Other paths are relative to the repository root. Overlapping findings are merged and take the highest severity any lens gave. Line references were corrected where a reviewer's numbers did not match the cited text.

**Verification:** The synthesizer spot-checked the main code and documentation citations against the repository. Not checked: the source file and line counts in M9 and M14, and the two statements marked "general knowledge" (M6, M11).

---

## Prioritized Findings: Blockers

### B1. No alternatives evaluation - Severity: Blocker
* **Reviewer Lens:** `egm-design`, `egm-structural`
* **Affected Scope:** Whole document; expected near lines 182-462. Related: 37-55, 98, 210, 398-401, 445-446.
* **Discrepancy Description:** There is no Alternatives Considered section, which the standard makes mandatory. The draft proposes one path and rejects nothing. Lines 37-38 and 48-51 say a language change does not solve all four problems and point to causes in the current design, but fixing those causes in Electron is not weighed (the second build at launch, the duplicate retries, the Tailscale disconnect). Line 98 excludes changing Electron without a reason. Line 206 lists CEF as the component choice while lines 445-446 call it an untrialled candidate.
* **Rationale & Recommendation:** Add `## Alternatives Considered` with concrete trade-offs. Cover at least: fixing Electron in place; a Rust core with the existing web UI (Electron or Tauri); other Rust UI toolkits; SQLite instead of JSON for user records; system webview, native child window or external browser instead of off-screen CEF; porting the Yahoo and agent code instead of keeping a helper; a decimal library instead of custom scaled integers; property tests or Rust verification tools (for example Kani or Verus) instead of Lean; charting options. Do not attribute a rejection to a maintainer without a linked source.

### B2. Motivation is unproven and success cannot be tested - Severity: Blocker
* **Reviewer Lens:** `egm-design`, `egm-style`
* **Affected Scope:** Lines 28-86, 105-117 (conflict at 66-68 and 107-109).
* **Discrepancy Description:** Lines 38 and 42-44 say the rebuild may not solve the problems, nothing is measured and no failure is reproduced. Goals 2, 6, 7 and 8 depend on figures, failures or rules that are open. "Native GPU" is a solution, not a user problem, and line 53 says Electron probably already uses the GPU. Goal 2 requires faster startup and less processor time, while the Q1 proposal accepts equal startup and limits only idle processor time. These are different pass conditions.
* **Rationale & Recommendation:** Before approval, measure Electron launch time by stage, memory and processor use; reproduce the data and phone failures; set numeric targets; and state which result cancels or narrows the rebuild. Use one metric set, or state that the Q1 proposal replaces Goal 2's wording until figures are approved.

### B3. Core technologies have no feasibility gate or fallback - Severity: Blocker
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 63-65, 126-127, 312-314, 328-331, 344-347, 398-411, 443-460.
* **Discrepancy Description:** The whole desktop depends on GPUI, but its only stated risk is chart work and speed. Nothing covers three-platform support, text and input method entry, accessibility, multiple windows, off-screen capture or version stability. CEF is untrialled and no working Linux example was found, yet Goals 1, 5 and 11 require it. Lean embedding and browser storage reading are untested. Q14 (what happens if a trial fails) is open. Only the "other libraries" have a stated fallback and pass conditions.
* **Rationale & Recommendation:** Add ordered go/no-go trials for GPUI, CEF on Linux, Lean linking and browser storage reading. Give each pass limits (including frame time and copy cost for off-screen web video) and a named fallback.

### B4. Security implications are not designed - Severity: Blocker
* **Reviewer Lens:** `egm-design` (Blocker), `egm-structural` (Major)
* **Affected Scope:** Lines 113-114, 120-121, 213-219, 234-261, 281-316, 350-374, 443-462.
* **Discrepancy Description:** The standard requires security implications. No risk list contains a security design.
    * Phone server: the Tailscale identity and device-owner checks, Origin and custom header checks, content security policy, and size and job limits (`apps/desktop/electron/services/mobileHttp.ts:149-173,245-260`) are not carried over in the text. Only Q10 touches access.
    * Browser: current denial of permissions and downloads and filtering of private addresses (`apps/desktop/electron/services/browser.ts:83-105`, `docs/browser.md:40-43`) are only partly covered by "sandboxed pages". Nothing states how fast CEF security patches are adopted for a browser holding logins, or how the Linux sandbox setup is handled (`scripts/launch.cjs:190-191`).
    * Credentials: keys rely on Electron `safeStorage`, and saving refuses a plaintext keyring (`apps/desktop/electron/services/agentsHost.ts:50,75`). No replacement is named. Storage of model sign-ins and browser logins is not stated.
    * Other gaps: who may connect to the helper channel; MCP bridge tokens and approval prompts; the guard that keeps browser profiles out of Git checkouts; the retained data copy, which can hold credentials; the public-address limit on article and thumbnail fetches (`CLAUDE.md`).
* **Rationale & Recommendation:** Add a security section or threat model that lists each current control, where the new app enforces it and how it is tested.

### B5. Risks have no mitigations - Severity: Blocker
* **Reviewer Lens:** `egm-structural` (Blocker), `egm-design` (Major)
* **Affected Scope:** Lines 231, 256-261, 275-279, 312-316, 328-332, 344-348, 369-374, 390-394, 407-411, 436-441, 454-462. No risk block under lines 199-232 or 413-421.
* **Discrepancy Description:** Almost every risk is stated without a response. Examples: a crash stops every function; uncounted Yahoo requests; recovery rules that are "needed" but not given; undefined out-of-range values; no working Linux web engine example and no fallback. The change-check tests at line 433 are one of the few partial mitigations. Risk lists are plain paragraphs, so they cannot be linked or scanned.
* **Rationale & Recommendation:** The standard requires risks, limits and mitigations. Add `## Risks & Mitigations` or a heading per subsection. Pair each risk with a mitigation, an explicit acceptance, or an Open Question number and its closing condition. Include Process structure and Messages between programs.

---

## Prioritized Findings: Major

### M1. Helper process design covers only Yahoo - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 182-197, 209, 236-254.
* **Discrepancy Description:** Pi runs in Electron's main process, and its tool calls pass through app validation, permissions and approval dialogs (`docs/agents.md:7,24`). Moving it to a helper needs calls from the helper back into Rust, and no such flow exists in the draft. Ownership of Telegram, web search and fetch, model credentials, streaming, cancellation and approval enforcement is not assigned explicitly; trackers fall at most under "background jobs". Only a stopped helper is handled, not a hung one (the current worker client has a deadline, `apps/desktop/electron/services/yahoo/workerClient.ts:87`), restart backoff or interrupted agent writes. "A JavaScript runtime must be available" does not say bundled or installed, or which version.
* **Rationale & Recommendation:** Specify both call directions, keep permission enforcement in Rust, assign each function an owner, and define supervision and runtime delivery.

### M2. Strict message checks may create data failures - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 237-239, 254, 415-421.
* **Discrepancy Description:** Yahoo changes response fields often; the current client turns off validation logging and reads fields defensively (`apps/desktop/electron/services/yahoo/client.ts:11-14`). Rejecting any message that fails a generated check could discard whole results, against Goal 6. Version mismatch is handled only for the helper, not for an open or home-screen phone page.
* **Rationale & Recommendation:** Validate the message envelope strictly and Yahoo payloads tolerantly, field by field. Define phone page version skew.

### M3. Running both apps and updating are not designed - Severity: Major
* **Reviewer Lens:** `egm-design`, `egm-structural`
* **Affected Scope:** Lines 87, 122-123, 128-129, 217-219, 297, 423-434.
* **Discrepancy Description:** Both apps would contend for mobile ports and Tailscale Serve mappings (`docs/mobile-access.md:26,44`), the fixed backup file in Downloads (`apps/desktop/electron/services/automaticBackup.ts:8,16-18`, which also conflicts with "writes only to its own data folder"), the login-start entry name (`apps/desktop/electron/services/launchOnStartup.ts:9`), the `btd` command, the Telegram poller for one token (`docs/agents.md:62`), Pi's shared `auth.json` (`docs/agents.md:12`) and the cloud account, through which Rust edits could reach Electron's data. MCP registrations point at the Node server script and a data folder (`docs/local-mcp.md:12-14`), so a Rust adapter changes them even if tool names stay. The heading "Launching and updating" has no update design. `btd update` accepts only `main` (`scripts/update.cjs:7,37-39`), so it fails on the Rust branch; after Rust reaches `main`, an Electron checkout on `main` would update into Rust.
* **Rationale & Recommendation:** Define side-by-side rules or forbid concurrent use, and design MCP re-registration and the branch and update cutover. If updating is out of scope, say so and retitle.

### M4. Import does not meet Goal 4 - Severity: Major
* **Reviewer Lens:** `egm-design`, `egm-structural`
* **Affected Scope:** Lines 71-72, 113-114, 150-155, 297-316.
* **Discrepancy Description:** Goal 4 requires matching counts and contents, but CUJ 2 and the architecture describe only counts and unreadable items. Electron's lock is a held SQLite exclusive transaction in its data folder (`apps/desktop/electron/services/dataSession.ts:85-99`), so the importer must acquire and hold it, and the draft does not say how that fits "read only". Re-import after Rust edits is undefined and could overwrite them. The never-overwritten copy can hold encrypted keys and login cookies, with no location, permissions, size or retention. Moving logins into CEF is not covered although CUJ 5 expects a saved login to work.
* **Rationale & Recommendation:** Add record-level comparison and mismatch handling, lock ownership, re-import rules, protection of the copy and a sign-in decision.

### M5. Number preservation and cloud text compatibility are underspecified - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 307-310, 382-388, 403-405.
* **Discrepancy Description:** Current sync text sorts keys with `localeCompare(..., 'en')` and writes numbers with `JSON.stringify` (`apps/desktop/electron/services/cloudSyncData.ts:26-31`). Rust byte ordering and number formatting will not necessarily match. Keeping original number text in files is a different rule from reproducing normalised sync text. If sync moves to the helper, JavaScript `JSON.parse` loses the original number text, so line 404 has no mechanism. Builds normalise settings to what they ship (same file, lines 69-70), and preservation of unknown fields is not stated.
* **Rationale & Recommendation:** Specify separate file and sync serialisers, key ordering and unknown-field handling. Test with differential fixtures generated by Electron.

### M6. Lean guarantee is overstated and integration is open - Severity: Major
* **Reviewer Lens:** `egm-design`, `egm-style`
* **Affected Scope:** Lines 21-22, 81-84, 320-331.
* **Discrepancy Description:** "Proofs cover the Lean functions that run" reads as all of them and can be false with `implemented_by`, `extern`, `unsafe` or `native_decide`. The compiler and runtime arithmetic are trusted, not proved. Goal 8 allows a rule to be only tested or checked at run time yet says rules are "checked with Lean". "Required proof" has no list and "added assumption" does not say what the build rejects. "Must not be broken" implies a guarantee the section does not give. Runtime initialisation, memory ownership across the foreign interface, panics and conversion overflow are not covered. General knowledge, not checked: Lean's Windows toolchain is MinGW-based while Rust defaults to MSVC.
* **Rationale & Recommendation:** Record each rule with its method (proof, test, run-time check). State that each required proof concerns the Lean function that runs, list the trusted base, ban or audit the constructs above and `sorry` or project-added axioms, add an automated axiom check, and trial Windows linking first.

### M7. Startup fetch, cache reuse and readiness are undefined and read as conflicting - Severity: Major
* **Reviewer Lens:** `egm-design`, `egm-structural`, `egm-style`
* **Affected Scope:** Lines 85-86, 142-148, 265-279.
* **Discrepancy Description:** "Every page is fetched" (lines 147-148, 265) conflicts with reuse until a freshness limit (line 271); it is unclear whether launch fetches fresh data. First launch, failed pages and evicted results are undefined, yet a disk read "counts as ready". The current disk cache is bounded and pruned (`docs/performance.md:27`, `apps/desktop/electron/shared/cachePolicy.ts:21`), and startup data stays pinned in memory today (`docs/performance.md:37-39`). The AGENTS.md startup rule forbids a first-visit load, and the draft gives no exact replacement rule text or **Proposal** mark. Hyperliquid and Finnhub streams (`apps/desktop/electron/services/hyperliquidEquities.ts:12`, `apps/desktop/electron/services/finnhubQuotes.ts:363`) update inactive pages today (`docs/performance.md:50-51`); the draft omits streams, a definition of "in use" and non-Yahoo quotas such as the shared CoinGecko budget. "Startup requests stay about the same" has no measurement.
* **Rationale & Recommendation:** State the launch fetch rule (all, or only stale and missing), readiness states, pinning against pruning, stream handling for unloaded pages, per-provider budgets and a time-to-ready target. Quote the proposed rule text. If the design does not aim to reduce startup requests, say that.

### M8. Phone reliability and server-side calculation are not designed - Severity: Major
* **Reviewer Lens:** `egm-design`, `egm-structural`
* **Affected Scope:** Lines 35, 51, 78-80, 120-121, 157-162, 350-374.
* **Discrepancy Description:** Pairing is one of four stated problems and Goal 7. Line 51 identifies a cause (`apps/desktop/electron/services/mobileHost.ts:30`) and says new connection rules are needed, but none are proposed and line 374 leaves pairing, reconnection and grace period open. Authorisation also depends on that cached identity. No limits are given for clients, per-client state, stream backpressure or result size, and the current asynchronous result pattern that avoids exhausting browser connections (`docs/mobile-access.md:65`) is not mentioned. Phone and GPUI pages become two implementations of the screens with server-side view data; only chart drift is listed.
* **Rationale & Recommendation:** Add proposed rules for failed checks, reconnection, sleep, restart and revocation, marked **Proposal** where they depend on Q3 or Q10. State limits, round-trip targets and the cost of maintaining two interfaces.

### M9. Desktop UI scope is much larger than the chart section - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 203, 336-348.
* **Discrepancy Description:** Only candlestick, line, area and histogram series are described. The reviewer counted 82 `.tsx` files under `apps/desktop/src` matching SVG, canvas, table or chart-library use, including world map, heatmap-style, gauge, scatter and donut views. Also missing: pop-out chart windows (`apps/desktop/src/stores/charts.ts:20-29`), controller navigation (`apps/desktop/src/input/controllerNavigation.ts`), Steam Deck fullscreen (`apps/desktop/electron/shared/windowSize.ts:28-32`), rich text, markdown and virtualised tables.
* **Rationale & Recommendation:** Inventory the UI primitives and trial the hardest ones in GPUI.

### M10. Electron-dependent features have no replacement, including the desktop mobile window - Severity: Major
* **Reviewer Lens:** `egm-design`, `egm-structural`
* **Affected Scope:** Lines 64-65, 207-208, 215-219, 352-363.
* **Discrepancy Description:** Line 219 keeps all `btd` behaviour. `btd mobile` and `-MobilePreview` show the React phone page in an Electron window (`docs/mobile-access.md:5-15`, `apps/desktop/electron/services/mobileWindow.ts`). The component table folds that file into "Phone server, Rust", nothing says what renders React in the Rust app, line 65 leaves other engine use open, and Q19 asks only about PDF export. MCP screenshots capture any page or all pages from a hidden or minimised window and composite the web layer (`apps/desktop/electron/mcp/screenshot.ts:75-90`); Telegram uses this too. This needs GPUI off-screen capture and reloading of evicted pages. Notifications, login start, single-instance forwarding, graceful `btd restart` and `-Dev` hot reload are not designed.
* **Rationale & Recommendation:** Add a replacement table with feasibility status. Add the mobile window to the Components table and Web content section, or add an Open Question.

### M11. Platform requirements conflict and verification is undefined - Severity: Major
* **Reviewer Lens:** `egm-design`, `egm-structural`, `egm-style`
* **Affected Scope:** Lines 73-74, 91-93, 124-125, 130-131.
* **Discrepancy Description:** Goal 11 grants Linux Wayland no exception to equal behaviour, but Q13 asks whether Wayland must work in the first release and Q17 leaves a retained window behaviour unsolved on Wayland. General knowledge, not checked: standard Wayland windows cannot set their position or force always-on-top, so Q17 may have no solution. A Windows test machine is unconfirmed and the target Mac is not yet in use, so release criteria are undefined.
* **Rationale & Recommendation:** Decide first-release platforms, Wayland picture-in-picture behaviour and release verification criteria. Either remove the Wayland sentence or make it a firm requirement and narrow Q13.

### M12. Launch design changes rules that Goal 11 omits, and omits cases - Severity: Major
* **Reviewer Lens:** `egm-design`, `egm-style`, `egm-structural`
* **Affected Scope:** Lines 91-94, 142-148, 423-441.
* **Discrepancy Description:** Goal 11 names only the startup loading rule as changing, but lines 429-431 change the launch rule too. That passage cites only `CLAUDE.md`; `AGENTS.md` also requires the launcher to always build the current MCP source. Change detection does not cover toolchain, build configuration, proof inputs, uncommitted files, or damaged or missing output, and behaviour after a failed build is undefined. Node is bootstrapped today, but installation of Rust, Lean, a C++ toolchain and CEF, their disk cost and Steam Deck are not addressed. macOS is a target but has no double-click launcher, and others are forbidden, so CUJ 1 and the launch behaviour are undefined there.
* **Rationale & Recommendation:** List both rule changes in Goal 11, cite both files, define the change fingerprint, output verification, failure fallback, bootstrap and macOS launch.

### M13. Failure containment and recovery are deferred - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 231-232, 305-316.
* **Discrepancy Description:** One process holds the UI, parsers, Lean, phone server and web engine host, and a crash stops everything with no mitigation. "Recovery rules are needed" is not a design. A dated copy before multi-file operations does not define automatic restoration.
* **Rationale & Recommendation:** Define panic and process isolation, restart behaviour, and a journal or transactions. The current sync apply already recovers through a journal (`apps/desktop/electron/services/cloudSyncData.ts:134-169`).

### M14. Effort and parity method are missing - Severity: Major
* **Reviewer Lens:** `egm-design`
* **Affected Scope:** Lines 69-70, 122-123, 346-348, 369-373.
* **Discrepancy Description:** The reviewer counted about 56,000 lines in `apps/desktop/src` (TypeScript, TSX, CSS) and 63,000 in `apps/desktop/electron` (TypeScript). No effort or size constraint is stated. The feature list does not exist, Electron may keep changing (Q11), and no output comparison between the two apps is planned.
* **Rationale & Recommendation:** State an effort range, freeze or track the reference version, and add differential tests.

### M15. Architecture diagrams contradict the text and omit data flows - Severity: Major
* **Reviewer Lens:** `egm-structural`
* **Affected Scope:** Lines 184-197, 211, 223-224, 228, 236, 241-249, 447-448.
* **Discrepancy Description:** The first diagram draws the TypeScript helper and Chromium helper processes inside the box headed "Rust program", while the text says they are separate processes. The second draws "GPUI screens" apart from "Rust program", although screens are part of that program. The main diagram omits data providers, both data stores, Convex and Telegram. The Convex sync data flow is not described.
* **Rationale & Recommendation:** Draw one box per process inside "Computer", label each link, and add the missing stores and external services.

### M16. Components table is incomplete - Severity: Major
* **Reviewer Lens:** `egm-structural` (Major), `egm-design` (Nit)
* **Affected Scope:** Lines 199-211, 215, 398-401.
* **Discrepancy Description:** No row covers `apps/desktop/src/api` (startup loader and query persistence), `electron/main.ts`, `electron/preload.ts`, `electron/ipc`, launcher and update scripts, build checks, the plugin bundle or the test probes. Line 204 assigns all of `electron/services` to Rust, but PDF reading, Parquet and the cloud sync client may move to the helper. Only MCP is marked "subject to trial".
* **Rationale & Recommendation:** Add the missing rows with their target language, and list each trialled part with its condition.

### M17. Open items and Open Questions do not match - Severity: Major
* **Reviewer Lens:** `egm-style` (Major), `egm-structural` (Nit), `egm-design` (Nit)
* **Affected Scope:** Lines 59-87, 105-136, 279.
* **Discrepancy Description:** Line 59 says figures marked open are listed under Open Questions, but Goals 6-8 mark failures and rules as open, and no goal cites a question number. Goal 1's open engine use (line 65) has no matching question; Q19 covers only PDF export. Line 279 assigns the first-open read time limit to Q1, which asks about overall targets and startup wait. "May feel slow" is not testable. Q4, Q6, Q7, Q12 and Q15 are absent without explanation.
* **Rationale & Recommendation:** Write "items marked open", cite the Q number in each goal, add or widen a question for Goal 1, add the first-open limit to Q1 and state the risk as exceeding it, and renumber or mark the missing numbers as retired.

### M18. "Electron is not changed" conflicts with open feature work - Severity: Major
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 23-24, 87, 98, 122-123.
* **Discrepancy Description:** The draft says in three places that Electron is preserved or not changed, then Q11 asks whether new features will continue in Electron.
* **Rationale & Recommendation:** State the rule once and scope it, for example "this project makes no changes to the Electron app". Remove the repeats.

### M19. "All" claims exceed the stated exceptions - Severity: Major
* **Reviewer Lens:** `egm-style`, `egm-design`
* **Affected Scope:** Lines 23, 69-72, 113-114, 128-134, 283-284.
* **Discrepancy Description:** "Every feature and all user data are to be kept", but the old market cache is not moved, sign-ins may need re-entry (Q5), return to Electron is open (Q16), and Wayland window behaviour and video formats may be unavailable (Q17, Q18).
* **Rationale & Recommendation:** Define "user data" and name the exclusions and pending exceptions next to the claim.

### M20. Goals and rules lack testable conditions - Severity: Major
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 19-20, 85-86, 232, 265-266, 398-399.
* **Discrepancy Description:** "Used only where they must be", "can leave memory", "when fetching it again would add nothing" and "slow work" cannot be tested. "Only pages in use are held in memory" is stronger than "can leave memory". Lines 398-399 give a concrete condition for using TypeScript that lines 19-20 do not.
* **Rationale & Recommendation:** Name the language criterion, tie reuse to the freshness limits, state when a page is unloaded, and give a time limit or work list for the drawing thread.

### M21. Yahoo limit does not match the startup path - Severity: Major
* **Reviewer Lens:** `egm-style` (Major), `egm-design` (Nit)
* **Affected Scope:** Line 49.
* **Discrepancy Description:** Four requests per second is the overall sustained rate, with a burst of 6. Startup preloading uses the background lane, limited to 3 per second with no burst (`apps/desktop/electron/services/yahoo/rateGate.ts:43-51,164`, `apps/desktop/electron/ipc/serviceHandlers.ts:146-163`).
* **Rationale & Recommendation:** State the background limit, and the overall limit only if needed.

### M22. Retry claim lacks its scope - Severity: Major
* **Reviewer Lens:** `egm-style` (Major), `egm-design` (Nit)
* **Affected Scope:** Line 50.
* **Discrepancy Description:** Six attempts is 2 startup scheduler attempts times 3 provider attempts, for transient failures during the initial startup load of Yahoo data (`apps/desktop/src/api/startupScheduler.ts:115-127`, `apps/desktop/electron/shared/dataRetry.ts:30`). At least one valuation path adds a further retry for aborted requests (`apps/desktop/electron/services/yahoo/valuation.ts:163-175,206`), so "two layers" and "up to six" do not hold in general.
* **Rationale & Recommendation:** Scope the claim, for example: "During startup loading, a Yahoo request that fails transiently can be tried up to six times across two layers." Mention or explicitly exclude the extra abort retry.

### M23. GPU and browser engine wording overstates the change - Severity: Major
* **Reviewer Lens:** `egm-style`, `egm-design`
* **Affected Scope:** Lines 30, 37-38, 53-55, 63-65, 445-446.
* **Discrepancy Description:** "Run natively on the GPU" is imprecise when the current app probably already draws with the GPU. "GPUI removes the browser engine and web page layout from desktop drawing" conflicts with Chromium rendering the Browser and YouTube pages. "Does not by itself solve all four problems" is stated as fact although nothing is measured.
* **Rationale & Recommendation:** Use "draw its screens in a native window using the GPU", limit line 55 to screens other than web content (and PDF export pending Q19), use "has not been shown to solve", and delete "described above".

---

## Prioritized Findings: Nits

### N1. Section names differ from the standard - Severity: Nit
* **Reviewer Lens:** `egm-structural`
* **Affected Scope:** Lines 28, 182.
* **Discrepancy Description:** "The Problem" and "Technical Plan (Architecture)" stand in for "Problem Statement" and "Proposed Architecture".
* **Rationale & Recommendation:** Use the standard names so required sections are found at once.

### N2. Wrong section name in cross-reference - Severity: Nit
* **Reviewer Lens:** `egm-structural`
* **Affected Scope:** Lines 93-94.
* **Discrepancy Description:** "Startup loading" should be "Startup loading and cache".
* **Rationale & Recommendation:** Use the exact heading, preferably as an anchor link.

### N3. Terms undefined or defined late - Severity: Nit
* **Reviewer Lens:** `egm-structural`, `egm-style`
* **Affected Scope:** Lines 133, 192, 206, 209, 211, 219, 236, 309-310, 446.
* **Discrepancy Description:** `btd`, "Pi agent runtime", "Yahoo library" and "cloud sync text" are not defined. CEF is expanded at line 133 and described again at line 446. Convex appears in the table before line 401 explains it.
* **Rationale & Recommendation:** Define each at first use. Replace "its text" with the specific serialised output that must match byte for byte.

### N4. React for the phone is both optional and decided - Severity: Nit
* **Reviewer Lens:** `egm-structural`, `egm-style`
* **Affected Scope:** Lines 18-19, 99, 208, 352.
* **Discrepancy Description:** The Overview and Non-Goals say React "may be kept"; the architecture states React.
* **Rationale & Recommendation:** State one position, or add an Open Question if undecided.

### N5. Redundant or self-evident statements - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 48-50 (third column), 231, 273, 277-278, 332.
* **Discrepancy Description:** Several statements add no decision (for example "Copying the same design would carry the behaviour over"). Lines 277-278 repeat the limit at line 49, line 332 repeats lines 100-101, and line 231 follows from the single-process design.
* **Rationale & Recommendation:** Delete them, or replace the table cells with the design response and its section. If line 231 is removed, keep the crash risk and its mitigation under B5 and M13.

### N6. Saved-number rule repeated - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 382-394.
* **Discrepancy Description:** The preservation rule is stated several times, line 387 repeats lines 282-283 and 309-310, and "range or places" omits "decimal".
* **Rationale & Recommendation:** "Saving writes each unedited number with its original text. Calculations use a rounded fixed-place copy; only edited values are stored rounded." Write "decimal places".

### N7. Inconsistent names for the same things - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 186-196, 201-211, 223-224, 236, 352, 415.
* **Discrepancy Description:** Variants include "Rust program", "Rust app", "new app" and "core"; "MCP link" and "MCP connection"; "helper", "helper program" and "TypeScript helper"; "phone page", "phone pages", "phone interface" and "phone version".
* **Rationale & Recommendation:** Pick one term for each, and define "core" if it is a sub-part.

### N8. Ambiguous phone wording - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 202, 208, 217, 366-367.
* **Discrepancy Description:** "Phone calls" can mean telephone calls. "Change to request or receive" and "The phone use of `src/`" are hard to parse.
* **Rationale & Recommendation:** Use "Requests from the phone page and live updates", "get them from the Rust program" and "phone-facing code in `src/`".

### N9. Absolute phone computation claim - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 338-339, 353-355.
* **Discrepancy Description:** "All computations run on the computer" conflicts with the phone laying out pages and running a web chart library.
* **Rationale & Recommendation:** Use "All financial values and indicators are calculated on the computer" and drop the repeat at line 355.

### N10. Caveats without a reader action - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 251, 303-304, 392-393, 441.
* **Discrepancy Description:** The draft does not say whether the JavaScript runtime is bundled or installed by the user, which build tools are needed or who installs them, which values Electron can reset or what to check for them, or what total difference is acceptable.
* **Rationale & Recommendation:** Name the tools and installer at the launch step and the reset case and check at the import step. Replace "appear to add up to" with "the sum of the unrounded saved values" and link it to a question.

### N11. Web content evidence wording and link text - Severity: Nit
* **Reviewer Lens:** `egm-style`, `egm-structural`
* **Affected Scope:** Lines 132-134, 456-462.
* **Discrepancy Description:** "Early" is an unsupported judgement, "These reports" does not say what was checked, the search for a Linux example has no scope, the video format statement duplicates Q18, and the link text "report" does not identify the source.
* **Rationale & Recommendation:** Use "Repositories found but not built or tested", keep the format report in one place with a cross-reference, and name the project and issue in the link text.

### N12. Rule paraphrase and window closing wording - Severity: Nit
* **Reviewer Lens:** `egm-style`
* **Affected Scope:** Lines 89, 225-226.
* **Discrepancy Description:** "One-window page layout" does not match the `AGENTS.md` rule that pages fit one application viewport. "Closing the window" is unclear in an app with more than one window.
* **Rationale & Recommendation:** Write "pages fit one application viewport". Write "closing all windows" if that is the intended behaviour.
