# Budget Terminal GPUI rebuild

The native preview lives in [apps/gpui](../apps/gpui/EGM.md). Use `btd -Gpui -Attached` with the repository's installed terminal command, or run `node scripts/launch.cjs --gpui --attached` from this checkout. The two double-click launchers also use the preview when their launch environment has `BUDGET_TERMINAL_GPUI=1`. Regular launches still build Electron and its MCP bundle. Keep using Electron for features that have yet to reach parity.

The preview requires Cargo, Rust 1.95 or newer, the workspace's installed Node dependencies for Yahoo, and the host's native build and display libraries. On Linux this includes a C toolchain, pkg-config, XKB development libraries, and a working Vulkan driver. Windows uses the MSVC Rust target, which requires the Visual C++ build tools. macOS uses the Apple Rust target and Xcode. GPUI Community Edition and its platform and controls packages are pinned at 0.3.0. The preview launcher verifies the executable after a successful locked build and reuses it when its recorded inputs and executable are unchanged. Remove `apps/gpui/target/launcher` to rebuild after changing external compiler or linker configuration.

## Data import

In Electron, export a backup from Settings. In the native app, open Settings and select that JSON with **Import backup**. The CLI also accepts `budget-terminal-gpui import-backup <file>`. It accepts the app's version 1 backup envelope and displays the portfolio records it can validate. The native app writes the original bytes as a private local archive, preserving the export date, original number spelling and fields that future ports may use. Identical imports are safe to retry. A conflicting archive or malformed portfolio is reported in Settings. Export files can contain private records and should stay outside the checkout.

The archive is deliberately independent of the live Electron profile. Data import for this milestone covers the Electron backup envelope. Browser and YouTube sessions, credentials, renderer-only state, Agents data and files referenced by records still need their own migration paths. Market cache can be fetched again when the Rust providers exist. No automatic reading of live Electron profiles is required to use the preview.

## Decisions from EGM review

- Pin the reference to Electron at `5e0e72962485ed8d42bfa53ee5783d9288e439c6`. Import read-only exports first and keep Electron as the fallback during porting. Bring later Electron changes into the parity inventory explicitly.
- Keep one Rust app process. Run blocking disk and network work off the UI thread. Start Pi, Yahoo and Chromium helper processes on demand and account for all of them in resource benchmarks. Preserve Yahoo's existing background limit of three library calls per second and foreground limit of four. Rust will own retries and record individual panel failures in Settings.
- Preload all implemented pages even when they're never visited. Reuse fresh snapshots and refresh stale or missing data during startup. A saved page counts as ready after it is available for display. Evict unused view entities, and use the existing 256 MiB page snapshot and 2,048 MiB market cache budgets as starting limits. Browser startup loads its local configuration and cached metadata. Launch Chromium when the user requests web content.
- Keep the React phone presentation, Pi and Yahoo libraries, Convex functions and current MCP contract. Check Rust-owned message versions and lengths before interpreting payloads. For phones, retain Tailscale identity checks, make confirmed revocation immediate, and trial a 15-second grace period only for verification timeout on an already authorized session. A new device needs a successful check. Resend a full snapshot after a version or sequence mismatch and deduplicate edits. The desktop and phone keep separate view state.
- Keep saved numbers in their original text. The initial Lean trial checks that both open and close fall within low and high using an already normalized unsigned tick scale. The theorem checks both acceptance and rejection. The Rust ABI test samples boundary values. Decimal scale, overflow behavior, currency conversion and totals policy still require provider and portfolio parity fixtures before calculations ship.
- Fixing Electron directly would address some startup and retry problems but would leave the desktop runtime unchanged. A Rust service with React or a system web view would reuse screens but would keep web layout in the main desktop interface. The branch continues the GPUI rebuild and uses the existing app to verify feature parity throughout.
- Evaluate existing GPUI chart components before implementing native series and interactions. Trial off-screen CEF on native Wayland as well as X11, Windows and macOS. A separate browser window can unblock experimentation. Embedded browser, video, protected sessions, permissions and picture-in-picture remain part of release parity.

## Work order and gates

