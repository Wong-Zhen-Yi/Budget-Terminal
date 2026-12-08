# 0007 Idle mode pauses desktop work, never phone service, writes or active work

- Status: Accepted (2026-12-04)
- Where: [docs/idle-mode.md](../idle-mode.md); enforced by `probe:idle-mode` and `probe:idle-mode-ui`

## Decision
- Idle mode is per app, on by default with a five-minute timeout, configurable in Settings and
  saved per computer (`idle-mode.json` in the Electron profile).
- Only meaningful input counts: desktop window input or focus, and the phone page's own
  open/touch reports (`mobile:activity`). Polling, result checks, event streams, keepalives, phone
  data requests and MCP calls never count.
- The desktop UI's idle state follows desktop input only. A phone request is served while idle
  and never wakes the desktop UI; phone activity only keeps phone-facing main-process services
  (cloud sync and Tailscale checks) at normal pace.
- Idle mode pauses or stretches periodic work. It never cancels in-flight requests, mutations,
  agent runs or streams in use, never touches Mobile Access listeners, trust checks or
  enable/disable, never blocks initial startup loads or retries of unhealthy pages, and never
  suspends the computer or freezes the process. Explicit Quit is unchanged.
- Time asleep counts as inactivity (wall clock); resume and unlock re-check but do not wake.

## Why
Mobile Access runs inside the Electron main process, so freezing or suspending the app would
break the saved phone link. Waking the desktop for a phone request would spend the savings on a
screen nobody is looking at. Startup readiness (ADR 0005) must hold even if the app goes idle
before startup finishes.
