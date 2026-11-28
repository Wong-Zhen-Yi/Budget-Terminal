# Consolidated Review Report

**Target:** `design_draft.md` (lines 1-466; not changed during this review)

**Result:** the draft does not pass. 5 Blockers, 21 Major tasks, 4 Nit tasks and 2 disputed findings.

## What was run

| Stage | Report | Result |
| --- | --- | --- |
| 5: Initial zoom-out | [zoom_out_report.md](zoom_out_report.md) | Completed. Does not pass. |
| 6: Comprehension | [comprehension_report.md](comprehension_report.md) | Completed. 12 Major, 3 Nit. |
| 7: Critic | [critic_report.md](critic_report.md) | Completed. 5 Blockers, 23 Major, 12 Nit. |
| 8: Intermediate zoom-out | [intermediate_zoom_out_report.md](intermediate_zoom_out_report.md) | Completed. Does not pass. |
| 9: Implementation readiness | None | Not run: the draft has no implementation plan. |

Limits:

* The Stage 5 zoom-out reviewer also read `concepts_brief.md`, which it had not
  been given, so its review was not fully independent. Stage 8 repeated the
  zoom-out without reading it.
* Reviewers checked code and documents. Nothing was built, run or measured. Each
  stage report states which claims were not checked.
* The draft was unfinished: no Alternatives Considered section, no implementation
  plan, and an unapproved Technical Plan.
* The three web pages linked from the draft were not given to reviewers.

Rechecked while consolidating: the startup preload creates a browser view
(`apps/desktop/src/api/prefetch.ts:166-167`,
`apps/desktop/electron/services/browser.ts:292-303`), the automatic backup is
written to Downloads (`apps/desktop/electron/services/automaticBackup.ts:8-19`),
and the main diagram draws the TypeScript helper inside the box headed "Rust
program".

Raw finding IDs: **Z** = Stage 5, **C** = Stage 6, **R** = Stage 7, **I** =
Stage 8. Code paths are relative to the repository root. A task takes the highest
severity any reviewer gave.

## Recorded decisions that reviewers reopen

These need the author's choice. A review finding does not change a decision.

| Recorded decision | What reviewers raise | Task |
| --- | --- | --- |
| One Rust program | Contain or restart after crashes. Stage 5 suggests a process split; Stage 8 rejects the split. | T-M14 |
| Lean runs inside the app | Defer it, or limit it to a few named rules with a trial, until rules exist. | T-M5 |
| Fixed decimal places, saved text preserved | Stage 5 and 8 call it premature. Stage 8 suggests floating-point as the baseline; Stage 7 asks for separate file and sync writers. | T-M6 |
| Chromium drawn by GPUI | Name a fallback and compare a native child view or separate window. | T-M7 |
| Phone calculates nothing | Allow named exceptions. Stage 5 suggests WebAssembly; Stage 8 advises against it by default. | T-M8 |
| Rust first for other libraries | Keep the existing MCP adapter; reuse current PDF and Parquet code in the helper. | T-M16 |
| Rust reads Electron's stored data | Copy JSON files and export browser storage with a one-off script run on a dated copy, leaving the app unchanged. | T-M13 |
| Own GPUI charts | Assess existing GPUI libraries first. | T-M10 |

## 🔴 Blockers

### T-B1. Add trials, an order of work and stop points
* **Problem:** GPUI itself, Chromium on Linux, in-app Lean, custom charts and reading Electron storage are unproven. There is no order of work, pass limit or fallback before porting.
* **Do:** Order the work: measure, reproduce failures, trial each unproven part against written limits with a named fallback, then port. State what stops or narrows the rebuild.
* **Sources:** Z-E1, C12, R-B3, I-E1

### T-B2. Make the motivation and success testable
* **Problem:** Nothing is measured and no failure is reproduced. Goals 2, 6, 7 and 8 depend on open items. Goal 2 requires faster startup, while the Q1 proposal accepts equal startup.
* **Do:** Measure Electron, record the data and phone failures, set figures, and make Goal 2 and Q1 agree.
* **Sources:** R-B2

### T-B3. Write Alternatives Considered
* **Problem:** The section is missing. The draft says a language change alone does not solve the problems, but weighs no other route.
* **Do:** Cover at least fixing the current causes in Electron, a Rust core under the React screens, and the full rebuild, plus the options already put to the author. Record why each was not chosen.
* **Sources:** R-B1, I-N1

### T-B4. Add a security design
* **Problem:** Current protections are not carried over in the text: phone identity and request checks, browser permission and address blocking, encrypted credential storage, helper channel access, MCP tokens and approvals, the guard on browser profiles, protection of the retained data copy, and Chromium security updates.
* **Do:** List each current control, where the new app enforces it and how it is tested.
* **Sources:** R-B4

### T-B5. Give every risk a response
* **Problem:** Almost every listed risk has no mitigation, acceptance or linked question. Process structure and message sections lack risk coverage.
* **Do:** Pair each risk with a mitigation, an explicit acceptance, or a question with a closing condition.
* **Sources:** R-B5

