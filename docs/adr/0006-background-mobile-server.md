# 0006 Sign-in starts only headless background services, inside the same app process

- Status: Accepted (2026-12-05; updated 2026-12-07 to include Telegram; updated 2026-12-08 for Linux systemd user unit)
- Where: `electron/shared/backgroundMode.ts`, `electron/main.ts`, `electron/services/telegramHost.ts`,
  `electron/services/launchOnStartup.ts`, `electron/services/linuxBackgroundService.ts`; enforced by
  `probe:background-mode`, `probe:background-mode-ui` and `probe:launch-on-startup`

## Decision
- **Launch on startup** writes a sign-in entry that runs `electron <app> --background`. On Linux that
  entry is a systemd --user unit (`budget-terminal-background.service`, WantedBy=default.target,
  Restart=on-failure). On Windows it is the per-user Run value. Older Linux XDG autostart desktop
  entries still count as on until Settings rewrites them to the systemd unit. The background process
  opens no window, starts no renderer, external MCP bridge, desktop agents or update checks, and runs
  only Mobile Access and Telegram polling. Data services and the in-process Telegram research
  dispatcher load on demand on the first authorised phone call or Telegram research request.
- Enabling Launch on startup on Linux also starts the unit immediately (`systemctl --user start`), so
  phone linking works without waiting for the next sign-in. Restart=on-failure ignores clean exits and
  SIGTERM, so handing off to the desktop, an idle exit, and `btd restart` do not loop; a crash brings
  the phone server back. StartLimitBurst caps crash loops when that checkout's Electron sandbox is not
  set up yet (same `npm run setup:linux-sandbox` requirement as the double-click launcher).
- It is the same Electron main process and bundle as the desktop app, not a separate Node server.
  It takes the same single-instance lock and data session lock, so the desktop app and the
  background server can never both write the JSON stores, both bind ports 4387/4388, or both poll
  the same Telegram bot token (avoiding 409 conflicts).
- **Hand-off, not coexistence.** Opening Budget Terminal while the background server runs
  (double-click, `btd`, the app menu) asks the running process, which stops Telegram polling,
  drains its saves and relaunches as the desktop app on the build now on disk. Closing the desktop
  window returns to the background server when the sign-in entry is on and either Mobile Access or
  Telegram receiving are on (on Linux via `systemctl --user start` of the same unit when it is
  installed; otherwise Electron relaunch); otherwise closing quits as before. A quit (SIGTERM from
  `btd restart`, signing out) always stays a quit.
- Sending `/restart` in Telegram while in background mode restarts the background process silently
  without opening the desktop window; `/mobile` turns on Mobile Access and returns the Tailscale
  link even when the GUI is closed. Page screenshots still require an open desktop window.
- The launchers' restart and `btd mobile` steps leave a `--background` process alone: the new
  launch's single-instance request makes it hand off onto the build the launcher just made.
- A background process restarts onto a rebuilt main bundle once the build has settled and both
  phones and Telegram have been quiet for a minute, so a lazy import never meets deleted chunk
  files.
- With both Mobile Access and Telegram receiving off, the sign-in start exits at once: there is
  nothing to serve.

## Why
The sign-in entry used to open the whole desktop app (about 780 MB after startup preloading)
only so a phone could reach Mobile Access. The background server measures about 160 MB idle and
about 230 MB after serving a phone.

A standalone Node server was considered and rejected. Every service reads Electron paths,
`safeStorage`-encrypted keys, the Electron cache workers and the IPC host wiring (live quotes,
saved-data events, notifications). A second process would need its own copy of that wiring and a
cross-process writer lock with the desktop app. Running the same main process in a windowless
mode keeps one code path, one writer and one listener. A software GPU process still starts
(Chromium keeps its compositor process even with `--disable-gpu`); there is no renderer.

The Linux XDG autostart desktop entry alone was not durable enough for phone linking: it only
fires at graphical session start, and a later crash left Hermes `/pair` with nothing on port 4388.
A systemd --user unit matches the durable pattern already used on this machine for Rubicon, starts
at login via default.target, and restarts after failure without opening the GUI.

## Not covered
- macOS: source builds have no sign-in entry, so background mode is not offered there.
- Page screenshots in background mode: `budget_terminal_screenshot` captures the live desktop
  window, so asking Telegram for a screenshot while headless tells you to open the desktop app.
- Windows: implemented with the same code and launcher filter, but the lifecycle probe runs on
  Linux only, because the Windows Run value cannot be pointed at a scratch profile. Windows keeps
  the Run key for login start; it has no Restart=on-failure equivalent in that path.