| Stage | Checks before proceeding |
| --- | --- |
| Reference and baseline | Capture five cold and five warm runs per platform using the same demo records, provider fixtures and display backend. Record launcher start to first rendered and usable page, startup completion, p50 and worst sample, aggregate process RSS and CPU, and provider attempts. Provisional targets are at least 15% faster median warm startup and 20% lower settled RSS with Chromium closed, with CPU and all-page readiness time at or below Electron. Record real phone and provider failure examples before claiming improvements. |
| Platform and integration trials | Run native window, text input, keyboard navigation and shutdown on Linux X11, native Wayland, Windows and Apple silicon. Exercise CEF sandbox and media on those hosts. Trial Rust calls to Lean on all targets. Exercise the phone with both physical iOS and Android. A missed gate keeps the affected feature in Electron until a parity-preserving fallback passes. |
| Records and providers | Compare exported records by counts and content. Exercise malformed and newer snapshots, interrupted writes and re-import. Add the existing multi-file recovery journal contract before writable stores ship. Compare one provider at a time against recorded results and retry behavior, and confirm that stale or failed data does not move page layout. Compare serialized Convex payloads exactly before enabling sync. |
| Phone and MCP | Exercise version mismatch, denial, timeout and expiry, reconnect after sleep and restart, bounded messages, lost acknowledgement and duplicate edit. Compare MCP tools, schema and permissions, including tokens and approvals, and run the existing MCP probe before registering the Rust app. |
| Native pages and cutover | Port the reference registry in groups. For each page, compare key outputs with the same fixture, run its existing probe or equivalent, exercise navigation and startup readiness, then smoke-test real windows on target platforms. Rehearse migration using copies before changing the default launcher or registering a second client under the same app identity. |

The reference registry contains 67 implemented pages in `apps/desktop/electron/shared/contract.ts`. Six routes have native implementations in progress.

| Route | Available in the preview | Still needed for parity |
| --- | --- | --- |
| Portfolio | Saved holdings, cash and margin values, and handoff from a holding to Charts. | Live marks, portfolio edits, options, weights, aggregates and analytics. |
| Personal Finance | Adds, edits and removes cash, debt and recurring bills, edits the net worth goal, and obscures sensitive values. | Currency conversions, investment marks, totals and progress charts. |
| Charts | Yahoo daily or weekly history, candle/line/area modes, volume, SMA20, RSI14, pan, zoom, crosshair, historical replay, and saved horizontal levels and trend lines per ticker. | Intraday and streaming feeds, comparisons, multiple workspaces, independent series scales, the remaining drawing tools, and migration of Electron drawings. |
| Dictionary | Search and read 405 catalog entries, follow related terms, save bookmarks and recent terms, and copy formulas. | Chart pattern diagrams, article outlines and migration of Electron preferences. |
| Articles | Browses and searches archived articles, reads or edits local drafts and finished articles. | Article import and export, formatting and PDF parity. |
| Settings | Archive import, record counts and native startup data diagnostics. | Settings parity for accounts, device access, startup, notifications and all other controls. |

Chart startup requests SPY as soon as the desktop window opens. Rust validates the helper's versioned Yahoo reply and owns admission, retry, timeout and cache policy. Fresh chart snapshots are reused for 30 minutes. If a request fails, a valid saved snapshot up to 30 days old remains available, with its age and the failure in Settings. Yahoo session setup may perform extra network requests within a library call. The current measurements cover the chart slice only.

Finance changes are written atomically to a separate native finance file. An Electron import brings in the archived rows alongside any rows created in a new native profile. The imported goal is used unless a goal was explicitly edited locally. Unedited records keep their raw values, and the original backup remains available for verification. The preview also stores native article edits and Dictionary preferences in its private profile.

### Page parity inventory

Each row lists registry IDs and the fixture output or interaction to compare before retiring the Electron route. All rows also require the reference startup and first-visit checks.

