Status: resolved

# Goldfish Annotated Review Report

All 15 proposed fixes were applied to the target. Line numbers below refer to the file before those edits.

**Target:** `concepts_brief.md` (full file)

## Summary

| Suggestion | Count | Findings |
| --- | --- | --- |
| PROPOSE FIX | 15 | B1–B7, M1–M6, N1, N5 |
| CONTEST | 1 | N4 |
| ESCALATE | 0 | None |
| DECLINE | 3 | N2, N3, N6 |

* Accepting a fix adds its text to the brief. Text marked **Proposed (not approved)** stays a proposal until the author approves it.
* Claims re-checked in the code for this report are named under each finding. Nothing was run or measured.
* Paths follow the brief: `E/` is `apps/desktop/electron/` and `S/` is `apps/desktop/src/`.

## Choices only the author can make

Accepting the edits does not settle these.

| Choice | Proposal | Finding |
| --- | --- | --- |
| Speed and resource targets | Until set: no slower than Electron, and less memory | B1 |
| Startup loading | Keep fetching every page, save to disk, keep only pages in use in memory | B6 |
| API keys and sign-ins | None; migrate or enter again | B3 |
| Browser and YouTube inside the app | None | B5 |
| Number type for money | Scaled whole numbers | B7 |
| Portfolio totals: mixed price sources, options, negative cash | None | B7 |
| Phone grace period on a failed check | Allow one, with a security cost | M2 |

## Prioritized Findings & AI Suggestions

### [Issue 1: B1] [all seven lenses] - Severity: Blocker

