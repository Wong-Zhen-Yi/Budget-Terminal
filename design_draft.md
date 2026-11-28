# Budget Terminal 2.0: Rebuild in Rust with GPUI

*   **Author:** Wong Zhen Yi
*   **Status:** Draft
*   **Date:** 2026-11-28

--------------------------------------------------------------------------------

## Overview

Budget Terminal 2.0 is a desktop app for market research, portfolio tracking and
personal finance. It also serves a phone interface and offers tools to AI clients
through a local interface called MCP. Today it runs on Electron, a framework that
runs a web app inside a bundled browser engine, with screens written in React and
program logic written in TypeScript.

This design rebuilds the desktop app in Rust, with its screens drawn by GPUI, a
Rust library for native windows drawn on the graphics processor (GPU). React may
be kept for the phone interface. Other languages are used only where they must
be. Lean, a language and proof checker, is used for rules about financial data
and stock prices that must not be broken.

Every feature and all user data are to be kept. The Electron app stays on its own
branch and is not changed. The author is the only user for now, and targets
Windows, Linux and macOS, including an M2 MacBook Air that the author expects to
use later.

## The Problem

The author wants the app to run natively on the GPU, and reports four problems:

*   Startup is slow.
*   Fetched data often has problems.
*   The app should use fewer resources and be faster.
*   Phone pairing needs to be more reliable.

The proposed solution is the Rust and GPUI rebuild described above. A change of
language and interface library does not by itself solve all four problems.

### What is known

Nothing has been measured, and the author's data and phone failures have not been
described or reproduced. Reading the code found likely causes in the design of
the current app. Whether they cause what the author sees is not established.

| Area | Found in the current code | What it means for the rebuild |
| --- | --- | --- |
| Launch | The double-click launchers install, check and build the app before opening it, and their final step builds the desktop app a second time. | Launch time depends on this process as well as on the app. |
| Loading | Every page starts loading at launch. Yahoo requests are limited to 4 per second. | These waits remain in any language unless the amount of loading changes. |
| Data refresh | Retries happen in two layers, so one request can be tried up to six times. | Copying the same design would carry the behaviour over. |
| Phone | One failed check of Tailscale, the private network that links the phone to the computer, disconnects the phone. | The new app needs different connection rules. |

The current app does not turn GPU acceleration off, so Electron probably already
draws with the GPU where drivers allow. GPUI removes the browser engine and web
page layout from desktop drawing. The effect on speed and memory is unmeasured.

## Goals

The current app is the reference for every comparison. Figures marked open are
listed under Open Questions. A goal with an open figure cannot be tested until
that figure is set.

1.  **Native desktop interface.** GPUI draws the desktop screens. Web pages shown
    by the Browser and YouTube pages are rendered by a bundled Chromium engine and
    drawn inside the app window. Whether any other part uses that engine is open.
2.  **Faster and lighter.** The new app starts faster and uses less memory and
    processor time than the Electron app, measured on the same machine with the
    same data. The required amounts are open.
3.  **All features.** Every feature of the Electron app works in the new app,
    checked against a written feature list with a pass test for each item.
4.  **All user data.** User data moves to the new app with matching item counts
    and contents. The move does not write to Electron's data.
5.  **Three platforms.** The app runs on Windows, Linux and macOS, including
    Apple silicon. A platform counts as verified only after testing on it.
6.  **Fewer data problems.** Each reported data failure that the app can control
    has a test that reproduces it and passes in the new app. The failures are
    open.
7.  **Reliable phone pairing.** Each reported pairing failure that the app can
    control has a test that reproduces it and passes in the new app. The failures
    are open.
8.  **Checked financial rules.** Rules about financial data and stock prices are
    written down and checked with Lean. Each rule states whether it is proved
    about the code that runs, tested, or checked while the app runs. The rules
    are open.
9.  **Memory and cache.** Pages not in use can leave memory. Saved data is reused
    when fetching it again would add nothing.
10. **Electron preserved.** The Electron app remains available on its own branch.
11. **Repository rules kept.** The new app keeps the locked colour scheme,
    one-window page layout, independent Focus page designs, the ban on loading
    status banners, MCP kept in step with the app, no private data in the public
    repository, and equal behaviour on Windows and Linux
    ([AGENTS.md](./AGENTS.md), [CLAUDE.md](./CLAUDE.md)). No exception is made
    for Linux Wayland. The startup loading rule changes as described under
    Startup loading.

## Non-Goals