## 🟡 Major

| ID | Task | Sources |
| --- | --- | --- |
| T-M1 | **Phone connection rules.** State what disconnects, reconnects and resends. Separate a definite denial (revoke at once) from a check that could not run (bounded grace period). Explain how pairing works today. | Z-E2, C7, R-M8, I-E2 |
| T-M2 | **Startup, cache and data behaviour.** Say whether launch fetches fresh pages or only stale ones, define "pages in use", readiness, failed and pruned pages, live streams and per-provider limits. Say which current scheduling protections are kept. | Z-E3, Z-E16, C6, R-M7, I-E3/E16 |
| T-M3 | **Helper design.** Pi needs calls back into Rust, streaming, cancellation and permission checks. Define deadlines, hung or repeatedly crashing helpers, separation of Yahoo and agent faults, and how the JavaScript runtime is supplied. | Z-E5, C11, R-M1, I-E5 |
| T-M4 | **Messages.** One source must cover phone, helper and MCP, including the record schema Convex imports. Check message wrappers strictly and provider data field by field. Handle an open phone page of another version. | Z-E12, R-M2, I-E12, I-N6 |
| T-M5 | **Lean.** Name the rules, how each is checked and what is trusted without proof. Define required proofs and banned shortcuts. Trial linking, starting with Windows. | Z-E7, C9, R-M6, I-E7 |
| T-M6 | **Numbers and sync text.** Settle representation, places and rounding. Specify how saved files and cloud sync text are each written, including key order, number spelling and unknown fields. Cover computed and imported values. | Z-E8, C8, R-M5, R-N6, I-E8 |
| T-M7 | **Web engine.** Add a Linux trial and fallback, video format decision and memory limits. The current startup preload creates a browser view, so a direct port would start Chromium at every launch. | Z-E9, Z-E10, I-E9, I-E10 |
| T-M8 | **Phone calculations and two interfaces.** Cover round-trip delay, chart replay at 50-180 ms intervals, message limits, and the lasting cost of building each page in GPUI and React. | Z-E11, R-M8, I-E11, I-N2 |
| T-M9 | **Parity scope.** Create the feature list (the page registry holds 67 pages), pin a reference version, decide on a freeze and dropped items, estimate size, and compare outputs. "All" claims must name exceptions. | C4, R-M14, I-N3 |
| T-M10 | **Desktop interface.** Inventory tables, maps, gauges, text, pop-out windows and controller use, not only price charts. Assess existing libraries. | Z-E18, R-M9, I-E18 |
| T-M11 | **Electron-dependent features.** Design the connected mobile window, screenshots of hidden pages, launch at sign-in, notifications, single instance, restart and live development. | R-M10, I-N7 |
| T-M12 | **Two apps and updating.** Handle shared ports, backup file, login entry, `btd`, Telegram, sign-in file, cloud account and MCP registration. Design branch and update changeover. | Z-E19, R-M3, I-E19 |
| T-M13 | **Import.** Compare record contents, hold the data lock without writing to Electron data, define re-import, protect the retained copy and decide sign-ins. | R-M4, I-N5 |
| T-M14 | **Failure recovery.** Say what restarts and resumes after a crash, and carry over or replace the current journal for related file writes. | Z-E6, Z-E14, R-M13, I-E6, I-E14 |
| T-M15 | **Launch and build.** Define the change check, failed-build behaviour, tool installation and macOS launch. List both launch rules in `CLAUDE.md` and `AGENTS.md` that change. | Z-E15, R-M12, I-E15 |
| T-M16 | **Rewrite or reuse.** Say why MCP, cloud sync, PDF and Parquet are rewritten before reusing working code. | Z-E13, I-E13 |
| T-M17 | **Platforms.** Reconcile Goal 11 with Wayland questions Q13 and Q17, set macOS timing and state how each platform is verified. | R-M11, I-N8 |
| T-M18 | **Existing tests and tools.** Use the probes, fixtures and timing and memory tools for baselines and parity. | I-N4 |
| T-M19 | **Components and diagrams.** Draw one box per process, add data stores and outside services, and add missing components. | R-M15, R-M16 |
| T-M20 | **Self-contained wording.** Define `btd`, Pi, trackers, Telegram, cloud sync and MCP. Match open items to question numbers. Resolve "Electron unchanged" against Q11. Make vague goals testable. | C1, C2, C3, C5, C10, R-M17, R-M18, R-M19, R-M20 |
| T-M21 | **Factual wording.** Startup uses the 3 per second background Yahoo limit, not 4. Scope the six-attempt claim. Narrow the GPU and "removes the browser engine" claims. Link each problem to its design response. | C15, R-M21, R-M22, R-M23 |

## 🟢 Nit

