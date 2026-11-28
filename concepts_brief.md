# Budget Terminal Rebuild in Rust with a GPUI Interface

* **Author:** Wong Zhen Yi
* **Date:** 2026-11-28

## Overview

The concept is to rebuild Budget Terminal 2.0, now an Electron, React and TypeScript desktop app, in Rust with a GPUI interface for Windows, Linux and macOS. All features and user data are to be kept, other languages used only where needed, and the Electron app preserved on its own branch. Lean is to check exact rules where financial data must not be wrong.

**User.** The author is the only user for now and expects to use an M2 MacBook Air later.

**Intended value.** An interface drawn natively on the GPU, faster startup, lower resource use, fewer problems with fetched data, and more reliable phone pairing.

**Decisions after the review.** The author gave these answers to the findings:

* The rebuild is to run the app natively on the GPU.
* React may be kept for the phone interface.
* User data must be kept.
* The current Electron build is not to be fixed.

The reviewers did not re-run after these answers. The findings below are updated to match them.

**State of the concept.** Open points before or during design:

1. No measurement shows where the time and memory go, and there are no targets. Several likely causes of the stated problems are in the app's own design. The Rust app has to change that design, not copy it.
2. Some user data exists only inside Electron's browser storage or encryption. The Rust app has to read it without any change to Electron, and this is untested.
3. Several features depend on a browser engine or on TypeScript libraries. This conflicts with lower resource use and with native drawing for those parts.
4. The proposed Lean rules differ from what the app does today and are not linked to any code.

### Terms

| Term | Meaning here |
| --- | --- |
| Electron | A framework that runs a web app inside a bundled Chromium browser engine and Node.js. |
| React | The library the current screens are written in. |
| Rust | A programming language that compiles to native programs. |
| GPUI | A Rust library for drawing native app windows, developed in the Zed editor's repository. |
| Lean | A language and proof checker. It proves statements about definitions written in Lean. |
| Web view | A browser component placed inside a native window. |
| Tailscale | A private network between a person's own devices. Phone access uses it today. |
| MCP | A local interface through which AI tools call app functions. |
| Pi | The TypeScript agent runtime that runs the app's AI conversations. |
| Convex | The hosted backend used for cloud sync. |
| Probe | One of the repository's standalone test scripts. |
| Floating-point | The computer's binary approximation of decimal numbers. |

## Analysis

### How to read the findings

* **Verified:** read in the cited file. Nothing was run or measured.
* **Inference:** reasoning or general technical knowledge that has not been tested. No finding proves which failures the author sees.
* **Reported:** from search summaries of GitHub issues, forums and news pages supplied to the review. These are not primary vendor statements.
* Paths are relative to the repository root. `E/` means `apps/desktop/electron/` and `S/` means `apps/desktop/src/`.
* The central citations on launching, request pacing and retries, phone connection, record loading and backup, browser storage, price rules and updating were re-read during consolidation. Other citations come from single reviewer reports.

### Reviewer status

| Reviewer | Lens | Status |
| --- | --- | --- |
| `egm-design` | Architecture and design | completed |
| `egm-codebase-details` | Technical accuracy against the code | completed |
| `egm-zoom-out` | Simplicity and scope | completed |
| `egm-comprehension` | Reader with no prior context | completed |
| `egm-implementation-readiness` | Readiness to start work | completed |
| `egm-structural` | Structure of the concept | completed |
| `egm-inventive-catalyst` | Conflicting requirements | completed |

Where lenses rated a finding differently, this brief lists it as a Blocker when the choice of design depends on it. M2, M3 and M5 concern work needed within a design and are listed as Major, although some lenses rated all or part of them as Blockers.

### Blockers

#### B1. The rebuild is not shown to fix the stated problems

*Lenses: all seven.*

No app-wide startup, processor or memory result is claimed (`docs/efficiency-results.md:76`). "Slow startup" can mean three separate waits.

| Wait | Verified candidate causes |
| --- | --- |
| Launcher | Every launch runs dependency install, an Electron check, a full build and verification (`README.md:174-176`, `scripts/launch.cjs:175-207`). From reading the code, the double-click launchers build the app twice: they run attached (`launchers/windows/Launch Budget Terminal.cmd:141`, `launchers/linux/Launch Budget Terminal.sh:36-37`), attached mode then runs `npm run preview` (`scripts/launch.cjs:220-238`), which is `electron-vite preview` (`apps/desktop/package.json:48`), and the installed tool builds again unless told to skip (`node_modules/electron-vite/dist/chunks/lib-BdmKdP2Y.js:15-18`). The default detached `btd` start does not take this second step. |
| First window | The app waits for backup setup, cloud sync start and the MCP host before creating the window (`E/main.ts:366-428`). The window then waits for first page content, with a fallback of up to 12 seconds (`E/main.ts:85-86`). |
| All pages ready | Yahoo requests are limited to 4 per second, and background requests to 3 (`E/services/yahoo/rateGate.ts:43-51`). One startup task can create about a hundred requests (`E/services/yahoo/rateGate.ts:11-12`). |