*   Fixing or changing the current Electron build.
*   Building a GPUI interface for phones. React may be kept for the phone.
*   Guaranteeing that a value received from a data provider is true. Proofs and
    run-time checks cannot establish this.

## Open Questions

Text marked **Proposal** has not been approved.

*   **Q1. Targets:** How much faster and lighter must the app be, and which
    startup wait matters most? **Proposal:** until set, no slower to start, less
    memory, and no more idle processor time than Electron.
*   **Q2. Data failures:** Which data is wrong or missing, and on which pages?
*   **Q3. Phone failures:** What fails: first connection, reload, sleep and wake,
    or restart? Does "pairing" mean today's Tailscale links or something new?
*   **Q5. Sign-ins:** Must API keys, model sign-ins and browser logins move, or
    may they be entered again?
*   **Q8. Lean scope and numbers:** Which rules and calculations are written in
    Lean? How many decimal places, what range and what rounding rule apply to
    each kind of value?
*   **Q9. Totals:** How should a total show mixed price sources, and how should
    it treat options and negative cash?
*   **Q10. Phone grace period:** How long may a connection stay open after a
    failed check? A removed device may keep access during that time.
*   **Q11. Branches:** Will new features continue in Electron, and when may Rust
    reach the `main` branch? **Proposal:** not before the final switch.
*   **Q13. Test machines:** Is a Windows test machine available? Must Linux
    Wayland and Steam Deck work in the first release?
*   **Q14. Failed trials:** If a trial misses its limits, what changes: the
    feature, the library or the schedule?
*   **Q16. Return to Electron:** Must data created in the Rust app be usable in
    Electron again?
*   **Q17. Small video window:** How does the YouTube picture-in-picture window
    stay on top and keep its position on native Linux Wayland?
*   **Q18. Video formats:** Prebuilt Chromium Embedded Framework (CEF) packages
    are reported to omit the H.264 and AAC formats. Are those formats needed, and
    if so, is building and distributing a custom package acceptable?
*   **Q19. PDF export:** Does article PDF export use the bundled Chromium engine
    or Rust code?

--------------------------------------------------------------------------------

## Critical User Journeys (CUJs)

### CUJ 1: Open the app

*   **Given:** user data is imported, saved page results are on disk and nothing
    has changed since the last build.
*   **When:** the user starts the double-click launcher.
*   **Then:** the app opens without building, pages show saved results, and every
    page is fetched in the background. Settings shows progress and failures.

### CUJ 2: Move data from Electron

*   **Given:** Electron holds user data and is closed.
*   **When:** the Rust app imports it.
*   **Then:** a dated copy exists, item counts are shown, any unreadable item is
    reported, and Electron's data is unchanged.

### CUJ 3: Use the phone

*   **Given:** the desktop app is running and the phone can reach it.
*   **When:** the user opens a chart on the phone and changes an indicator.
*   **Then:** the computer calculates the values, the phone displays them, and the
    desktop view does not change.

### CUJ 4: A data request fails

*   **Given:** saved results exist for a page.
*   **When:** a Yahoo request fails.
*   **Then:** only the Rust program decides whether to retry, saved results stay
    visible with their age, other panels keep working, and Settings records the
    failure.

### CUJ 5: Research in the Browser page

*   **Given:** the user has signed in to a website in the Browser page and agent
    access is on.
*   **When:** an agent reads that page.
*   **Then:** the page is shown inside the app window, the saved login still works
    and the agent receives the page content under the current permission rules.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

```text
  Computer
  +--------------------------------------------------------------------+
  |  Rust program                                                      |
  |    GPUI screens and charts <--> core: records, cache, providers    |
  |    compiled Lean functions      phone server      MCP link         |
  |    Chromium engine for Browser and YouTube (own helper processes)  |
  |        |  messages                                                 |
  |    TypeScript helper: Pi agent runtime, Yahoo library              |
  +--------------------------------------------------------------------+
        ^                                          ^
        |  Tailscale                               |  this computer
  Phone browser: React pages                  AI clients using MCP
```

### Components

| Component | Language | Replaces in the current code (under `apps/desktop/`) |
| --- | --- | --- |
| Desktop screens, page state and charts | Rust, GPUI | `src/pages`, `src/components`, `src/charts`, `src/stores` |
| Core: records, cache, providers, background jobs | Rust | `electron/services`, `electron/shared`, `electron/workers` |
| Selected financial rules | Lean | Selected calculations in `electron/shared` |
| Web content | Rust with CEF | `electron/services/browser.ts`, `electron/services/youtubePlayer.ts` |
| Phone server | Rust | `electron/services/mobile*.ts` |
| Phone pages | TypeScript, React | The phone use of `src/` |
| Helper | TypeScript | The Pi agent services and Yahoo library calls |
| MCP connection | Rust, subject to trial | `mcp/`, `electron/mcp` |
| Cloud server functions | TypeScript | `convex/` is kept |