| ID | Task | Sources |
| --- | --- | --- |
| T-N1 | Set page eviction after measurement, starting from current memory budgets. "Only pages in use" is stronger than Goal 9. | Z-E17, I-E17 |
| T-N2 | Use standard section names and fix the "Startup loading" cross-reference. | R-N1, R-N2 |
| T-N3 | Define terms, use one name for each part, clarify phone wording and explain missing question numbers. | C13, C14, R-N3, R-N7, R-N8 |
| T-N4 | Remove repeats and tighten wording on React, risks, evidence, rules and window closing. | R-N4, R-N5, R-N9, R-N10, R-N11, R-N12 |

## Disputed findings (not counted)

| ID | Finding | Disagreement |
| --- | --- | --- |
| T-D1 | Z-E4: make the Yahoo library send every network request through Rust. | Stage 8 rejects it: today's limit also counts library calls, and no need is measured. The draft's measurement step stays. |
| T-D2 | Z-E20: share one chart description between desktop and phone. | Stage 8 rejects it as unneeded; shared test cases are enough. See T-M8. |

## Traceability Matrix

| Raw | Severity | Task | Raw | Severity | Task |
| --- | --- | --- | --- | --- | --- |
| Z-E1 | Blocker | T-B1 | R-M1 | Major | T-M3 |
| Z-E2 | Major | T-M1 | R-M2 | Major | T-M4 |
| Z-E3 | Major | T-M2 | R-M3 | Major | T-M12 |
| Z-E4 | Major | T-D1 | R-M4 | Major | T-M13 |
| Z-E5 | Major | T-M3 | R-M5 | Major | T-M6 |
| Z-E6 | Major | T-M14 | R-M6 | Major | T-M5 |
| Z-E7 | Major | T-M5 | R-M7 | Major | T-M2 |
| Z-E8 | Major | T-M6 | R-M8 | Major | T-M1, T-M8 |
| Z-E9 | Major | T-M7 | R-M9 | Major | T-M10 |
| Z-E10 | Major | T-M7 | R-M10 | Major | T-M11 |
| Z-E11 | Major | T-M8 | R-M11 | Major | T-M17 |
| Z-E12 | Major | T-M4 | R-M12 | Major | T-M15 |
| Z-E13 | Major | T-M16 | R-M13 | Major | T-M14 |
| Z-E14 | Major | T-M14 | R-M14 | Major | T-M9 |
| Z-E15 | Major | T-M15 | R-M15 | Major | T-M19 |
| Z-E16 | Major | T-M2 | R-M16 | Major | T-M19 |
| Z-E17 | Nit | T-N1 | R-M17 | Major | T-M20 |
| Z-E18 | Nit | T-M10 | R-M18 | Major | T-M20 |
| Z-E19 | Nit | T-M12 | R-M19 | Major | T-M20 |
| Z-E20 | Nit | T-D2 | R-M20 | Major | T-M20 |
| C1 | Major | T-M20 | R-M21 | Major | T-M21 |
| C2 | Major | T-M20 | R-M22 | Major | T-M21 |
| C3 | Major | T-M20 | R-M23 | Major | T-M21 |
| C4 | Major | T-M9 | R-N1 | Nit | T-N2 |
| C5 | Major | T-M20 | R-N2 | Nit | T-N2 |
| C6 | Major | T-M2 | R-N3 | Nit | T-N3 |
| C7 | Major | T-M1 | R-N4 | Nit | T-N4 |
| C8 | Major | T-M6 | R-N5 | Nit | T-N4 |
| C9 | Major | T-M5 | R-N6 | Nit | T-M6 |
| C10 | Major | T-M20 | R-N7 | Nit | T-N3 |
| C11 | Major | T-M3 | R-N8 | Nit | T-N3 |
| C12 | Major | T-B1 | R-N9 | Nit | T-N4 |
| C13 | Nit | T-N3 | R-N10 | Nit | T-N4 |
| C14 | Nit | T-N3 | R-N11 | Nit | T-N4 |
| C15 | Nit | T-M21 | R-N12 | Nit | T-N4 |
| R-B1 | Blocker | T-B3 | I-E1 | Blocker | T-B1 |
| R-B2 | Blocker | T-B2 | I-E2 | Major | T-M1 |
| R-B3 | Blocker | T-B1 | I-E3/E16 | Nit | T-M2 |
| R-B4 | Blocker | T-B4 | I-E5 | Major | T-M3 |
| R-B5 | Blocker | T-B5 | I-E6 | Nit | T-M14 |
| I-E7 | Major | T-M5 | I-E17 | Nit | T-N1 |
| I-E8 | Major | T-M6 | I-E18 | Major | T-M10 |
| I-E9 | Major | T-M7 | I-E19 | Nit | T-M12 |
| I-E10 | Major | T-M7 | I-N1 | Major | T-B3 |
| I-E11 | Major | T-M8 | I-N2 | Major | T-M8 |
| I-E12 | Major | T-M4 | I-N3 | Major | T-M9 |
| I-E13 | Major | T-M16 | I-N4 | Major | T-M18 |
| I-E14 | Nit | T-M14 | I-N5 | Major | T-M13 |
| I-E15 | Major | T-M15 | I-N6 | Major | T-M4 |
| I-N7 | Major | T-M11 | I-N8 | Nit | T-M17 |
