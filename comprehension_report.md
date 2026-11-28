## What this proposes

Budget Terminal 2.0, a desktop app for market research, portfolio tracking and personal finance, is to be rebuilt from Electron/React/TypeScript into a single Rust program with GPUI-drawn desktop screens, some financial rules written in Lean, a bundled Chromium engine (CEF candidate) for the Browser and YouTube pages, and a TypeScript helper for the Pi agent runtime and the Yahoo library. The phone keeps React pages that only display results and send actions, while all calculation happens on the computer. Every feature and all user data are to be kept, with data copied into a new Rust data folder (JSON records plus a SQLite market cache) without writing to Electron's data, and the Electron app preserved on its own branch. The motivations are native GPU drawing, faster startup, lower resource use, fewer data problems and more reliable phone pairing, although the document says nothing has been measured and several targets and failures are still open.

## How the existing system works, per this document

Electron runs a web app in a bundled browser engine, with React screens and TypeScript logic under `apps/desktop/`, and uses internal messaging between screens and services. Its double-click launchers install, check and build before opening (building the desktop app twice), every page starts loading at launch, Yahoo requests are limited to 4 per second, retries in two layers allow up to six attempts, and one failed Tailscale check disconnects the phone. The app quits on window close on Windows and Linux but keeps running on macOS, stores user data in a data folder and browser storage protected by a data lock, has MCP tools and `btd` commands, and syncs to cloud functions in `convex/`. GPU acceleration is not turned off today.

## Findings

### 1. Major: `btd` is never defined
- **Scope:** "Interface changes", line 219.
- **Rationale:** "`btd` commands and flags behave as they do today" is the only mention. A new reader cannot tell whether this is a CLI, a developer script or a shipped tool. It also has no row in the Components table and no place in either process diagram, so I cannot tell which language or process implements it in the rebuild, or how it reaches the running app.

### 2. Major: Pi agent runtime and "agents" are not explained
- **Scope:** lines 192, 209, 234-249, CUJ 5 (lines 172-178).
- **Rationale:** "Pi agent runtime" has no definition or link, and the document does not say what user feature it powers or why it must stay in TypeScript. CUJ 5 refers to "agent access", "an agent" and "current permission rules" without saying whether this means the in-app Pi agent, external AI clients over MCP, or both. It also does not say how an agent in the helper reaches the page held by the Rust program and CEF.

### 3. Major: Several existing features are named but never described
- **Scope:** "trackers and Telegram" (line 229), "Background trackers and alerts" (line 273), "Focus page designs" (line 89), "cloud sync" (lines 308, 387, 398, 411), "sign-ins" (Q5).
- **Rationale:** A new reader does not know what a tracker is, what Telegram is used for, or what cloud sync synchronizes. Cloud sync matters to the design because it carries a byte-for-byte text requirement (lines 308-310, 387-388) with no reason given. "Cloud sync text" does not say what text is meant (a serialized record payload?). Convex is called a "service" with no link and no stated relation to cloud sync, so the reader has to guess that "Cloud server functions" are the sync backend.

### 4. Major: The feature list that Goal 3 depends on has no owner, location or plan
- **Scope:** Goal 3 (lines 69-70).
- **Rationale:** "Every feature ... checked against a written feature list with a pass test for each item" does not say whether the list exists, where it is, or when it will be written. The document gives no inventory of pages. It mentions Browser, YouTube, Focus and Settings only in passing. The scope of "all features" cannot be understood from this document. Unlike the other open items, it is not listed under Open Questions.

### 5. Major: Goal 6, 7 and 8 "open" items do not all lead to an open question
- **Scope:** line 59-61 against lines 63-65, 75-84 and 103-136.
- **Rationale:** Line 60 says figures marked open are listed under Open Questions. Goal 1 says "Whether any other part uses that engine is open", but no question covers this generally. Q19 covers only PDF export, and it is unclear whether that is the whole of the matter. The reader also has to match goals to questions by guesswork because the goals carry no Q numbers (for example Goal 8 "The rules are open" corresponds to Q8).

### 6. Major: Startup loading, "pages in use" and freshness do not connect
- **Scope:** CUJ 1 (lines 144-148), Goal 9 (lines 85-86), "Startup loading and cache" (lines 263-279), the table row "Loading" (line 49).
- **Rationale:**
  - CUJ 1 and line 265 say every page is fetched at launch. Line 271 says saved data is reused until its freshness limit passes. The reader cannot tell whether launch requests every page or only stale ones.
  - Line 277 says startup requests stay about the same, which suggests freshness reuse does not reduce launch traffic.
  - "Pages in use" is not defined (visible page, recently visited, pinned?), nor is when a page leaves memory.
  - "That read counts as ready" refers to a "startup rule in AGENTS.md" that is never stated, and "this wording" is ambiguous about which sentences become the new rule.
  - "Every implemented page" implies some pages are unimplemented, with no explanation.

