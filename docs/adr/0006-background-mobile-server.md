# 0006 Sign-in starts only the phone server, inside the same app process

- Status: Accepted (2026-12-05)
- Where: `electron/shared/backgroundMode.ts`, `electron/main.ts`, `electron/services/launchOnStartup.ts`;
  enforced by `probe:background-mode` and `probe:background-mode-ui`

## Decision
- **Launch on startup** writes a sign-in entry that runs `electron <app> --background`: the XDG
  autostart entry on Linux, the per-user Run value on Windows. The background process opens no
  window, starts no renderer, MCP host, agents or update checks, and listens only for Mobile
  Access. Data services load on the first phone call that passes the Tailscale owner check.
- It is the same Electron main process and bundle as the desktop app, not a separate Node server.
  It takes the same single-instance lock and data session lock, so the desktop app and the
  background server can never both write the JSON stores or both bind ports 4387/4388.
- **Hand-off, not coexistence.** Opening Budget Terminal while the background server runs
  (double-click, `btd`, the app menu) asks the running process, which drains its saves and
  relaunches as the desktop app on the build now on disk. Closing the desktop window relaunches
  the background server when the sign-in entry and Mobile Access are both on; otherwise closing
  quits as before. A quit (SIGTERM from `btd restart`, signing out) always stays a quit.
- The launchers' restart and `btd mobile` steps leave a `--background` process alone: the new
  launch's single-instance request makes it hand off onto the build the launcher just made.
- A background process restarts onto a rebuilt main bundle once the build has settled and no
  phone call has arrived for a minute, so a lazy import never meets deleted chunk files.
- With Mobile Access off, the sign-in start exits at once: there is nothing to serve.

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
- Telegram: the background server does not start the Telegram bot; `/mobile` works while the
  desktop app is open.
- Windows: implemented with the same code and launcher filter, but the lifecycle probe runs on
  Linux only, because the Windows Run value cannot be pointed at a scratch profile.
