# Install and launch

Budget Terminal runs on Windows and Linux with the same commands and options.
macOS uses the shared POSIX launcher from a Git checkout.

For a short overview, see the [README Quick start](../README.md#quick-start).
This page covers packaged installs, launchers, updates, demo mode, and platform notes.

## System requirements

- **Packaged builds (no Node.js or Git):**
  - **Windows:** Windows 10 or 11, 64-bit (`x64` only). Download size ~150 MiB (`Budget-Terminal-Setup.exe`).
  - **Linux:** 64-bit (`x64` only). Download size ~183 MiB (`Budget-Terminal.AppImage`). FUSE 2 is optional if you use the one-enter installer below (it extracts automatically when FUSE 2 is absent).
  - **ARM64 & macOS:** No packaged download yet; launch from source using the steps below.
- **RAM & disk:** 4 GB RAM minimum (8 GB+ recommended); ~200–400 MiB for the app plus up to a few GiB for local market-data SQLite caches and Chromium caches over time (optional local AI models require a discrete GPU and additional disk space).
- **Manual source installs:** Node.js `^22.23.4 || ^24.22.1 || ^26.12.1` and `npm >= 10.9.8` (the double-click / POSIX launchers install or repair a supported Node runtime automatically).

## Packaged install (no Node.js or Git)

Packaged builds ship on
[GitHub Releases](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases).

- **Stable:** version tags (`v0.1.0`, …). Prefer these for normal use — tagged installs stay on the **stable** update channel.
- **Rolling:** the `latest-build` prerelease, refreshed on every `main` push.
  Useful for trying the tip of `main`; not a versioned support target.

Windows installers are **not code-signed** yet. SmartScreen may show an
unrecognized-app warning — choose **More info**, then **Run anyway**.

### Verify downloads (SHA-256)

Each release publishes `SHA256SUMS.txt` alongside the packages (the in-app updater also verifies SHA-256 automatically):

```bash
# Linux / macOS
sha256sum -c SHA256SUMS.txt --ignore-missing
```

```powershell
# Windows (PowerShell)
Get-FileHash .\Budget-Terminal-Setup.exe -Algorithm SHA256
```

### Windows — one click

1. Download [Budget-Terminal-Setup.exe](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal-Setup.exe).
2. Open the file and finish the installer.
3. If SmartScreen warns that the app is unrecognized, choose **More info**, then **Run anyway** (the installer is not code-signed yet).

Or paste this in PowerShell and press Enter:

```powershell
irm https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/install-windows-setup.ps1 | iex
```

### Linux — one enter

Paste this in a terminal and press Enter. It downloads the AppImage into
`~/.local/share/budget-terminal/`, extracts it when FUSE 2 is missing, and opens
the app:

```bash
curl -fsSL https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/install-linux-appimage.sh | bash
```

You can also download [Budget-Terminal.AppImage](https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal.AppImage)
and run `bash scripts/install-linux-appimage.sh` from a checkout, or mark the
file executable yourself (`chmod +x Budget-Terminal.AppImage`).

## Get the source

```bash
git clone https://github.com/Wong-Zhen-Yi/Budget-Terminal.git
cd Budget-Terminal
```

You can launch from this checkout with the double-click launchers below.

## Double-click launchers

Windows has a launcher in [launchers/windows](../launchers/windows) and Linux
has one in [launchers/linux](../launchers/linux). On macOS, start with
`sh scripts/launch-posix.sh` from the checkout.

### Windows

Double-click [Launch Budget Terminal.cmd](../launchers/windows/Launch%20Budget%20Terminal.cmd)
from the checkout. It installs or repairs a supported Node.js runtime,
dependencies and Electron, builds and checks the desktop app, and installs or
updates the per-user `btd` command. Keep that terminal open while using the app.

The launcher shows five numbered stages with completion times and live output.
Colours follow the app's accents; redirected output and `NO_COLOR` use plain text.
Setup also removes the retired `bt` command when it belongs to this checkout.
Every launch runs `npm install`, checks or repairs Electron, builds the app and
verifies its files before opening it. No administrator access is needed.
From the checkout, `npm.cmd run setup` runs the Windows checks without opening
the app.

To open the app from an exe, run `npm run setup:windows` once. It compiles
`Budget Terminal.exe` into the daily checkout and adds **Budget Terminal**
shortcuts to the Start Menu and desktop. The exe contains no app code. Each
launch runs the shared launcher in that daily checkout, which updates published
`main` when that checkout is clean, then builds and opens the app. When the
folder you ran setup from is not a clean `main` checkout, setup clones the
daily checkout under `%LOCALAPPDATA%\BudgetTerminal\app` and leaves your
folder's branch and files unchanged. Re-run `npm run setup:windows` after
moving a checkout that is itself the daily app.

On Windows, the double-click launcher finds a supported Node.js installation even
when an older version comes first on PATH. If none is available, it downloads
Node.js 24.22.1 from nodejs.org, checks the pinned SHA-256 checksum, and installs
it under `%LOCALAPPDATA%\BudgetTerminal\runtimes`. Internet access is required for
the first download; subsequent launches reuse it. The root `npm run dev` command
uses this same runtime recovery. Other command-line `npm` commands still use the
Node.js installation configured in your shell.

### macOS

Run `sh scripts/launch-posix.sh` from the checkout in Terminal. It checks the
runtime, installs dependencies, builds the latest source and opens the desktop
app. Keep its Terminal window open while using the app. Homebrew, Volta, fnm and
nvm installation locations are checked automatically. If needed, the launcher
downloads and verifies Node.js with npm and installs it under
`~/Library/Application Support/BudgetTerminal/runtimes` without administrator
access.

### Linux and Steam Deck

On any Linux desktop, double-click
[Launch Budget Terminal.sh](../launchers/linux/Launch%20Budget%20Terminal.sh)
(choose **Run** or **Execute** if the file manager asks; in Ubuntu's Files,
right-click it and choose **Run as a Program**), or run
`sh scripts/launch-posix.sh` from the checkout.

On Steam Deck, switch to **Desktop Mode** and install desktop and application
menu shortcuts once:

```bash
npm run setup:linux
```

`npm run setup:linux` (and every regular launch) also installs a `btd` command
in `~/.local/bin` with the same commands and options as on Windows, including
`btd restart` and `btd mobile`. The desktop and app-menu entries open the daily
checkout, the same way Windows shortcuts do. `btd` stays on the checkout where
setup ran. When that folder is not a clean `main` checkout, setup clones the
daily checkout under `$XDG_STATE_HOME/BudgetTerminal/app` (or
`~/.local/state/BudgetTerminal/app`) and leaves the setup folder's branch and
files unchanged. Re-run `npm run setup:linux` after moving a checkout that is
itself the daily app. For Gaming Mode, add the application menu entry as a
non-Steam game and leave Proton compatibility disabled.

Steam Deck Desktop Mode opens the window within the display's usable area,
including panel offsets and desktop scaling. Gaming Mode (Gamescope) opens in
native fullscreen. The title-bar restore button exits fullscreen.

#### AppArmor (Ubuntu 23.10+)

Ubuntu 23.10+ restricts the unprivileged user namespaces Electron's Chromium
sandbox needs (`kernel.apparmor_restrict_unprivileged_userns=1`), so Electron
aborts before it opens a window. The launcher detects this and asks once for
your sudo password to install an AppArmor profile for this checkout's Electron
in `/etc/apparmor.d/budget-terminal-<id>`, as Chrome and VS Code do. The sandbox
stays on, and the profile survives dependency reinstalls. To install it yourself,
run `npm run setup:linux-sandbox` from the checkout. Re-run it after moving the
checkout.

If no supported Node.js is installed, the launcher downloads and verifies
Node.js 24 into `~/.local/share/budget-terminal` without administrator access.

## Manual install

Use **Node.js 24 LTS and npm 11** for a new installation. Supported versions are
Node.js **22.23.4+, 24.22.1+, or 26.12.1+**, with **npm 10.9.8+**, as defined in
[package.json](../package.json).

```bash
npm install
npm run dev
```

Close any existing Budget Terminal window first (the app allows only one running
instance). Live mode checks dependencies, verifies Electron and builds MCP tools
before starting `electron-vite dev --watch`. Keep the terminal open. For a fixed
production build, run `node scripts/launch.cjs` instead.

## Open with `btd`

After Windows setup, open a new PowerShell or Command Prompt window and type
`btd`. On Linux, use `btd` after `npm run setup:linux`.

`btd` works from any directory. It shows the five startup stages and build output,
then opens the desktop app. Once the launcher confirms it has launched, you can
close that terminal. To install or repair it manually on Windows, run
`npm run setup:desktop` from the checkout. The detached desktop process writes
output under `%LOCALAPPDATA%\BudgetTerminal\launcher-logs`.

`btd restart` gracefully closes the running app, waits for pending saves, rebuilds
the latest source and reopens it. Run `btd --help` for the full list of commands
and options, including `btd -Dev` for live reloading, `btd -Logs` to open
diagnostics, and `btd -Attached` to keep runtime output in the terminal. To remove
only the `btd` command on Windows, run
`powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/install-bt.ps1 -Uninstall`.

## Updates

Budget Terminal updates itself from new commits on the project's published `main`
branch when you run from a Git checkout:

- **Every launch** (both double-click launchers, `btd`, `btd restart` and
  `btd mobile`) checks for a newer commit and applies it before building. If the
  update fails to build, the launcher returns to the previous version.
- **While the app is open**, it checks a few minutes after startup and every four
  hours. When an update is found, **Settings → App dashboard** offers
  **Restart to update**.
- **On request**, click **Check for updates** there, or run `btd update`
  (on macOS: `sh scripts/launch-posix.sh update` from the checkout).

Updates need Git and a clean checkout on `main` that can be fast-forwarded.
Set `BUDGET_TERMINAL_SKIP_UPDATES=1` to turn automatic checks off. Packaged builds
download and install from the rolling `latest-build` release, which CI refreshes
on every push to `main`; see [updates.md](updates.md).

## Demo data

The demo is for development checks, screenshots and UI smoke tests, so it has no
double-click launcher. On Windows, run `btd -Demo`. On macOS or Linux, run
`sh scripts/launch-posix.sh --demo` from the checkout.

The app displays **Demo data** in the top bar. Each launch copies the checked-in
[demo fixture](../fixtures/demo-user-data.json) into a fresh temporary profile.
The regular launcher still opens your personal profile, and cloud sync is
disabled in the demo. Market prices still use the app's usual providers.

Select **Open phone viewport** under **Settings → Labs → Mobile Access** for a
resizable phone window. After an update, run `btd mobile` to save, rebuild, and
reopen with the viewport. For temporary sample data, run `btd -MobilePreview`.
See [Mobile Access](mobile-access.md#open-the-connected-mobile-window).

## Controller support

Basic controller support works with standard gamepads while the desktop app has
focus. Use the D-pad or left stick to move focus, A/Cross to activate, B/Circle to
dismiss or leave a text field, LB/RB (L1/R1) to switch pages, Menu/Options to open
the page picker, and the right stick to scroll. On Steam Deck, select a **Gamepad**
Steam Input layout. The control reference is in
Settings → Workspace → Keyboard Shortcuts → Controller controls.

## Troubleshooting

On Windows, the app bypasses Chromium's GPU shader disk caches to avoid locked-file
errors during startup or relaunch. GPU acceleration stays enabled.

These Node minimums include the October 2026 eMudhra certificate compromise fix.
Electron **45.1.0** includes the corresponding native SPKI blocklist. Keep both
runtimes patched and fully restart the app after updating. Startup rejects
certificate-verification bypasses. See
[certificate security notes](certificate-security.md).

The **Agents** page runs on your own signed-in Claude Code, Codex and Grok CLIs. Sign in
once in a terminal with `claude` then `/login`, with `codex login`, or with `grok login`. See
[Agents](agents.md#claude-code-codex-grok-and-local-models). Autonomous mode remains off by
default.

### Electron repair and production bundles

If Electron's download was interrupted:

```bash
npm run ensure:electron
```

To build and preview the desktop bundles:

```bash
npm run build
npm run preview --workspace budget-terminal-desktop
```

Source updates remain available through Settings and the launcher commands above.
Packaged installers, their release channel, and in-app build/commit info are described in
[updates.md](updates.md).

## Uninstall and remove your data

Uninstalling the app keeps your financial records by default so you do not lose data during a reinstall. To remove Budget Terminal **and** all local records, caches, and backups, remove the paths for your platform below.

### 1. Remove the app

- **Windows (packaged):** uninstall **Budget Terminal** in **Settings → Apps → Installed apps** (if you used the PowerShell installer, you can also delete `%LOCALAPPDATA%\BudgetTerminal\Budget-Terminal-Setup.exe`).
- **Windows (source `btd`):** run `powershell -File scripts\install-bt.ps1 -Uninstall` and delete your Git checkout.
- **Linux (packaged):** delete `~/.local/share/budget-terminal/` (contains `Budget-Terminal.AppImage` and any extracted `appimage-root/`).
- **Linux (source):** delete `~/.local/bin/btd`, `~/.local/state/BudgetTerminal/` (or `$XDG_STATE_HOME/BudgetTerminal`), `~/.config/systemd/user/budget-terminal-background.service` (if startup service was enabled), any `/etc/apparmor.d/budget-terminal-*` profile, and your Git checkout.
- **macOS (source):** delete `~/Library/Application Support/BudgetTerminal/` and your Git checkout.

### 2. Remove saved records, caches, and automatic backups

- **Saved financial records & settings (JSON):**
  - Windows: `%APPDATA%\BudgetTerminalElectron\`
  - Linux / macOS: `~/.budget-terminal/data/BudgetTerminalElectron/`
- **Automatic backup in Downloads:**
  - `<Downloads>/budget-terminal-backup.json`
- **Market SQLite & provider caches:**
  - Windows: `%LOCALAPPDATA%\BudgetTerminalElectron\`
  - Linux / macOS: `~/.budget-terminal/cache/BudgetTerminalElectron/`
- **Diagnostic logs & optional local AI models:**
  - Windows: `%LOCALAPPDATA%\BudgetTerminal\logs` and `%LOCALAPPDATA%\BudgetTerminal\local-models`
  - Linux / macOS: `~/.budget-terminal/cache/BudgetTerminal/logs` and `~/.budget-terminal/cache/BudgetTerminal/local-models`
- **Electron profile (in-app Browser sessions, encrypted API keys, update staging):**
  - Windows: `%APPDATA%\Budget Terminal\` (packaged) or `%APPDATA%\budget-terminal-desktop\` (source)
  - Linux: `~/.config/Budget Terminal/` (packaged) or `~/.config/budget-terminal-desktop/` (source)
  - macOS: `~/Library/Application Support/Budget Terminal/` (packaged) or `~/Library/Application Support/budget-terminal-desktop/` (source)
- **Cloud sync (if enabled):** click **Disconnect sync** in **Settings → Data & storage → Cloud sync** before uninstalling. Note that disconnect keeps your cloud copy (see [database.md](database.md#privacy-retention-and-support)).