### 7. Major: Phone server, Tailscale and "pairing" are not explained as a workflow
- **Scope:** table row "Phone" (line 51), Goal 7, CUJ 3, "Phone interface" (lines 350-374), Q3, Q10.
- **Rationale:** The document never describes how a phone pairs today: what the user does, what Tailscale must have installed or configured on both devices, what "today's Tailscale links" are, or what the "failed check" checks. "Grace period" and "removed device" (Q10) assume a device list and a periodic access check that are never introduced. CUJ 3's "the phone can reach it" skips all setup. "Connection rules" (line 51) are said to need changing, but no Component or Technical Plan section says what they become beyond "open".

### 8. Major: Saved-number rules are hard to follow and rest on unexplained concepts
- **Scope:** "Financial numbers" (lines 376-394), line 404, Q8, Q9.
- **Rationale:**
  - "Saved values are kept as written", "the rounded form is stored only for a value the user edits" and "every unedited number with its original text" do not say what happens to values the app itself computes, fetches or imports and then saves. These are neither user edits nor necessarily "unedited" existing text.
  - "The saved-number rule" (line 404) is never named as such. The reader must infer it refers to this section.
  - Q9's "mixed price sources", "options and negative cash" refer to totals behaviour that is nowhere described.
  - "A value outside its range or places needs a defined result" is a risk with no matching question, other than the loosely related Q8.

### 9. Major: Division of calculation between Rust, Lean and the UI is unclear
- **Scope:** Components table (line 205), "Checked financial rules" (lines 318-332), Goal 8.
- **Rationale:** The overview says Lean is used for "rules about financial data and stock prices that must not be broken", and the table says Lean replaces "Selected calculations". No example of a rule or calculation is given, so a new reader cannot picture what is proved. "Compiled Lean functions" called from Rust gives no mechanism or link, and Lean has no documentation link. "A required proof" and "an added assumption" are not defined (which proofs are required, and added relative to what).

### 10. Major: "MCP link" / "MCP connection" and its placement are vague
- **Scope:** lines 13, 189, 210, 218, 224, 398-412.
- **Rationale:** The same thing is called "a local interface called MCP", "MCP link" and "MCP connection", with no link to MCP documentation. The Components table says it replaces `mcp/` and `electron/mcp`, but the document does not say whether it is a separate process that AI clients launch or a server inside the Rust program. This affects the claim of "one Rust program" (line 223). "Subject to trial" has no stated pass conditions or fallback beyond the general rule under "Other libraries".

### 11. Major: Phone page message definitions and the helper's transport are left unexplained
- **Scope:** lines 215-217, 246, 413-421, 251-254.
- **Rationale:** "Messages on this computer" does not say what carries them. "A JavaScript runtime must be available on all three platforms" does not say whether it is bundled or user-installed. This is an unstated setup prerequisite, and so is "The computer needs the build tools" (line 441), where the tools are never listed (Rust, Lean, a JavaScript runtime, CEF packages?).

### 12. Major: Phased delivery, trials and the "final switch" are referenced but never introduced
- **Scope:** Q11 (line 124), Q14 (line 126), "Other libraries" (lines 396-411), line 445.
- **Rationale:** "The final switch", "a trial misses its limits" and "the first release" (Q13) assume a rollout sequence that the document never describes. A reader cannot tell what trials happen, in what order, which decisions wait on them, or what "switch" means for a user whose data may be in both apps (see Q16). Trials are listed for PDF, Parquet, cloud sync, MCP and CEF, but charts, Lean and browser-storage reading are called "untested" with no statement of whether they get trials too.

### 13. Nit: Unexplained tools and terms
- **Scope:** several.
- **Rationale:**
  - "Parquet data files" (line 398): the format is general knowledge, but what the app uses it for is not stated.
  - "Electron's data lock" (line 298) and "protected files" (line 314) are not described.
  - "Values that Electron had already reset" (lines 303-304) refers to a reset-to-default behaviour that is never explained in "What is known".
  - "Steam Deck" appears only in Q13, although the stated targets are Windows, Linux and macOS. Its relevance is not given.
  - "Dated copy of the Electron data folders and profile" (line 299): "profile" is undefined.

### 14. Nit: Question numbering has gaps
- **Scope:** Open Questions (lines 107-136).
- **Rationale:** Q4, Q6, Q7, Q12 and Q15 are absent with no explanation. A new reader will wonder whether content is missing or whether these were resolved, and where the answers went.

### 15. Nit: The stated link between solution and problems is incomplete
- **Scope:** "The Problem" (lines 37-55).
- **Rationale:** Line 37 says the rebuild "does not by itself solve all four problems" without saying which it does address. The table lists likely causes, but the "Data refresh" and "Phone" rows are not followed by a design in the Technical Plan that fully closes them. The retry change appears in CUJ 4 and the helper section. The phone connection rules do not appear. The "Launch" row's second build is addressed only implicitly by "Launching and updating".