### Interface changes

*   Calls from screens to services over Electron's internal messaging become calls
    inside the Rust program.
*   Phone calls and live updates use the message definitions held in Rust.
*   MCP tool names, inputs, outputs and permissions stay as they are today.
*   `btd` commands and flags behave as they do today.

### Process structure

One Rust program holds the GPUI screens, saved data, control of data fetching,
the phone server, the MCP link and background jobs. A separate TypeScript helper
runs the parts described below. Closing the window behaves as it does today: the
app quits on Windows and Linux and keeps running on macOS.

*   Screens read data inside the Rust program, with no messages between programs.
*   Phone access, trackers and Telegram stop when the window is closed on Windows
    and Linux.
*   A crash of the Rust program stops every function.
*   Slow work must not run on the thread that draws the screens.

### TypeScript helper

A helper program runs the Pi agent runtime and the Yahoo data library. For Yahoo,
the Rust program chooses each request and handles pacing, retries and caching. The
helper performs one library request and returns the result. It does not retry on
its own.

```text
  GPUI screens
       |
  Rust program: saved data, cache, pacing, retries, phone server, MCP link
       |                                 |
  messages on this computer         other data providers
       |
  TypeScript helper: Pi agent runtime, Yahoo library --> Yahoo, AI providers
```

*   A JavaScript runtime must be available on all three platforms.
*   The Rust program restarts a stopped helper and reports each affected request
    as failed.
*   The Rust program and the helper must be the same version.

Risks:

*   One library request may cause extra network requests, such as session set-up,
    that the Rust program cannot count or pace. This needs measurement.
*   The helper's memory and processor use count against Goal 2.
*   Faults inside the retained library remain, which affects Goal 6.

### Startup loading and cache

At launch the app fetches every implemented page and saves the results to disk.
Only pages in use are held in memory. Opening another page reads its saved
results from disk, and that read counts as ready. The startup rule in
[AGENTS.md](./AGENTS.md) needs this wording on the Rust branch.

*   Progress and failures stay visible in Settings.
*   Saved data is reused until its freshness limit passes. The current app's
    limits are the starting values.
*   Background trackers and alerts fetch the data they need.

Risks:

*   Startup requests stay about the same as today. Provider limits will keep
    bounding the time until all pages are ready, whatever the language.
*   A disk read on first opening may feel slow. The time limit belongs to Q1.

### Data storage and import

The Rust app keeps user data in JSON files, using the current record formats where
possible. Data that Electron holds in browser storage, such as chart drawings and
valuation notes, moves into new JSON files. Market data cache lives in a separate
SQLite database, a database stored in a file. The old market cache is not moved;
it is fetched again.

```text
  Electron data folder and browser storage  (read only)
        |
  import: dated copy, read, check, report counts
        |
  Rust data folder:  JSON user records  +  SQLite market cache
```

*   The app writes only to its own data folder.
*   It does not import while Electron holds its data lock.
*   Before import it takes a dated copy of the Electron data folders and profile,
    and never overwrites that copy.
*   If an item cannot be read in full, or a value would be replaced by a default,
    import of that item stops. The app reports it and leaves the source unchanged.
*   Import shows item counts for each data type. Counts cannot reveal values that
    Electron had already reset.
*   A file that could not be read in full is never written over. New data is forced
    to disk before it replaces a file.
*   A dated copy is taken before an operation that changes several record files.
*   Development uses copies in temporary folders. Cloud sync is tested against a
    separate account or deployment until its text matches the current app byte for
    byte.

Risks:

*   Reading Electron's browser storage and protected files from Rust is untested.
*   A crash between related file writes can leave records out of step. Recovery
    rules are needed for each such operation.

### Checked financial rules

Selected financial rules and calculations are written in Lean, compiled, and
called by the Rust program. Proofs cover the Lean functions that run. The Rust
code that calls them is tested, not proved. Checks made while the app runs handle
received values.

*   A build fails if a required proof is missing or relies on an added assumption.
*   Tests cover the conversion of values between Rust and Lean.

Risks:

*   Building and running Lean code inside the app is untested on all three
    platforms. Its effect on speed and app size is unmeasured.
