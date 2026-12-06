# 0006 Sign-in starts only headless background services, inside the same app process

- Status: Accepted (2026-12-05; updated 2026-12-07 to include Telegram)
- Where: `electron/shared/backgroundMode.ts`, `electron/main.ts`, `electron/services/telegramHost.ts`,
  `electron/services/launchOnStartup.ts`; enforced by `probe:background-mode`,
  `probe:background-mode-ui` and `probe:telegram`

## Decision
- **Launch on startup** writes a sign-in entry that runs `electron <app> --background`: the XDG
  autostart entry on Linux, the per-user Run value on Windows. The background process opens no
  window, starts no renderer, external MCP bridge, desktop agents or update checks, and runs only
  Mobile Access and Telegram polling. Data services and the in-process Telegram research dispatcher
  load on demand on the first authorised phone call or Telegram research request.
- It is the same Electron main process and bundle as the desktop app, not a separate Node server.
  It takes the same single-instance lock and data session lock, so the desktop app and the
  background server can never both write the JSON stores, both bind ports 4387/4388, or both poll
  the same Telegram bot token (avoiding 409 conflicts).
- **Hand-off, not coexistence.** Opening Budget Terminal while the background server runs
  (double-click, `btd`, the app menu) asks the running process, which stops Telegram polling,
  drains its saves and relaunches as the desktop app on the build now on disk. Closing the desktop
  window relaunches the background server when the sign-in entry is on and either Mobile Access or
  Telegram receiving is on; otherwise closing quits as before. A quit (SIGTERM from `btd restart`,
  signing out) always stays a quit.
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

## Not covered
- macOS: source builds have no sign-in entry, so background mode is not offered there.
- Page screenshots in background mode: `budget_terminal_screenshot` captures the live desktop
  window, so asking Telegram for a screenshot while headless tells you to open the desktop app.
- Windows: implemented with the same code and launcher filter, but the lifecycle probe runs on
  Linux only, because the Windows Run value cannot be pointed at a scratch profile.