* **Affected Scope:** [Lines 73-88](concepts_brief.md#L73-L88) (B1)
* **Discrepancy Description:** The rebuild is not shown to fix the stated problems. There is no baseline or target.
* **Rationale:** Measure each wait and memory use. The author then sets targets and a rule for stopping or changing the rebuild.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. The author's GPU aim is now recorded, but it gives no pass figure for speed, resources, data or phone behaviour. Re-checked: the double build in the launcher path (`scripts/launch.cjs`, `electron-vite preview`).
* ***Proposed Edit:***
    * Location: end of B1, after the "Needed" bullet.
    * Change: insert

> **Proposed measures (not approved).** The author sets each target after Stage 0.
>
> | Measure | How measured | Proposed minimum until a target is set |
> | --- | --- | --- |
> | Launch to first window, cold and warm | From starting the launcher to the window appearing | No slower than Electron |
> | Launch to first usable page | From starting the launcher to saved or fetched content | No slower than Electron |
> | Launch to all pages fetched | Same provider limits and symbols for both apps | No slower than Electron |
> | Memory, all app processes | Five minutes after startup, with and without Browser open | Lower than Electron |
> | Idle processor use | Average over five minutes | No higher than Electron |
> | Native drawing | List of screens still drawn by a web engine | Only parts the author accepts |

### [Issue 2: B2] [all seven lenses] - Severity: Blocker

* **Affected Scope:** [Lines 90-104](concepts_brief.md#L90-L104) (B2)
* **Discrepancy Description:** A GPUI rebuild leaves the phone without a source for its screens.
* **Rationale:** Choose a phone approach and decide which language owns the shared message definitions.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** The phone approach is answered: the author allows React (decision 10 in the brief). Message ownership and screen agreement remain open and are missing from the open questions.
* ***Proposed Edit:***
    * Location: B2 "Needed" bullet, and the end of "Open questions".
    * Change: replace the bullet with

> * **Proposed (not approved):** Rust owns the shared message definitions, and the phone page's TypeScript types are generated from them. A parity test gives both interfaces the same recorded data and compares the values they show.

    and add open question

> 12. Does Rust own the message definitions shared with the phone page, and how is agreement between the two interfaces tested?

### [Issue 3: B3] [all seven lenses] - Severity: Blocker

* **Affected Scope:** [Lines 106-128](concepts_brief.md#L106-L128) (B3)
* **Discrepancy Description:** User data has no inventory and no migration path.
* **Rationale:** Mark every item migrate, enter again or discard.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. The table lists locations but no treatment. The author's statement that user data is kept settles the rows holding user-created data. Re-checked: 24 persisted stores in `S/stores/`.
* ***Proposed Edit:***
    * Location: B3 table.
    * Change: add a "Proposed treatment (not approved)" column with these values

> | Data row | Treatment |
> | --- | --- |
> | Portfolios, personal finance, settings, cards, articles | Migrate |
> | Valuation notes, assumptions and custom peers | Migrate |
> | Chart drawings and comparison presets | Migrate |
> | Scorecard comparisons, saved stories, bookmarks | Migrate |
> | Other page preferences | Migrate |
> | Model keys, Telegram settings, market keys, cloud session | Author decides: migrate or enter again |
> | Research browser logins | Author decides |
> | Model sign-ins | Author decides |
> | Agent chats, images, trackers, notifications | Migrate |
> | MCP permissions and edit receipts | Migrate |
> | Market cache | Fetch again |

### [Issue 4: B4] [all seven lenses] - Severity: Blocker

* **Affected Scope:** [Lines 130-152](concepts_brief.md#L130-L152) (B4)
* **Discrepancy Description:** Saved records can be reset today, and a second app adds more ways to lose them.
* **Rationale:** Never write over a file that could not be read. Keep dated copies and test sync separately.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. Re-checked: invalid JSON leads to an empty default being written (`E/services/portfolioStore.ts`), and the copy helper in that file is not called on this path. The current "Needed" paragraph is too brief to test against.
* ***Proposed Edit:***
    * Location: B4 "Needed" paragraph.
    * Change: replace with

> **Needed (import and storage requirements for the Rust app):**
>
> 1. Open Electron's folders for reading only, and write only to a separate folder.
> 2. Do not import while Electron holds its data lock.
> 3. Before import, take a dated copy of the data folders and the Electron profile. Never overwrite it.
> 4. If an item cannot be read in full, or a value would be replaced by a default, stop importing that item, report it and leave the source unchanged.
> 5. Show counts for each data type for comparison. Counts cannot reveal values Electron had already reset, so keep the dated copy and Electron's automatic backup.
> 6. Never write over a file that could not be read in full. Force new data to disk before replacing a file.
> 7. Develop against copies in temporary folders.
> 8. Test cloud sync against a separate account or deployment until the sync text matches byte for byte.

### [Issue 5: B5] [all seven lenses] - Severity: Blocker

* **Affected Scope:** [Lines 154-172](concepts_brief.md#L154-L172) (B5)
* **Discrepancy Description:** "Everything survives" has no feature list, and several features depend on Electron or JavaScript.
* **Rationale:** List every feature, mark how it survives and give each a pass test.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. A list source exists: `TABS` in `E/shared/contract.ts` has 67 entries, re-counted for this report.
* ***Proposed Edit:***
    * Location: B5 table and "Needed" bullet.
    * Change: add a "Proposed handling (not approved)" column

> | Feature row | Handling |
> | --- | --- |
> | Browser | Author decides |
> | YouTube | Author decides |
> | Article PDF export | Native Rust, subject to trial |
> | App screenshots | Native Rust, subject to trial |
> | Agents, trackers, Telegram research | Keep Pi as a helper program |
> | Charts | Native Rust, subject to trial |
> | Yahoo data | Helper first; native Rust after outputs match |
> | PDF reading, Parquet files, cloud sync, MCP | Native Rust if the trial passes; otherwise a helper |
> | Game controller navigation | Native Rust, subject to trial |

    and append to the "Needed" bullet

> Build the list from the 67 entries of `TABS` (`E/shared/contract.ts`), the MCP tool catalog, `btd` commands and flags, Telegram commands, background jobs, settings and operating-system integrations.

### [Issue 6: B6] [all seven lenses] - Severity: Blocker

* **Affected Scope:** [Lines 174-180](concepts_brief.md#L174-L180) (B6)
* **Discrepancy Description:** Lower memory and faster startup conflict with the rule that every page loads at startup.
* **Rationale:** Decide separately what is fetched, what stays in memory and how fast a page opens.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. One proposal fits both the current loading rule and the author's cache statement. It needs approval because reading from disk on first visit may count as a first-visit load.
* ***Proposed Edit:***
    * Location: end of B6.
    * Change: insert

> * **Proposed (not approved):** fetch every page at launch and save it to disk. Keep in memory only the pages in use. Count a page read from disk as ready if it appears within a time limit the author sets. The Rust branch's startup rule would need this wording. Startup network requests do not fall.

### [Issue 7: B7] [all seven lenses] - Severity: Blocker

* **Affected Scope:** [Lines 182-207](concepts_brief.md#L182-L207) (B7)
* **Discrepancy Description:** The Lean work has no scope, number type or link to running code.
* **Rationale:** State each rule, its coverage, its screen behaviour and how it is checked.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. Re-checked: daily change falls back to 0 (`yahoo/quotes.ts`), a quote with no currency is accepted (`portfolioMath.ts`), options are outside the Portfolio total, and one price path uses receipt time (`hyperliquidEquities.ts:358`).
* ***Proposed Edit:***
    * Location: end of B7, after "Needed".
    * Change: insert

> **Proposed rules (not approved).** A proof covers the stated rule, not whether a received value is true.
>
> | Rule | Meaning | Check |
> | --- | --- | --- |
> | Old data is not shown as current | Each price carries its source time. Past a limit for its type it is marked old. A closing price is labelled as a close. | Lean proof of labelling; run-time check of times |
> | Missing is not zero | Unknown is a separate value. A result that needs it is unknown or marked incomplete. | Lean proof |
> | Sources are not mixed silently | A price history uses one source. For a total, the author chooses: list the sources, or show it as incomplete. | Lean proof; screen test |
> | Currencies are not mixed | Only like currencies are added. Conversion needs a rate with a time. A missing currency is unknown. | Lean proof |
> | Totals are correct | A total equals its listed parts under a written rule for options, cash and debt. | Lean proof |
>
> * **Numbers:** scaled whole numbers for money and shares, with written rounding rules. Statistical estimates stay floating-point and are tested, not proved.
> * **Link to code:** trial Aeneas on a small Rust module. If it fails, compare a Lean model with the Rust code on generated inputs and label the result tested, not proved.

### [Issue 8: M1] [all seven lenses] - Severity: Major

* **Affected Scope:** [Lines 211-221](concepts_brief.md#L211-L221) (M1)
* **Discrepancy Description:** Likely causes of data problems are in request and refresh design.
* **Rationale:** Record real symptoms, retry in one layer and keep or replace values per symbol.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid, but one bullet is too broad. Startup loads and retained refreshes use the rule that rejects partial results (`S/api/warmQueue.ts:140`). The on-screen quote refresh does not (`S/api/queries.ts:47-60`).
* ***Proposed Edit:***
    * Location: M1, the bullet that starts "A quote batch is marked partial".
    * Change: replace with

> * A quote batch is marked partial if any symbol fails or a sector label is missing (`E/services/provider.ts:728-753`). Startup loads and retained refreshes reject a partial result when the earlier one was usable (`S/api/snapshotResult.ts:24-34`, `S/api/warmQueue.ts:140`). Inference: new good prices in that batch are discarded on those paths. The on-screen quote refresh does not use this rule (`S/api/queries.ts:47-60`).

    and insert after the "Needed" bullet

> * **Proposed requirements for the Rust data program (not approved):** one layer decides retries; each value is kept or replaced separately; part of the request allowance is reserved for the page on screen; Settings records each failure's page, symbol, time and cause.

### [Issue 9: M2] [all seven lenses] - Severity: Major

* **Affected Scope:** [Lines 223-234](concepts_brief.md#L223-L234) (M2)
* **Discrepancy Description:** "Phone pairing" is undefined, and likely failures are in connection logic.
* **Rationale:** Define the expected behaviour, log disconnects and reproduce failures.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. Re-checked: the phone creates its live stream once (`S/mobile/client.ts`), one failed result check fails the request, a failed Tailscale check disconnects, and a search found no request identifier in the phone edit path.
* ***Proposed Edit:***
    * Location: end of M2.
    * Change: insert

> * **Proposed requirements for the Rust phone service (not approved):**
>   * A single failed Tailscale check does not disconnect; the author sets the grace period. A confirmed identity change disconnects at once. A removed device may keep access during the grace period.
>   * The phone creates a new live update stream after one closes.
>   * Results are kept until the phone confirms receipt or a time limit passes.
>   * Each edit carries an identifier so a repeat is applied once.
>   * Each rejection and disconnect is recorded without private values.
>   * Behaviour while the computer sleeps is stated.

### [Issue 10: M3] [design, codebase-details, comprehension, implementation-readiness, structural] - Severity: Major

* **Affected Scope:** [Lines 236-243](concepts_brief.md#L236-L243) (M3)
* **Discrepancy Description:** Branch, updater and launcher rules can strand or replace an installation.
* **Rationale:** Name the branches, tag the last Electron version and define launch and update behaviour.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. Re-checked: the updater accepts only `main` (`scripts/update.cjs`), and the local branches are `main` and `Budget-Terminal-2.0-Rust`.
* ***Proposed Edit:***
    * Location: M3 "Needed" bullet.
    * Change: replace with

> * **Proposed (not approved):** `main` holds Electron and `Budget-Terminal-2.0-Rust` holds the rebuild. Rust does not merge into `main` before Stage 5. Tag the last Electron version then. An Electron installation that updates afterwards receives Rust, so the data import must run on first Rust start.
> * **Needed:** choose between building from source and prebuilt programs, define each `btd` command and flag, and add macOS to the launcher parity rule.

### [Issue 11: M4] [all seven lenses] - Severity: Major

* **Affected Scope:** [Lines 245-252](concepts_brief.md#L245-L252) (M4)
* **Discrepancy Description:** Parity has a moving target and no way to prove it.
* **Rationale:** Freeze features or keep a porting list, and compare both apps on recorded inputs.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. Re-checked: 119 script files import app modules. A porting list works whether or not Electron gains features.
* ***Proposed Edit:***
    * Location: end of M4.
    * Change: insert

> * **Proposed (not approved):** the B5 feature list is the porting list. A feature added to `main` later is added to it before Stage 5. Comparison inputs use public or made-up data and run without changing Electron source. Each known Electron defect is marked fix or keep for Rust.

### [Issue 12: M5] [all seven lenses] - Severity: Major

* **Affected Scope:** [Lines 254-260](concepts_brief.md#L254-L260) (M5)
* **Discrepancy Description:** GPUI and the target platforms are untested for this app.
* **Rationale:** Pin a version and trial the risky behaviour on each platform.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. The trials are named but have no pass conditions.
* ***Proposed Edit:***
    * Location: end of M5.
    * Change: insert

> * **Proposed pass conditions (not approved):** record the GPUI version or revision. Before each trial, write the user actions it must support and its time and memory limits.
>
> | Trial | Must show |
> | --- | --- |
> | Charts | Zoom, pan, drawings and live updates |
> | Large tables | Scrolling, sorting and editing |
> | Text | Entry, selection, copying and formatted text |
> | Screenshots | Capture of visible and hidden pages |
> | Web content | The accepted Browser choice on Linux X11, Linux Wayland and Windows |
> | Integrations | Controller input, notifications and key storage |

### [Issue 13: M6] [zoom-out, comprehension, implementation-readiness, structural] - Severity: Major

* **Affected Scope:** [Lines 262-267](concepts_brief.md#L262-L267) (M6)
* **Discrepancy Description:** Repository rules and outside interfaces assume TypeScript and Electron.
* **Rationale:** Write rules for the Rust branch before coding.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Valid. No stage currently includes this work.
* ***Proposed Edit:***
    * Location: Stage 1 row of "Proposed stages".
    * Change: prefix the work cell with "Write the Rust branch rules and decide which outside interfaces stay the same." and prefix the gate cell with "Author approves the rules before Rust app code is written;".

### [Issue 14: N1] [lens not recorded in the brief] - Severity: Nit

* **Affected Scope:** [Line 271](concepts_brief.md#L271) (N1)
* **Discrepancy Description:** Cache budgets disagree between two documents.
* **Rationale:** Correct this before using the figures in a target.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** Confirmed. The code matches the user guide. The fix is worth making because targets may rely on it. It changes only the brief.
* ***Proposed Edit:***
    * Location: N1.
    * Change: replace with

> * **N1.** `docs/performance.md:18-28` lists older cache budgets. The code (`E/shared/freshness.ts`) matches `docs/user-guide.md`: 256 MiB of page snapshots kept for 30 days, 2,048 MiB of market data and 512 MiB of images. Use the code values in any target.

### [Issue 15: N2] [lens not recorded in the brief] - Severity: Nit

* **Affected Scope:** [Line 272](concepts_brief.md#L272) (N2)
* **Discrepancy Description:** A comment says background Yahoo requests start once a second; the setting is 3.
* **Rationale:** The comment and setting disagree.
* ***AI Suggestion:*** DECLINE
* ***Justification:*** Confirmed. It is a comment in the Electron build, which the author does not want changed.
* ***Proposed Edit:*** None.

### [Issue 16: N3] [lens not recorded in the brief] - Severity: Nit

* **Affected Scope:** [Line 273](concepts_brief.md#L273) (N3)
* **Discrepancy Description:** `docs/local-mcp.md` describes replaced or removed behaviour.
* **Rationale:** Documents cannot serve alone as the feature specification.
* ***AI Suggestion:*** DECLINE
* ***Justification:*** Not re-checked for this report. The B5 feature list is built mainly from code.
* ***Proposed Edit:*** None.

### [Issue 17: N4] [lens not recorded in the brief] - Severity: Nit

* **Affected Scope:** [Line 274](concepts_brief.md#L274) (N4)
* **Discrepancy Description:** The README counts 67 pages against about 66 page component files.
* **Rationale:** Count parity from one named list.
* ***AI Suggestion:*** CONTEST
* ***Justification:*** The README count is right. `TABS` in `E/shared/contract.ts` has 67 entries, all marked implemented. Component files are not one per page, so the two counts need not match. The B5 edit names `TABS` as the page list.
* ***Proposed Edit:*** None.

### [Issue 18: N5] [lens not recorded in the brief] - Severity: Nit

* **Affected Scope:** [Line 275](concepts_brief.md#L275) (N5)
* **Discrepancy Description:** Keep the data folder name unless a tested move replaces it. Extend privacy checks.
* **Rationale:** Protect existing data and private values.
* ***AI Suggestion:*** PROPOSE FIX
* ***Justification:*** The wording can be read against the plan to import into a separate folder.
* ***Proposed Edit:***
    * Location: N5.
    * Change: replace with

> * **N5.** The Rust app uses its own data folder and leaves `BudgetTerminalElectron` unchanged. Extend privacy checks to Rust test files, logs and exports.

### [Issue 19: N6] [lens not recorded in the brief] - Severity: Nit

* **Affected Scope:** [Line 276](concepts_brief.md#L276) (N6)
* **Discrepancy Description:** Launch at sign-in covers only Windows and Linux.
* **Rationale:** Decide whether macOS needs it.
* ***AI Suggestion:*** DECLINE
* ***Justification:*** Confirmed (`E/services/launchOnStartup.ts:22`). The B5 list includes operating-system integrations.
* ***Proposed Edit:*** None.
