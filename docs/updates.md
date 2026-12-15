# Updates

Budget Terminal updates from commits on the published `main` branch of
`github.com/Wong-Zhen-Yi/Budget-Terminal`. There are two channels, chosen by how the app runs:

| | Source (Git checkout) | Packaged (installed .exe or AppImage) |
|---|---|---|
| Detected by | `app.isPackaged` is false | `app.isPackaged` is true |
| Current version | the checkout's `HEAD` | the commit embedded at build time (`electron/buildInfo.ts`) |
| Finds updates with | `git ls-remote` on `main` | the release manifest, then GitHub's compare API for ancestry |
| Installs by | fast-forwarding the checkout, then the launcher's install, build and verify | running the silent installer (Windows) or replacing the AppImage (Linux) |
| Code | `scripts/update.cjs`, `scripts/launch.cjs` | `electron/services/packagedUpdates.ts` |

`electron/services/appUpdates.ts` runs both channels inside the app. `electron/shared/appUpdate.ts` holds the
status wording Settings shows.

## Source channel

**On every launch.** `btd start`, `btd restart`, `btd mobile` and both double-click launchers run stage
**[2/6] Check for updates** before dependencies are installed, so an update that changes `package-lock.json`
installs in the same launch. The launch:

1. compares `HEAD` with the published `main` (`launchUpdate` in `scripts/update.cjs`);
2. fast-forwards the checkout when it is on `main`, clean and strictly behind;
3. installs from the committed lockfile with `npm ci` after an update, then checks Electron, builds and verifies.

The check never stops a launch. Being offline, local edits, another branch, unpublished local commits or a
diverged history each print one line and open the version on disk. Live development (`-Dev`), demo, phone
preview and `-Setup` never update. Set `BUDGET_TERMINAL_SKIP_UPDATES=1` to turn launch and background checks off.

**Daily shortcut.** Desktop and Start Menu shortcuts, and the Linux desktop and app-menu entries, open a daily checkout. That checkout is the folder `setup:windows` / `setup:linux` was run from when that folder is on `main` with a clean worktree. Otherwise it is a separate clone at `<update-state>/app` (`%LOCALAPPDATA%\BudgetTerminal\app` on Windows, `$XDG_STATE_HOME/BudgetTerminal/app` or `~/.local/state/BudgetTerminal/app` on Linux, `~/Library/Application Support/BudgetTerminal/app` on macOS). The path is recorded in `app-home.txt` beside `update.json`. The next launch of that checkout fast-forwards it with the same rules as any other clean `main` checkout. A development checkout on another branch, or with uncommitted files, is left unchanged. `btd` still runs the checkout where setup was installed.

**When an update fails.** If dependency installation, the Electron check or the build fails after an
update, the launcher uses `git reset --keep` to return to the previous revision and rebuild it. The locked
install leaves the tracked lockfile intact. If local edits prevent rollback, a later launch retries it after
those edits are put aside. Dependency and Electron setup failures allow a later attempt at the same update.
Build and bundle verification failures record the revision in `update.json` and hold it until a newer one
is published. Recovery records and `update.json` live in the per-user launcher folder:
`%LOCALAPPDATA%\BudgetTerminal` on Windows, `$XDG_STATE_HOME/BudgetTerminal` (default
`~/.local/state/BudgetTerminal`) on Linux, and `~/Library/Application Support/BudgetTerminal` on macOS.

**While the app runs.** The main process checks three minutes after startup, so startup preloading keeps
the network first, and every four hours after that. When a newer commit is published, Budget Terminal opens
the same update dialog as **Check for updates** (once per published commit; **Later** waits for a newer
one), and the Settings → App dashboard button changes to **Restart to update** (with the status sentence
beside it). Clicking that button opens the confirm dialog before installing. Windows shows the restart in
a console window. macOS and Linux write it to `update-restart-*.log` in the `launcher-logs` folder next to
`update.json`. A commit that failed to build shows as **Update held**. Demo profiles show **Updates
unavailable**. A checkout with local changes needs to be cleaned up before Settings offers a restart. The
dev server only checks when asked, and **Install update** fast-forwards the checkout for the next launch.

**On request.** `btd update` (or `sh scripts/launch-posix.sh update` on macOS) checks and fast-forwards now,
and **Check for updates** in Settings checks and offers **Restart to update**.

## Packaged channel