*   A proof does not show that a data provider's value is true.

### Desktop charts

The app draws desktop charts with its own GPUI chart code: candlestick, line, area
and histogram series, zoom, pan, price scales, drawing tools, indicators and live
updates. The phone keeps the current web chart library and draws values sent by
the computer.

*   Saved chart drawings import and display as before.
*   Desktop and phone charts receive indicator values from the same calculations.

Risks:

*   Matching the current chart behaviour is a large piece of work, and GPUI chart
    speed is untested.
*   Desktop and phone charts can drift apart in appearance or behaviour.

### Phone interface

The phone's browser runs a phone version of Budget Terminal, written in React. All
computations run on the computer. The Rust program streams results to the phone
and receives the user's actions. The phone page lays out and formats those results
and calculates no values of its own. Its navigation, chart view and scroll
position stay separate from the desktop window.

```text
  Phone browser: React pages (display and input)
        ^  results                |  actions
        |                         v
  Rust program on the computer: phone server, data, Lean and Rust calculations
```

*   The desktop app must be running, as it must today.
*   Screens that now calculate values in TypeScript change to request or receive
    those values.

Risks:

*   An interaction that needs a new value, such as changing a chart indicator or a
    projection input, waits for a round trip to the computer.
*   A result message that omits information leaves a phone screen incomplete.
*   Pairing, reconnection and grace-period behaviour are open (Q3 and Q10).

### Financial numbers

Financial calculations use whole numbers scaled to a fixed number of decimal
places for each kind of value. Statistical estimates such as volatility stay in
floating-point, a binary approximation of decimals.

Saved values are kept as written until the user edits them. A calculation uses a
rounded fixed-place copy. The rounded form is stored only for a value the user
edits.

*   Saving a file writes every unedited number with its original text.
*   Records are read in the current format, and cloud sync text matches the current
    app.

Risks:

*   A total can differ from what the saved values appear to add up to, and from
    the total Electron shows.
*   A value outside its range or places needs a defined result.

### Other libraries

PDF reading, Parquet data files, the cloud sync client and the MCP connection are
each trialled in Rust first. A part moves to the TypeScript helper only if its
Rust trial fails. Cloud server functions in `apps/desktop/convex/` stay in
TypeScript and run on the Convex service.

*   Each trial has pass conditions written before it starts.
*   A part moved to the helper keeps the saved-number rule and the current
    permission controls.

Risks:

*   The final split between Rust and the helper is unknown until the trials end.
*   Moving the MCP connection or cloud sync to the helper would also change the
    process structure above and increase messages between the programs.

### Messages between programs

Rust holds the definitions of every message exchanged with the phone page and the
TypeScript helper. The build generates TypeScript types and message checks from
them. The Rust program rejects a message that fails its check.

*   Generated files are not edited by hand.
*   The phone page and helper builds depend on Rust generation.
*   A rule the generator cannot express needs a separate check and test.

### Launching and updating

The launcher checks whether source or dependency versions changed since the last
build. If they did, it installs, builds and verifies, then opens the app. If
nothing changed, it opens the last build.

*   The Rust branch needs new wording for the launch rule in
    [CLAUDE.md](./CLAUDE.md), which now requires every launch to install, check,
    build and verify.
*   Windows and Linux behave the same.
*   Tests cover the change check, including changed source, changed dependencies, a
    failed build and an unchanged launch.

Risks:

*   A change the check misses opens old code.
*   A launch after a change waits for the Rust, Lean and TypeScript build. Build
    time is unmeasured.
*   The computer needs the build tools.

### Web content

A bundled Chromium engine renders web pages for the Browser and YouTube pages into
images, and GPUI draws them inside the window. CEF, a library for embedding
Chromium in other programs, is the candidate and has not been trialled. The engine
runs its own helper processes.

The result must keep what these pages do today: saved logins in a separate
profile, sandboxed pages, agent reading and capture, mouse, keyboard and text
entry, video playback, and picture-in-picture.

Risks:

*   Early community adapters for GPUI were found for macOS
    ([gpui-cef](https://github.com/bokuweb/gpui-cef)) and Windows
    ([cef-rs-component](https://github.com/GrenAnHao/cef-rs-component)). No
    working Linux example was found. These reports are not verified.
*   Memory use while web content is open may stop Goal 2 from being met.
*   Prebuilt packages are reported to omit H.264 and AAC
    ([report](https://github.com/lxorb/orden/issues/2587)). See Q18.

--------------------------------------------------------------------------------

*Drafted with EGM*