* **Arithmetic, not a measurement:** 100 uncached background requests at 3 per second take about 33 seconds in any language.
* **Inference:** the launcher and provider waits are probably large parts of the delay. Their shares are unknown. A Rust app that compiles from source before opening could start more slowly after each update.
* **Native GPU drawing (author's stated aim):** a search of the app code found no call or switch that turns GPU acceleration off. The Windows startup code changes only shader caching and says GPU rendering stays enabled (`E/main.ts:25-34`). **Inference:** Electron already draws with the GPU where drivers allow. GPUI would change how drawing is done, without a browser engine or web page layout in between. The effect on this app's speed and memory is unmeasured, and it does not shorten provider waits. State whether "native" must also cover the Browser page and YouTube, which need a web engine.
* **Needed:** measure each wait separately, with cold and warm starts, and memory across all app processes. Per-page startup times are already recorded (`S/api/startupScheduler.ts:132-137`). The author then sets numeric targets and a rule for stopping or changing the rebuild if a trial misses them.

**Proposed measures (not approved).** The author sets each target after Stage 0.

| Measure | How measured | Proposed minimum until a target is set |
| --- | --- | --- |
| Launch to first window, cold and warm | From starting the launcher to the window appearing | No slower than Electron |
| Launch to first usable page | From starting the launcher to saved or fetched content | No slower than Electron |
| Launch to all pages fetched | Same provider limits and symbols for both apps | No slower than Electron |
| Memory, all app processes | Five minutes after startup, with and without Browser open | Lower than Electron |
| Idle processor use | Average over five minutes | No higher than Electron |
| Native drawing | List of screens still drawn by a web engine | Only parts the author accepts |

#### B2. Phone interface: decided, with follow-on work

*Lenses: all seven. No longer a Blocker: the author allows React to be kept for the phone interface.*

* **Consequence:** each page the phone shows is built and maintained twice, in GPUI and in React. TypeScript stays. The Rust program has to serve the phone page and check its requests.
* **Verified:** the phone page is a second entry into the same React app (`apps/desktop/electron.vite.config.ts:71`, `S/mobile/main.ts:19-21`), served by the desktop app (`E/services/mobileHost.ts:42`). Phone requests are checked against schema files generated from TypeScript types (`E/services/mobileRoutes.ts:3,58`). The phone viewport and preview are Electron windows (`docs/mobile-access.md:7-13`).
* **Reported:** a GPUI web backend was merged in February 2026 ([pull request](https://github.com/zed-industries/zed/pull/50228)). No test of it in a phone browser was found.
* **Proposed (not approved):** Rust owns the shared message definitions, and the phone page's TypeScript types are generated from them. A parity test gives both interfaces the same recorded data and compares the values they show.

| Phone choice | Trade-off | Status |
| --- | --- | --- |
| Keep the React phone interface and have Rust serve it | Each page the phone shows is built and maintained twice. TypeScript stays. | Allowed by author |
| Use GPUI in the phone browser | One interface language. Touch, text entry, keyboard, Back gesture, safe areas, swipe tables, downloads and load size need proof on real iOS and Android devices. | Not chosen |
| Write a third interface for phones | A third set of screens to build and keep matching. | Not chosen |
| Keep React for desktop and phone, with Rust behind it | One interface, but no GPUI. | Not chosen: the desktop is to draw natively on the GPU |

#### B3. User data has no inventory and no migration path

*Lenses: all seven.*

| Data | Where it is | Evidence | Proposed treatment (not approved) |
| --- | --- | --- | --- |
| Portfolios, personal finance, settings, cards, articles | JSON files in the app data folder | `E/services/dataSession.ts:7-12`, `docs/user-guide.md:67-74` | Migrate |
| Valuation notes, assumptions and custom peers | Electron browser storage | `S/stores/valuation.ts:88-97` | Migrate |
| Chart drawings and comparison presets | Electron browser storage | `S/stores/charts.ts:70,77,221-226` | Migrate |
| Saved Scorecard comparisons, News Lite saved stories, Dictionary bookmarks | Electron browser storage | `S/stores/scorecard.ts:41-44`, `newsLite.ts:13-27`, `dictionary.ts:41-44` | Migrate |
| Other page preferences (24 persisted stores in total, including the above) | Electron browser storage | `S/stores/` | Migrate |
| Model keys, Telegram settings, market keys, cloud session | Files encrypted with Electron's storage function | `E/services/agentsHost.ts:75-76,282-283`, `marketApiKeysHost.ts:6-9`, `cloudSyncHost.ts:106` | Author decides: migrate or enter again |
| Research browser logins | Chromium profile | `docs/browser.md:27` | Author decides |
| Model sign-ins | Pi's `auth.json` | `docs/agents.md:14` | Author decides |
| Agent chats, images, trackers, notifications | Further local files | `docs/agents.md:134-162` | Migrate |
| MCP permissions and up to 500 receipts that prevent repeated edits | Local MCP files | `docs/local-mcp.md:315` | Migrate |
| Market cache | A database holding values in a JavaScript engine format | `docs/performance.md:15` | Fetch again |

* **Verified:** the JSON backup leaves out page preferences, including chart drawings (`docs/user-guide.md:99-101`). Cloud sync covers a fixed list that does not include browser profiles, provider keys or agent histories (`docs/convex-sync.md:112`). Neither is a complete move to another computer.
* **Inference:** a Rust app cannot read the browser storage or the encrypted files as ordinary files.
* **Constraint:** the author does not want the Electron build changed, so no export feature can be added to it. The Rust app has to read Electron's files itself, without writing to them.
* **Inference:** reading Chromium's browser storage and decrypting Electron's protected files from Rust appears possible, with different key handling on each operating system. It is untested and needs an early trial.
* **Needed:** a file-by-file list for each operating system marked migrate, enter again or discard. User data is marked migrate. Ask whether API keys and sign-ins count as user data or may be entered again. Never copy secrets as plain text.

#### B4. Saved records can be reset today, and a second app adds more ways to lose them

*Lenses: all seven.*

Verified in the current code:

* If `portfolio.json` is not valid JSON, it is treated like a missing file and an empty default is written over it (`E/services/portfolioStore.ts:280-293,322-329`). This path makes no copy.
* If the file parses but fails the shape check, defaults are returned (`:313-316`). Inference: the next edit saves them.
* Unreadable shares, prices, premiums and cash load as 0, and contract counts as 1 (`:54-55,63-67,76-77`). One holding that cannot be repaired empties that portfolio's holdings (`:75`). One portfolio that cannot be repaired empties the whole portfolio collection (`:128`).
* The automatic backup is one file. Launch preserves it, but the next successful edit rewrites it from current data (`E/services/automaticBackup.ts:8,80-110`).
* Saving renames a temporary file without first forcing it to disk (`E/services/portfolioStore.ts:408-417`). Inference: a power loss could leave an empty file.
* Backup import uses a stricter schema (`:140-173`), so these recovery defaults apply to reading the local store.
* One process at a time owns a data folder through a database lock (`E/services/dataSession.ts:85-103`).

Risks once two apps exist:

* **Inference:** a Rust app that ignores the lock could write while Electron is open. The local schemas drop fields they do not know, so fields added by Rust could be lost on return to Electron.
* **Verified:** the cloud schema rejects unknown fields (`E/shared/cloudSnapshot.ts:15-36`, `docs/convex-sync.md:146`). Sync fingerprints text built with JavaScript key sorting and number formatting (`E/services/cloudSyncData.ts:25-31,51`). **Inference:** if Rust writes `10.0` where JavaScript writes `10`, or sorts keys differently, equal records look edited and cause uploads or conflicts.
* **Inference:** a device whose records read as factory defaults restores any cloud copy on first sync (`docs/convex-sync.md:116-122`). A reading fault in Rust could therefore lead to a restore over local records, and a recovery backup built from the records as read would not hold what could not be read.

**Author's decision:** the Electron build is not to be fixed. The behaviour above stays in it for as long as it is used, and the import must cope with records it has already changed.

**Needed (import and storage requirements for the Rust app):**

1. Open Electron's folders for reading only, and write only to a separate folder.
2. Do not import while Electron holds its data lock.
3. Before import, take a dated copy of the data folders and the Electron profile. Never overwrite it.
4. If an item cannot be read in full, or a value would be replaced by a default, stop importing that item, report it and leave the source unchanged.
5. Show counts for each data type for comparison. Counts cannot reveal values Electron had already reset, so keep the dated copy and Electron's automatic backup.
6. Never write over a file that could not be read in full. Force new data to disk before replacing a file.
7. Develop against copies in temporary folders.
8. Test cloud sync against a separate account or deployment until the sync text matches byte for byte.

#### B5. "Everything survives" has no feature list, and several features depend on Electron or JavaScript

*Lenses: all seven.*

| Feature | Verified dependency | Proposed handling (not approved) |
| --- | --- | --- |
| Browser with logins, agent reading and capture | Embedded Chromium (`docs/browser.md:3,15-23`) | Author decides |
| YouTube playback and picture in picture | Separate Electron window (`E/services/youtubePlayer.ts:105-150`, `README.md:375`) | Author decides |
| Article PDF export | Chromium printing (`E/services/articlePdf.ts:25`) | Native Rust, subject to trial |
| App screenshots | Electron capture (`E/mcp/screenshot.ts:89`) | Native Rust, subject to trial |
| Agents, trackers, Telegram research | Pi, a TypeScript runtime (`docs/agents.md:7`, `apps/desktop/package.json:199-200`) | Keep Pi as a helper program |
| Charts | The JavaScript library `lightweight-charts`, referenced in 18 files under `S/` | Native Rust, subject to trial |
| Yahoo data | The JavaScript library `yahoo-finance2` (`E/services/yahoo/workerClient.ts:12-22`) | Helper first; native Rust after outputs match |
| PDF reading, Parquet data files, cloud sync, MCP | `pdfjs-dist`, `hyparquet`, `convex`, MCP SDK (`apps/desktop/package.json:201-218`) | Native Rust if the trial passes; otherwise a helper |
| Game controller navigation | Browser gamepad support (`README.md:235-246`, `S/input/controllerNavigation.ts:104-114`) | Native Rust, subject to trial |

* **Reported:** web views built on the `wry` library embed in GPUI on Linux only under X11 and fail on native Wayland, the other Linux display system ([report 1](https://github.com/wess/guise/issues/6), [report 2](https://github.com/Fledge-Software/Syrinx-app/issues/209)). An official [Convex Rust client](https://docs.rs/crate/convex/latest) exists; whether it covers this app's sign-in and session renewal is untested.
* **Inference:** the development machine uses X11, so a Wayland failure would not appear there. System web views differ between platforms, so request blocking, text extraction and capture may need to be rebuilt. A Rust process plus a web view plus a Node helper reduces the possible resource saving.
* **Needed:** one list of every page, background job, setting, tool and operating-system integration, each marked native Rust, retained helper or awaiting an author decision, with a pass test. Build the list from the 67 entries of `TABS` (`E/shared/contract.ts`), the MCP tool catalog, `btd` commands and flags, Telegram commands, background jobs, settings and operating-system integrations.

#### B6. Lower memory and faster startup conflict with a binding startup rule

*Lenses: all seven.*

* **Verified:** every implemented page must begin loading at startup, and first loads must not wait for a tab to be selected (`AGENTS.md:63-64`). All startup data stays in memory for the session (`docs/performance.md:37-41`). Page views kept in memory are already limited to 3 heavy and 8 light (`S/components/chrome/PageCache.tsx:22-26`). **Inference:** releasing more page views alone would save little.
* The author agreed that not every page needs to stay in memory. The author has not agreed to stop loading pages at startup.
* **Needed:** three separate decisions: what is fetched at launch, what stays in memory, and how fast a page must open. State whether reading a page from disk on first visit counts as a first-visit load. The current rule applies until the author changes it. Each cached data type needs an age limit and a rule for when fetching again makes no sense.
* **Proposed (not approved):** fetch every page at launch and save it to disk. Keep in memory only the pages in use. Count a page read from disk as ready if it appears within a time limit the author sets. The Rust branch's startup rule would need this wording. Startup network requests do not fall.

#### B7. The Lean work has no scope, number type or link to running code

*Lenses: all seven.*

All money, price and share values are floating-point numbers (`E/shared/contract.ts:94-111`, `E/services/portfolioStore.ts:54-55`). The proposed rules are not confirmed by the author, and current behaviour differs from them as follows.

| Proposed rule | Verified current behaviour |
| --- | --- |
| Old data is never shown as current | Closing data is reused until the next market open (`README.md:446-453`). One perpetual price path records this computer's receipt time as the price time (`E/services/hyperliquidEquities.ts:358`). The price record has an optional time and no stale marker (`E/shared/contract.ts:94-111`). |
| Missing data is never shown as zero | Daily change is 0 when there is no previous close (`E/services/yahoo/quotes.ts:55-65`). Missing option bid, ask, volume, open interest and volatility can become 0 (`yahoo/optionsPage.ts:84-89`, `options.ts:47-49`, `optionQuotes.ts:60-62`). Currency conversion returns 0 without a rate, and callers must mark the result unavailable themselves (`E/shared/financeMath.ts:44-58,104-106,320`). |
| Price sources are never mixed | Portfolio values use perpetual contract marks (prices of derivative contracts, not exchange stock prices), with Yahoo fallback per symbol (`README.md:411-425`). One total can combine both. |
| Currencies are never mixed | A quote with no currency is accepted as US dollars (`E/shared/portfolioMath.ts:43-46`). Price history defaults a missing currency to US dollars (`E/services/yahoo/series.ts:126,176`). |
| Portfolio totals are correct | The Portfolio total leaves out options (`E/shared/portfolioMath.ts:249-263`), while Personal Finance includes them (`E/shared/financeMath.ts:235,310-313`). Negative brokerage cash counts as 0 (`portfolioMath.ts:253`, `financeMath.ts:174`). Incomplete totals are shown as numbers labelled "Known total" or "Known subtotal" (`S/components/portfolio/SummaryBar.tsx:38`, `S/components/finance/TotalsPanel.tsx:93`). |

* Lean cannot tell whether a received price is true. Runtime checks for received values are proposed and not confirmed.
* A proof about a separate Lean model says nothing certain about Rust code unless the two are connected.
* **Reported:** Aeneas, which translates Rust into Lean, has [incomplete floating-point support](https://github.com/OnixResearch/noble-lang/issues/92).

| Link between Lean and the app | Guarantee and trade-off |
| --- | --- |
| Translate a small Rust module with Aeneas and prove it | Proof is tied to the Rust source through the translator. Limits the Rust that can be used; translator gaps are a risk. |
| Write the functions in Lean and call them from Rust | Proof covers the Lean functions that run. Adds a second language to the build and the running app (inference). |
| Write a Lean model and compare both on many generated inputs | Easier to set up. Agreement between model and Rust is tested, not proved. |
| Rust tests only | Least setup. Does not meet the stated use of Lean. |

**Needed:** for each rule, state its exact meaning, the calculations covered, what the screen shows on violation, and whether it is proved, tested or checked at run time. Choose floating-point, exact decimal or scaled whole numbers, with rounding and a tested conversion of stored values. Decide for each row above whether to keep or change today's behaviour. Warnings must stay within the existing content area (`AGENTS.md:82-85`).

**Proposed rules (not approved).** A proof covers the stated rule, not whether a received value is true.

| Rule | Meaning | Check |
| --- | --- | --- |
| Old data is not shown as current | Each price carries its source time. Past a limit for its type it is marked old. A closing price is labelled as a close. | Lean proof of labelling; run-time check of times |
| Missing is not zero | Unknown is a separate value. A result that needs it is unknown or marked incomplete. | Lean proof |
| Sources are not mixed silently | A price history uses one source. For a total, the author chooses: list the sources, or show it as incomplete. | Lean proof; screen test |
| Currencies are not mixed | Only like currencies are added. Conversion needs a rate with a time. A missing currency is unknown. | Lean proof |
| Totals are correct | A total equals its listed parts under a written rule for options, cash and debt. | Lean proof |

* **Numbers:** scaled whole numbers for money and shares, with written rounding rules. Statistical estimates stay floating-point and are tested, not proved.
* **Link to code:** trial Aeneas on a small Rust module. If it fails, compare a Lean model with the Rust code on generated inputs and label the result tested, not proved.

### Major

#### M1. Likely causes of data problems are in request and refresh design

*Lenses: all seven. The behaviour is verified; the link to the author's failures is inference.*

* One "too many requests" reply halves the Yahoo rate and pauses all Yahoo requests for 20 seconds, including those for the page on screen (`E/services/yahoo/rateGate.ts:217-224,290-297`).
* Retries are stacked: up to 3 attempts per request (`yahoo/client.ts:38-45`, `E/shared/dataRetry.ts:30`) inside up to 2 per startup task (`S/api/startupScheduler.ts:118-121`), so a temporary error can be tried up to 6 times. Incomplete or failed pages then retry every 60 seconds (`S/api/startupHealth.ts:59-65`).
* One request that exceeds 90 seconds stops the Yahoo background thread and fails every request waiting on it (`E/services/yahoo/workerClient.ts:48-57,85-91`).
* A quote batch is marked partial if any symbol fails or a sector label is missing (`E/services/provider.ts:728-753`). Startup loads and retained refreshes reject a partial result when the earlier one was usable (`S/api/snapshotResult.ts:24-34`, `S/api/warmQueue.ts:140`). Inference: new good prices in that batch are discarded on those paths. The on-screen quote refresh does not use this rule (`S/api/queries.ts:47-60`).
* Outside providers have refused or timed out before (`docs/maintenance/2026-10-07.md:243-246`). Rust does not change provider limits.
* **Inference:** replacing `yahoo-finance2` means rebuilding its session and response handling, which can add new failures.
* **Needed:** record real symptoms (page, symbol, time) and classify each as app fault, provider limit, parsing, cache or display. Retry in one layer. Keep or replace values per symbol. Set pass tests only for faults the app can control.
* **Proposed requirements for the Rust data program (not approved):** one layer decides retries; each value is kept or replaced separately; part of the request allowance is reserved for the page on screen; Settings records each failure's page, symbol, time and cause.

#### M2. "Phone pairing" is undefined, and likely failures are in connection logic

*Lenses: all seven; one rated the missing definition a Blocker.*

* **Verified:** the documented connection has no pairing step. The computer accepts devices on the same Tailscale account (`docs/mobile-access.md:19-47`). Probes assert that a pairing code and its commands are absent (`apps/desktop/scripts/probe-readiness-ui.ts:494`, `probe-security.ts:116-119`).
* **Verified chain:** the computer checks Tailscale every 15 seconds with a 4 second limit (`E/services/mobileHost.ts:45`, `mobileTailscale.ts:36`). One failed check clears the connection details (`mobileTailscale.ts:87-103`, `mobileHost.ts:28-33`), drops pending results and closes live update streams (`mobileHttp.ts:340-345`). Requests are then refused until a check succeeds (`mobileHttp.ts:155-180`).
* **Inference from browser standards:** a live update stream that reconnects during this gap and is refused stays closed. The phone creates it once and never replaces it (`S/mobile/client.ts:129-143`), so updates would stop until the page is reloaded.
* **Verified:** one failed result check fails the whole request (`S/mobile/client.ts:54-63`). The computer deletes a result after sending it once, or 120 seconds after it completes (`mobileHttp.ts:191-192,272`).
* **Verified:** a failure to start the direct link is discarded (`mobileHttp.ts:336-339`). A failure to start the main phone server is not retried on a timer (`mobileHost.ts:37-52`). A search of the `mobile*.ts` service files found no diagnostic log calls.
* **Verified:** the phone plans nearly the full startup load (`S/api/prefetch.ts:1237-1243`). The direct link limits background requests to 3, or 5 for the open page (`S/mobile/client.ts:12-23`); the HTTPS link has no such limit (`:69`). The computer refuses work above 512 pending items (`mobileHttp.ts:252,258`).
* **Inference:** no retry identifier was found in the phone edit path (`E/shared/createApi.ts:74`, `mobileRoutes.ts:44-64`), so an edit with a lost reply could be repeated. A search under `E/` found no use of Electron's sleep blocker, so a sleeping computer would likely cut access. The retry rules do not include Safari's usual "Load failed" message (`E/shared/dataRetry.ts:13`).
* **Needed:** the author states what fails and what connecting should look like, including whether any hosted service is wanted. Log each rejection and disconnect without private values. Reproduce failures with tests.
* **Proposed requirements for the Rust phone service (not approved):**
  * A single failed Tailscale check does not disconnect; the author sets the grace period. A confirmed identity change disconnects at once. A removed device may keep access during the grace period.
  * The phone creates a new live update stream after one closes.
  * Results are kept until the phone confirms receipt or a time limit passes.
  * Each edit carries an identifier so a repeat is applied once.
  * Each rejection and disconnect is recorded without private values.
  * Behaviour while the computer sleeps is stated.

#### M3. Branch, updater and launcher rules can strand or replace an installation

*Lenses: design, codebase-details, comprehension, implementation-readiness, structural.*

* **Verified:** the updater accepts only a checkout on `main` and fast-forwards from the published `main` (`scripts/update.cjs:6-7,37-39,78`).
* **Inference:** if Rust reaches `main`, an Electron installation can update into it without moving records. If Electron moves to another branch, it stops receiving updates. Because the Electron build is not to be changed, keeping Rust off `main` until the switch avoids both.
* **Verified:** only two double-click launchers are allowed and each change must update them (`AGENTS.md:73`). The written parity rule names Windows and Linux, not macOS (`CLAUDE.md:67-68`). macOS starts from a shell script (`README.md:158-162`).
* **Proposed (not approved):** `main` holds Electron and `Budget-Terminal-2.0-Rust` holds the rebuild. Rust does not merge into `main` before Stage 5. Tag the last Electron version then. An Electron installation that updates afterwards receives Rust, so the data import must run on first Rust start.
* **Needed:** choose between building from source and prebuilt programs, define each `btd` command and flag, and add macOS to the launcher parity rule.

#### M4. Parity has a moving target and no way to prove it

*Lenses: all seven.*

* Supplied repository figures: about 119,000 lines under `apps/desktop/src` and `apps/desktop/electron` including CSS, about 42,000 lines of scripts, about 66 page component files, and 243 commits since 2026-08-23, 169 of them in the last 60 days. Line counts are not an effort estimate.
* Whether features will keep landing in Electron is unknown.
* **Verified:** more than 100 script files import the TypeScript app modules directly, so they will not test Rust unchanged. One broad interface check is documented as failing (`docs/performance.md:110-112`). The last efficiency report counted 94 MCP tools (`docs/efficiency-results.md:70`).
* **Needed:** decide on a feature freeze or a porting list that grows with each Electron change. Record sample inputs, provider replies and expected outputs, using public or made-up data, that both apps must pass. Mark known defects "fix" or "keep".
* **Proposed (not approved):** the B5 feature list is the porting list. A feature added to `main` later is added to it before Stage 5. Comparison inputs use public or made-up data and run without changing Electron source. Each known Electron defect is marked fix or keep for Rust.

#### M5. GPUI and the target platforms are untested for this app

*Lenses: all seven. Becomes a Blocker if a trial fails.*

* **Reported:** GPUI is below version 1.0, with 0.2.2 from October 2025 given as the latest official release ([issue](https://github.com/zed-industries/zed/issues/66275)). A February 2026 pause in outside-facing work was reported ([discussion](https://news.ycombinator.com/item?id=47003569)), and a later report says GPUI is moving to its own repository with a release planned ([article](https://alphasignal.ai/news/zed-breaks-gpui-out-of-its-editor-monorepo-into-a-standalone-rust-package)).
* No `cargo`, `rustc`, `lake` or `lean` command was found on the development machine's PATH. That machine runs Ubuntu 26.04 with XFCE on X11. The Mac is a future purchase. Access to a Windows test machine is not stated.
* **Needed:** pin one GPUI version. Trial charts with zoom and drawings, large tables, text editing and selection, formatted text, screenshots of hidden windows, web content, controller input, notifications and key storage. Mark macOS unverified until tested on a Mac. An automated build does not prove screen behaviour.
* **Proposed pass conditions (not approved):** record the GPUI version or revision. Before each trial, write the user actions it must support and its time and memory limits.

| Trial | Must show |
| --- | --- |
| Charts | Zoom, pan, drawings and live updates |
| Large tables | Scrolling, sorting and editing |
| Text | Entry, selection, copying and formatted text |
| Screenshots | Capture of visible and hidden pages |
| Web content | The accepted Browser choice on Linux X11, Linux Wayland and Windows |
| Integrations | Controller input, notifications and key storage |

#### M6. Repository rules and outside interfaces assume TypeScript and Electron

*Lenses: zoom-out, comprehension, implementation-readiness, structural.*

* **Verified:** the rules name Electron and React, the `window.api` boundary, a CSS file as the colour source and TypeScript build steps for MCP (`AGENTS.md:4,28,33,77-80`).
* **Needed:** write rules for the Rust branch before coding. State which carry over unchanged (colours, page layout, Focus page independence, no status banners, MCP sync, privacy checks, launcher parity) and which need new technical wording. State whether MCP tool names, schemas and permissions, `btd` commands, Telegram commands and shortcuts stay the same.

### Nits

* **N1.** `docs/performance.md:18-28` lists older cache budgets. The code (`E/shared/freshness.ts`) matches `docs/user-guide.md`: 256 MiB of page snapshots kept for 30 days, 2,048 MiB of market data and 512 MiB of images. Use the code values in any target.
* **N2.** A comment says background Yahoo requests start once a second (`S/api/warmQueue.ts:11-12`); the setting is 3 (`E/services/yahoo/rateGate.ts:47`).
* **N3.** `docs/local-mcp.md:43,131-140` still describes Codex model selection and workspace ownership approval, which `docs/agents.md:7` and `docs/convex-sync.md:114` say were replaced or removed. Existing documents cannot serve alone as the feature specification.
* **N4.** The README counts 67 implemented pages (`README.md:358`) against about 66 page component files. Count parity from one named list.
* **N5.** The Rust app uses its own data folder and leaves `BudgetTerminalElectron` unchanged. Extend privacy checks to Rust test files, logs and exports.
* **N6.** Launch at sign-in covers Windows and Linux (`E/services/launchOnStartup.ts:22`). Decide whether macOS needs it.

### Conflicting requirements

| Conflict | Suggested resolution | Secondary trade-offs |
| --- | --- | --- |
| Fewer resources against keeping the embedded browser, YouTube and PDF export | Run a browser engine only while one of these is in use, in its own process, then close it. | Slower first use; peak memory with it open may not fall; a separate window would change behaviour; startup warming of Browser (`docs/browser.md:49`) would need approval to change. |
| Fewer resources against keeping the TypeScript agent runtime | Run Pi in a helper process started when needed. Move Telegram polling and tracker timing to Rust. | Messages between processes can fail; Node must be shipped on three platforms; first reply is slower. |
| GPUI against the phone web interface | Decided: React stays for the phone. Share one Rust data program between both sets of screens. See B2. | Double screen work and drift. |
| "Other languages only where needed" against an undefined "needed" | List every non-Rust part with its reason: phone interface, agent helper, Convex server functions, Lean, launcher scripts, and any retained data library. | Each retained part adds build tools and affects resource targets. |
| Faster startup and less memory against loading every page at startup | Fetch every page to disk at launch, hold only pages in use in memory, and show saved content first. | Disk reads on page change; saved data may be old; network load is unchanged; needs a time limit and approved rule wording. |
| Always running the newest build against fast opening | Build during update or when source changes, then start the existing program. | A wrong change check runs old code; the rule in `CLAUDE.md:68` needs approval to change. |
| Fewer data problems against rewriting data code | Move one provider at a time and compare both versions on recorded replies. Keep `yahoo-finance2` as a helper until Rust matches. | Helper memory; recordings go out of date. |
| A responsive visible page against provider blocking | Reserve a share of requests for the page on screen. | If the provider blocks the whole connection, extra requests also fail and may lengthen the block. |
| Strict phone access against a stable connection | Allow a short grace period when the check itself fails; cut access at once on a confirmed identity change. Keep results until receipt is confirmed. | A removed device may keep access during the grace period; more memory held. |
| Exact financial rules against today's behaviour | Carry price, currency, source and time as one value; keep "unknown" separate from zero; define "mixed" separately for a price series and a total. | More blank or incomplete values; results differ from Electron. |
| Keeping user data against leaving Electron unchanged | Rust reads Electron's files, imports into its own folder and leaves originals unchanged. | The reader depends on Chromium storage formats; records diverge after the switch; returning needs a reverse export; some credentials may need entering again. |
| Three platforms against available test machines | Build each automatically and state a verification level per platform. | Setup time; screens and key storage still need real devices. |

A staged move to Rust adds its own costs: data passed between processes must be converted to text and back, type definitions in two languages can drift, and memory may rise while both runtimes are present.

### Ideal end result

Items beyond the author's statements are reviewer proposals.

* One Rust program owns saved records, data rules and provider limits. Screens display its results.
* Opening the app runs no build tools when nothing has changed. Saved content appears with its age.
* Memory holds what is in use. Heavy engines cost nothing until used.
* One failed request affects one panel, and its cause is visible in Settings.
* The phone recovers from sleep, network change and desktop restart without a manual reload.
* A repeatable import shows that every record arrived, and the old data remains usable.
* Each guarantee is listed as proved, tested or checked at run time, with its assumptions.

## Goals vs. Non-Goals

* **In-Scope Goals:**
  * Run the desktop app natively on the GPU.
  * Use fewer resources and be faster, including at startup.
  * Keep everything: all features and all user data.
  * Rebuild in Rust with a GPUI desktop interface, using another language where it must be used. React may be kept for the phone interface.
  * Run on Windows, Linux and macOS, with a phone pairing service. The author will use an M2 MacBook Air in the future.
  * Have fewer problems with fetched data.
  * Make phone pairing more reliable.
  * Use Lean where no errors may be made, such as financial data and stock prices.
  * Allow pages to leave memory, with a cache for cases where fetching again makes no sense.
  * Keep the Electron app on another branch.
* **Out-of-Scope Non-Goals:**
  * Stated by the author: no fixes to the current Electron build.
  * Suggestion (reviewer): no Lean proofs for interface or network code.
  * Suggestion (reviewer): no Rust rewrite of Pi or of the Convex server functions.
  * Suggestion (reviewer): fetch the market cache again instead of migrating it; this does not apply to saved records.

## Alternatives Weighed

| Option | Technical benefit (inference) | Technical trade-off | Status |
| --- | --- | --- | --- |
| **A. Fix startup, data and pairing problems inside Electron first** | Smallest change. Addresses the double build, retry design, record loading and phone logic directly. | Chromium and Node memory overhead remains. No Rust or GPUI. | Rejected by author: do not fix the current Electron build |
| **B. Move only services and calculations to Rust; keep the React interface** | Gives Lean a Rust target. Desktop and phone screens are reused; one message list already serves desktop, phone and MCP (`CLAUDE.md:32-41`). | Desktop screens stay web pages. Two build systems and two sets of type definitions. | Rejected by author: the app is to run natively on the GPU (applied to this option from that statement) |
| **B, variant: Rust shell with the system's web view (for example Tauri)** | Removes the bundled Chromium while keeping React. | Not GPUI. Web engines differ by platform. Not investigated. | Rejected by author: the app is to run natively on the GPU (applied to this option from that statement) |
| **C. GPUI rebuild** | Native desktop interface. Any resource reduction is unmeasured and depends on how many web views and helpers remain. | Rewrites pages, charts and tests. B5 and M5 apply. | Chosen by author |
| **C, order: Rust data program first, then GPUI screens** | Data and record behaviour can be compared before screens are rewritten. | Screens arrive later. | Not yet decided |
| **Drop features that have no Rust path** | Less work and fewer helpers. | Loses features. | Rejected by author: everything must survive |
| **Start the new app with empty records** | No migration work. | Loses saved records. | Rejected by author: saved records must be kept |

Several lenses suggested fixes in Electron before the rebuild. The author has declined them. Inventive-catalyst suggests building the Rust data program ahead of any screens. All lenses place measurement or decisions before porting pages.

## Key Decisions & Staging for Next Steps

### Decisions the author has made

1. The app should use fewer resources and be faster.
2. Everything must survive. Another language is acceptable if it must be used.
3. Saved records must be kept.
4. The Electron app remains on another branch.
5. Targets are Windows, Linux and macOS, with a phone pairing service. The author is the only user for now.
6. Lean is to be used where no errors may be made.
7. Not every page needs to stay in memory, but a cache should exist.
8. Phone pairing must be more reliable.
9. The rebuild goes ahead so that the app runs natively on the GPU.
10. React may be kept for the phone interface.
11. User data must be kept.
12. The current Electron build is not to be fixed.

### Open questions

1. Which startup wait is slow, and what speed, memory and processor figures count as success?
2. Which data is wrong or missing, and on which pages?
3. What fails with the phone: first connection, reload, sleep and wake, or restart? Does "pairing" mean today's Tailscale links or something new?
4. May any page wait to load until opened, or may pages only leave memory? Does reading from disk count as ready?
5. Do API keys, sign-ins and browser logins count as user data, or may they be entered again? Must records made in Rust return to Electron on rollback?
6. Must Browser stay inside the app window, including on Linux Wayland? Which other non-Rust parts are acceptable?
7. Which Lean rules are required, which calculations do they cover (portfolio, finance, options, valuation, backtest, quant), and how should mixed or incomplete totals appear?
8. Will new features continue in Electron? When may Rust reach `main`?
9. May opening the app skip install and build when nothing changed, or use a prebuilt program?
10. Is a Windows test machine available? Must Wayland and Steam Deck work in the first release?
11. If a trial misses its limits, what changes: the feature, the library or the schedule?
12. Does Rust own the message definitions shared with the phone page, and how is agreement between the two interfaces tested?

### Proposed stages

Stages and gates are suggestions. Each gate must pass, or the author must record an accepted exception, before the next stage depends on it.

| Stage | Work | Measurable gate |
| --- | --- | --- |
| 0. Measure and list | Without changing the Electron build: time launcher, first window, first usable page and all pages ready; record memory across all processes, idle processor use, and requests, refusals and retries per provider as far as existing diagnostics show them. Note data and phone failures. List features and user data. | At least 5 cold and 5 warm runs recorded on a named machine; each measure has an author-set number; each reported failure has a page, time and symptom; every data item is marked migrate, enter again or discard. |
| 1. Trial the risks | Write the Rust branch rules and decide which outside interfaces stay the same. Install and pin Rust, GPUI and Lean versions. Trial the items in B5 and M5, the React phone page served by Rust, reading Electron user data from copies, and one Lean rule with its link to Rust. | Author approves the rules before Rust app code is written; each trial meets limits written beforehand on Linux X11, Linux Wayland and Windows, or has an accepted fallback; phone trial runs on real devices; macOS gaps listed; go or stop recorded. |
| 2. Rust core without screens | Stores, data import, cache, providers one at a time, calculations, Lean proofs. | Imported copies match counts and content fingerprints for each data type; damaged and newer-format test files stay byte-identical; recorded inputs give equal results or listed approved differences; sync text matches byte for byte; named Lean theorems build with no `sorry` (a placeholder for a missing proof) and no added axioms (unproved assumptions). |
| 3. Phone service | Rust phone server and React phone interface. | Tests for slow Tailscale check, sleep and wake, network change, desktop restart, lost reply and repeated edit pass on real iOS and Android devices. |
| 4. Screens | Port pages and desktop integrations to GPUI in groups. | Each group's feature-list items pass on Linux and Windows; MCP checks pass; resource measures meet the targets. |
| 5. Switch over | Trial on copied data, then change launchers and update path. | A trial of author-set length shows no data differences; return to Electron is rehearsed if required; macOS is released after testing on a Mac. |
