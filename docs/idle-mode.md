# Low-resource idle mode

When nobody has used Budget Terminal for a while, it stops work that only exists to keep an
unattended screen current. Phones keep working on the same Mobile Access link the whole time.

## Settings

**Settings → Labs → Low-resource idle mode** has an on/off switch and an **Idle after … minutes**
field (1–1440 whole minutes). It is on with a five-minute timeout by default. The preference
belongs to this computer: it is saved as `idle-mode.json` in the Electron profile, beside
`mobile-access.json`, and is not part of synced settings or backups. Changing either control
counts as activity, and turning the switch off restores normal behaviour at once.

## What counts as activity

The app tracks two clocks, both on wall-clock time so that time the computer spends asleep
counts as inactivity:

- **Desktop activity**: pointer movement, clicks, keys, wheel, touch or focus in any desktop
  window (main window, pop-out charts, the connected mobile window gaining focus). The renderer
  reports input at most every 15 seconds while active and the first input at once when idle.
- **Phone activity**: the authenticated phone page reports when it is opened or brought to the
  foreground and when it is touched or typed in, at most every 30 seconds, by calling
  `mobile:activity` through the normal Mobile Access trust checks.

Routine traffic never counts: phone data requests and saves, async result polling, the phone's
event stream and its keepalive pings, query polling, startup maintenance and MCP calls.

The **desktop UI** goes idle after the timeout without desktop activity. The **app** is idle when
the desktop UI is idle and no phone has been used for the timeout either. A phone never wakes
the desktop UI. After a system resume or screen unlock the app re-checks at once; waking the
computer is not activity.

## What stops while idle

Desktop UI idle (the renderer keeps its state, nothing is unmounted or cancelled):

| Work | While idle | On wake |
| --- | --- | --- |
| TanStack interval refetches that run only in the foreground (most page polling) | Paused (window treated as unfocused) | Resume; due intervals run |
| Startup maintenance refreshes of healthy pages | Deferred | Deferred refreshes run once |
| Live equity quotes and candles sent to desktop windows | Held in main, coalesced to the latest quote per symbol and every candle bucket (bounded) | One merged update |
| Finnhub quote polling | Background cadence (as if the window were hidden) | Foreground cadence |
| CSS animations, the title-bar clock, Settings diagnostics sampling | Stopped | Resume immediately |

App idle (no desktop and no phone activity) also stretches main-process periodic work:

| Work | Normal | While app idle |
| --- | --- | --- |
| Cloud sync periodic check | 15 s | 5 min (saved-data changes still sync at once) |
| Tailscale link check for Mobile Access | 15 s | 60 s, plus an immediate check when a phone request is refused |

Never paused: Mobile Access listeners and authentication, phone requests and saves, the phone
event stream and live quotes to phones, the Hyperliquid stream (shared with MCP and phones),
MCP, writes and backups, agent runs and their progress polling, notifications, in-flight
requests, initial startup loads and retries of unhealthy pages (startup readiness), explicit
Quit and its save drain, and Mobile Access enable/disable. Idle mode never suspends the
computer, holds no power-save blocker, and never freezes the process.

## Code

- `electron/shared/idleMode.ts`: settings validation, the activity controller and the quote buffer (pure).
- `electron/services/idleMode.ts`: persistence and the main-process controller; `main.ts` wires window focus and `powerMonitor` resume/unlock. Periodic main-process work that should slow while idle uses `idleAwareInterval(task, activeMs, idleMs)` (cloud sync, Tailscale checks), which also runs an overdue task as soon as the app wakes.
- `electron/ipc/handlers.ts`: IPC channels (`system:idle-mode*`), quote holding and Finnhub cadence.
- `electron/services/mobileRoutes.ts`: `mobile:activity`; `src/mobile/client.ts` sends it.
- `src/api/idleMode.ts`: renderer gating and input reporting; `startupScheduler.ts` `paused`/`resume()`.
- `src/components/settings/IdleModeRow.tsx`: the Settings row.

The channels are desktop shell channels outside the service catalog, so they are not MCP tools.

## Verification

- `npm run probe:idle-mode --workspace budget-terminal-desktop` (offline): defaults, validation,
  persistence across restart and damaged files, default/custom/disabled timeouts, sleep and wake,
  desktop versus phone activity, the quote buffer, paused maintenance that still lets initial
  loads and unhealthy retries run, renderer polling pause and input reporting, the phone page's
  activity reports, and the real Mobile Access HTTP server serving the same link, reads, saves
  and async results through idle with unchanged trust checks.
- `npm run probe:idle-mode-ui --workspace budget-terminal-desktop` (after `npm run build`): the
  built app in a synthetic regular profile with the connected mobile window and a saved
  one-minute timeout. Checks idle without input, stopped animations and clock, phone read and
  save while idle on the same link, phone input leaving the desktop idle, desktop input waking
  the same page, persisted off switch, and a clean quit.
- `npm run probe:cpu-idle --workspace budget-terminal-desktop` (after `npm run build`, contacts
  public providers): measures CPU per process and renderer work per minute for each state; its
  `idle` state measures the same page with idle mode active. See Measured savings below.
- `probe:settings-ui` covers the Settings row; `probe:loading` and `probe:readiness-ui` cover
  startup readiness.

## Measured savings

`probe-cpu-idle` on Linux (2026-12-04), demo profile, Charts page open, 150 s warm-up then 60 s
samples. The agent sandbox it ran in has no GPU access, so Chromium rendered in software;
absolute numbers on a normal desktop will be lower. CPU is per cent of one core from the OS;
`ps` reports whole seconds, so each process figure is ±1.7 points.

| State | Total | Renderer | Main | GPU | Renderer script ms/min | Renderer task ms/min | Layouts/min |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Charts, active (idle mode off) | 31.7% | 20.0% | 10.0% | 1.7% | 950 | 7,617 | 61 |
| Charts, idle | 18.3% | 15.0% | 3.3% | 0% | 85 | 5,168 | 0 |
| Minimized (idle mode off) | 26.7% | 21.7% | 5.0% | 0% | 477 | 9,571 | 0 |

Idle took 42% off total CPU, 91% off renderer script time and 67% off the main process; layout,
style and GPU work stopped. Idle also beat simply minimizing the window. The remaining renderer
time is Chromium's own non-script work and is the floor for a live window in this environment.

A profiled run found the gamepad navigation loop still requesting a frame every display
refresh while idle; it now checks twice a second while idle and treats any press as activity.
Before that fix the same comparison was 31.1% active and 22.2% idle.