| Page IDs | Required checks |
| --- | --- |
| `portfolio`, `personal-finance`, `dashboard`, `dashboard-2`, `dashboard-lite`, `cards` | Compare holdings and ledger edits, marks, totals, currency, allocations, custom baskets and persisted layout on empty and populated accounts. |
| `settings`, `dictionary` | Check every Settings action and permission, backup recovery, cache and startup diagnostics. Compare Dictionary aliases, saved terms, history, diagrams, outlines and clipboard. |
| `articles`, `agents`, `notifications` | Compare article editing, PDF and text export, agent streams and cancellation, tracker delivery, Telegram and read/unread persistence. |
| `browser`, `youtube` | Check navigation, input, sandbox, session retention, agent grants, playback and picture-in-picture position across restart. |
| `global`, `news`, `news-lite`, `calendar`, `pre-market`, `trading-volumes`, `beta`, `heatmap`, `up-down` | Compare market and event timestamps, map regions, feeds, session boundaries, replay, filters, volume and breadth on recorded payloads. |
| `stocks`, `stock-discovery`, `fundamentals`, `scorecard`, `defeatbeta`, `valuation`, `price`, `market-cap` | Compare symbol selection, statements and revisions, currency, screening, scoring and valuation outputs on the same dated inputs. |
| `charts`, `options`, `technical-screen`, `quant`, `projections`, `backtest` | Compare OHLC data and indicators, expiration chains, projected prices, replay, saved drawings, pan and zoom, and backtest outputs. |
| `etf`, `sp500`, `forex`, `crypto`, `bonds`, `money`, `macro`, `economic` | Compare composition, price sources, units, rates, calendars and independent timeframe controls. |
| `focus-dashboard`, `bitcoin`, `eth`, `bmnr`, `sofi`, `mu`, `googl`, `nvda`, `anthropic`, `amzn`, `avgo`, `homebuilders`, `semiconductors`, `vst`, `hood`, `pltr`, `hims`, `gold`, `oil` | Compare each page's headline metrics, sources and interactions. Preserve independent designs and check card-to-page navigation. |
| `ipo`, `institutions`, `polymarket`, `politics` | Compare dated offerings, filings, positions, market depth, probabilities and filters on captured fixtures. |

### Trial results

- Linux X11 in Xvfb exercised imported finance, goal editing and reopening, bookmarks, chart interactions, historical replay and ticker-scoped drawing persistence using generated records. A live SPY and AAPL probe verified the same market series could reopen from SQLite. A nested Weston session negotiated a native Wayland surface and attached rendered buffers with `DISPLAY` unset. Physical Wayland interaction and Windows/macOS tests remain open.
- The Electron chart and Dictionary probes passed. The Electron startup-only probe failed on the first Settings visit with `launchOnStartupStatus`. The reference's Settings component makes this request on mount. Carry that call into the Rust startup plan and keep it in the reference failure inventory.
- The Lean proof and Rust ABI checks passed on Linux. Cross-platform cutover, the performance baseline and the user's provider and phone failure reproductions remain open.

Keep Browser and phone permissions centralized and deny by default. For the browser trial, carry forward navigation address restrictions, separated profiles, sandboxing, user approval for agent reads and capture, and OS-backed secrets. Test revoked and missing grants without exposing page content. Treat Chromium security updates as a release requirement. For the helper, use inherited private pipes, timeouts, cancellation and separate Yahoo and Pi processes. For local archives, check ownership and access on each platform, avoid logging record contents or input paths, and use generated fixtures during development. Bind phone and MCP services only after their existing authentication and authorization tests have been ported.

## Verification

- `cargo test --locked --manifest-path apps/gpui/Cargo.toml` exercises catalog search, lossless records, provider validation, stale fallback and native chart interactions at the model level.
- `cargo build --locked --manifest-path apps/gpui/Cargo.toml` builds the native preview.
- `apps/gpui/target/debug/budget-terminal-gpui probe-market SPY` checks live Yahoo and cache parity using a temporary data folder.
- `npm run probe:launcher` checks that unchanged preview builds skip Cargo, source or lockfile changes trigger a build, and failure stops startup.
- `sh scripts/probe-gpui-lean.sh` checks the theorem on the pinned Lean version and links its compiled implementation into a test Rust executable. The theorem uses Lean's standard `propext` axiom and the check rejects any additional assumption. The Linux trial passed. Production integration and Windows and macOS ABI validation remain open.