A packaged build has no Git or Node.js, so it cannot build itself. It installs a package built by a release
pipeline instead. How to cut a release and run that pipeline is in [packaging.md](packaging.md).
Packaged auto-update follows the release manifest for the build’s channel.
Tagged releases compile with `BUDGET_TERMINAL_RELEASE_CHANNEL=stable` (`__BUILD_CHANNEL__ = 'stable'`) and check `releases/latest/download/budget-terminal-update.stable.json`; rolling `latest-build` installs compile with `latest` and check `releases/download/latest-build/budget-terminal-update.json`. Settings → App dashboard always displays the running version, short commit, channel, and platform, with a **Copy build info** button for bug reports. This is the contract the pipeline must meet:

- Build every `main` commit with `BUDGET_TERMINAL_BUILD_COMMIT=<full sha>` (or from a checkout, where
  `electron.vite.config.ts` reads `git rev-parse HEAD`). The commit is compiled into the main bundle as
  `__BUILD_COMMIT__`.
- Publish on **every push to `main`**, every `v*` tag, and manual workflow runs, to the rolling GitHub
  release tagged `latest-build`, replacing its files each time:
  - one package per platform, such as `Budget-Terminal-Setup.exe` (an electron-builder NSIS installer that
    accepts `/S --updated --force-run`) and `Budget-Terminal.AppImage`;
  - `budget-terminal-update.json`, uploaded last:

```json
{
  "schema": 1,
  "commit": "<40-character sha of the build>",
  "publishedAt": "2026-12-02T00:00:00Z",
  "channel": "latest",
  "previousCommit": "<40-character sha of the prior latest-build, when known>",
  "assets": {
    "win32-x64": { "name": "Budget-Terminal-Setup.exe", "kind": "nsis", "sha256": "<64 hex>", "size": 123456789 },
    "linux-x64": { "name": "Budget-Terminal.AppImage", "kind": "appimage", "sha256": "<64 hex>", "size": 123456789 }
  }
}
```

Asset keys are `${process.platform}-${process.arch}`. `nsis` packages must use a `win32-` key and
`appimage` packages a `linux-` key. Names may contain only letters, digits, `.`, `_` and `-`.
Optional `channel` is `latest` (rolling) or `stable` (versioned tag archives). Optional `previousCommit`
names the prior published build so clients can keep that download for recovery. Clients ignore unknown
top-level fields and skip asset kinds they do not install yet, so new platforms (for example macOS) can
be added without breaking older installs. Schema numbers outside the client's supported range are rejected.

The app then:

1. fetches the manifest and asks GitHub's compare API whether the manifest commit is ahead of its own. It
   never offers a commit that is behind its own or on another branch. A build with no embedded commit takes
   the published one. When GitHub is unreachable or rate-limited, it reuses the last successful check for
   the same embedded commit from `<userData>/updates/` and Settings says so;
2. downloads the package for its platform in the background into `<userData>/updates/<commit>/`, checks the
   size while streaming and verifies the SHA-256. A verified package stays available if a later check or
   download fails. The previous published commit's folder is retained when the manifest names it; older
   unrelated packages are removed after a replacement has passed verification;
3. shows **Restart to update**. On Windows it starts the installer silently and quits. On Linux it copies
   the AppImage beside the running one (`$APPIMAGE`), renames it into place, and relaunches.

A manifest without a package for the computer shows "has no package for this computer yet". Packaged
builds do not auto-roll back after a successful install; publish a fixed `latest-build` (or keep the prior
verified download and install it manually) instead. Publish a manifest only after the package it names has
passed its checks.

## Extending the packaged channel

| Change | How |
| --- | --- |
| New CPU arch (for example `linux-arm64`) | Add a CI matrix job, pass `--asset linux-arm64 appimage <path>` to `write-update-manifest`, keep artifact names stable |
| New OS installer kind | Add the kind to `packagedUpdates.ts` + `installPlan`, teach `write-update-manifest`, then ship the asset; older clients skip unknown kinds |
| Code signing | Set repository secrets `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`; the Package release workflow signs when they are present |
| Schema bump | Raise `MANIFEST_SCHEMA_MAX` only after older clients in the wild understand the new required fields |

## Checks

- `npm run probe:launcher`: Git steps against a fixture repository (fast-forward, ahead, diverged, local
  changes, rollback, failed-commit memory, `BUDGET_TERMINAL_SKIP_UPDATES`) and the launcher's stage 2,
  including rolling back and rebuilding after a failed update. Also asserts Package release refreshes
  `latest-build` on `main`.
- `npm run probe:app-updates`: offline packaged channel (manifest validation, ancestry, verified download,
  retain previous, check cache, install plans) and the Settings status wording.
