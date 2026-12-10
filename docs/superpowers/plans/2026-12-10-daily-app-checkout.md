# Daily app checkout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the desktop and Start Menu Budget Terminal shortcut update from published `main` even when the development checkout is on another branch or has uncommitted files.

**Architecture:** Source update stays a fast-forward of a clean `main` checkout. `npm run setup:windows` and `npm run setup:linux` choose a daily checkout: the setup checkout itself when it is already clean `main`, otherwise a separate clone at `<update-state>/app`. Shortcuts point at that daily checkout. `btd` stays bound to the checkout where setup ran. The development checkout's branch, commits, and working tree are never stashed, switched, reset, or fast-forwarded. The running app rewrites the Windows Start Menu shortcut to the recorded daily exe so a later dev launch cannot point it back at the development tree.

**Tech Stack:** Node.js CommonJS (`scripts/app-checkout.cjs`, `scripts/update.cjs`), PowerShell (`scripts/install-windows-app.ps1`), the existing `probe:launcher` git fixtures, Electron `notificationsHost.ts`.

## Global Constraints

- Windows and Linux stay 1:1. The same `chooseDailyApp` result decides the Windows shortcuts and the Linux desktop entries. `btd` on both stays bound to the setup checkout.
- Do not stash, switch, reset, or fast-forward a checkout that is not clean `main`. Local edits and feature branches stay where they are.
- Do not shallow-clone. `launchUpdate` needs a full history for `merge-base --is-ancestor`.
- The exe still contains no app code. It only runs `scripts\launch-windows.ps1` beside itself. Do not add a third double-click launcher file.
- Do not commit `Budget Terminal.exe`. It stays gitignored.
- Two-space indent, single quotes, no semicolons, in JS and TS.
- Probes that touch Git or the update-state directory use a temporary directory. Do not run `npm run setup:windows` or `npm run setup:linux` against the real `%LOCALAPPDATA%\BudgetTerminal` or the checkout at `C:\Users\Wong Remote Box\Documents\GitHub\Budget-Terminal`.
- Every repository change updates both double-click launchers via `npm run launcher-note -- "The shared build ..."`.
- Do not restore global diagnostics banners or add in-page Refresh buttons.
- Leave the packaged `Budget-Terminal-Setup.exe` / `latest-build` channel unchanged.

## What is broken

Checked on 10 December 2026:

- Desktop shortcut `Budget Terminal.lnk` targets `C:\Users\Wong Remote Box\Documents\GitHub\Budget-Terminal\Budget Terminal.exe`.
- That exe runs `scripts\launch-windows.ps1` with no flags, and stage `[2/6] Check for updates` calls `launchUpdate`.
- That checkout is `fix/ollama-agents-rough-edges` at `624fbc0`, 25 commits behind published `main`, with uncommitted edits in `apps/desktop/electron/services/agentsHost.ts` and `apps/desktop/electron/shared/agents.ts`.
- `launchUpdate` against that directory returns `{ status: 'skipped', reason: 'Switch this checkout to the main branch before updating.' }`.
- `apps/desktop/electron/services/notificationsHost.ts` then rewrites the Start Menu `Budget Terminal.lnk` to the exe beside the running checkout, so a dev launch pins the shortcut to the checkout that cannot update.
- No packaged install is present. `latest-build` (commit `bfb5dc6`, published 10 December 2026) is a different file, `Budget-Terminal-Setup.exe`.

## File Structure

| Path | Responsibility |
| --- | --- |
| `scripts/update.cjs` | Export the existing repository URL as `repositoryUrl`. Fast-forward rules stay as they are. |
| `scripts/app-checkout.cjs` | Decide and record the daily checkout. Clone `<update-state>/app` only when the setup checkout cannot host it. |
| `scripts/install-windows-app.ps1` | Compile `Budget Terminal.exe` into the daily checkout and point Desktop and Start Menu shortcuts there. `install-bt.ps1` still binds `btd` to the setup checkout. |
| `scripts/install-linux-launcher.cjs` | Point desktop and app-menu entries at the daily checkout's Linux launcher. `installBtdCommand()` still binds `btd` to the setup checkout. |
| `apps/desktop/electron/services/notificationsHost.ts` | Rewrite the Start Menu shortcut to the recorded daily exe. |
| `scripts/probe-launcher.cjs` | Fixture tests for the choice, plus source assertions for both installers and the notification host. |
| `docs/updates.md`, `docs/install.md`, `CLAUDE.md` | Say where the daily shortcut updates from, and that a development checkout is left alone. |

---

### Task 1: Choose a daily checkout without touching a development tree

**Files:**
- Create: `scripts/app-checkout.cjs`
- Modify: `scripts/update.cjs` (the `source` constant and `module.exports`)
- Test: `scripts/probe-launcher.cjs` (new `probeAppCheckout`, called from the existing `Promise.all`)

**Interfaces:**
- Consumes: `updateStateDirectory(env, platform)` and `repositoryUrl` from `scripts/update.cjs`. `repositoryUrl` is `https://github.com/Wong-Zhen-Yi/Budget-Terminal.git`.
- Produces:
  - `appCheckoutDirectory(env = process.env, platform = process.platform): string` → `path.join(updateStateDirectory(env, platform), 'app')`
  - `appHomeFile(env, platform): string` → `path.join(updateStateDirectory(env, platform), 'app-home.txt')`
  - `canHostDailyApp(directory): boolean` — true only when `directory` is the top of a git checkout, `git branch --show-current` is `main`, and `git status --porcelain --untracked-files=normal` is empty.
  - `chooseDailyApp(setupRoot, { sourceUrl = repositoryUrl, env = process.env, platform = process.platform } = {}): { directory: string, status: 'current' | 'cloned' | 'ready' }`
  - On success, writes `directory` as the only line of `app-home.txt`.
  - `status: 'current'` means `setupRoot` itself was selected. `status: 'cloned'` means a new clone was created. `status: 'ready'` means an existing clean `main` clone was reused.
  - Throws `AppCheckoutError` with message `The daily app checkout is not a clean main branch. It was left unchanged.` when `<update-state>/app` already exists and `canHostDailyApp` is false. Does not delete or reset that directory.

- [ ] **Step 1: Write the failing test**

In `scripts/probe-launcher.cjs`, require the new exports next to the existing `update.cjs` require:

```javascript
const { chooseDailyApp, appCheckoutDirectory, appHomeFile, repositoryUrl } = require('./app-checkout.cjs')
```

Add this function before the `Promise.all` at the bottom, and add `probeAppCheckout()` to that `Promise.all` array.

```javascript
async function probeAppCheckout() {
  const directory = mkdtempSync(join(tmpdir(), 'budget-app-home-'))
  const env = { ...process.env, BUDGET_TERMINAL_UPDATE_STATE_DIR: directory }
  const git = (cwd, ...args) => {
    const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', timeout: 20_000 })
    assert.equal(result.status, 0, result.stderr || result.error?.message)
    return result.stdout.trim()
  }
  const commit = (cwd, message) => {
    git(cwd, 'add', '.')
    git(cwd, '-c', 'user.name=Budget Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', message)
    return git(cwd, 'rev-parse', 'HEAD')
  }
  try {
    assert.equal(repositoryUrl, 'https://github.com/Wong-Zhen-Yi/Budget-Terminal.git')
    const source = join(directory, 'published')
    const setupRoot = join(directory, 'dev checkout')
    git(directory, 'init', '-b', 'main', source)
    writeFileSync(join(source, 'README.md'), 'published\n')
    const published = commit(source, 'Published')
    git(directory, 'clone', source, setupRoot)
    const current = chooseDailyApp(setupRoot, { sourceUrl: source, env })
    assert.equal(current.status, 'current')
    assert.equal(current.directory, setupRoot)
    assert.equal(readFileSync(appHomeFile(env), 'utf8').trim(), setupRoot)
    assert.equal(existsSync(appCheckoutDirectory(env)), false, 'A clean main checkout is the daily app and is not copied')

    git(setupRoot, 'switch', '-c', 'fix/example')
    const branched = chooseDailyApp(setupRoot, { sourceUrl: source, env })
    assert.equal(branched.status, 'cloned')
    assert.equal(branched.directory, appCheckoutDirectory(env))
    assert.equal(git(setupRoot, 'branch', '--show-current'), 'fix/example')
    assert.equal(git(setupRoot, 'rev-parse', 'HEAD'), published)
    assert.equal(git(branched.directory, 'branch', '--show-current'), 'main')
    assert.equal(git(branched.directory, 'rev-parse', 'HEAD'), published)
    assert.equal(readFileSync(appHomeFile(env), 'utf8').trim(), branched.directory)

    writeFileSync(join(setupRoot, 'local.txt'), 'keep this edit\n')
    const again = chooseDailyApp(setupRoot, { sourceUrl: source, env })
    assert.equal(again.status, 'ready')
    assert.equal(again.directory, branched.directory)
    assert.equal(readFileSync(join(setupRoot, 'local.txt'), 'utf8'), 'keep this edit\n')
    assert.equal(git(setupRoot, 'branch', '--show-current'), 'fix/example')

    writeFileSync(join(branched.directory, 'stray.txt'), 'do not delete\n')
    assert.throws(() => chooseDailyApp(setupRoot, { sourceUrl: source, env }), /left unchanged/)
    assert.equal(readFileSync(join(branched.directory, 'stray.txt'), 'utf8'), 'do not delete\n')
    assert.equal(readFileSync(join(setupRoot, 'local.txt'), 'utf8'), 'keep this edit\n')
    console.log('PASS: daily app checkout uses clean main, otherwise a separate clone, and never edits a development checkout.')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run probe:launcher`

Expected: FAIL because `scripts/app-checkout.cjs` does not exist.

- [ ] **Step 3: Implement the choice**

In `scripts/update.cjs`, rename the private `source` constant to `repositoryUrl` and keep every call site on that name. Add `repositoryUrl` to `module.exports`.

Create `scripts/app-checkout.cjs`:

```javascript
// Chooses the checkout the desktop shortcut updates. A clean main checkout hosts
// itself. Anything else gets a separate clone. The setup checkout is never changed.
const { spawnSync } = require('node:child_process')
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { repositoryUrl, updateStateDirectory } = require('./update.cjs')

class AppCheckoutError extends Error {}

function appCheckoutDirectory(env = process.env, platform = process.platform) {
  return path.join(updateStateDirectory(env, platform), 'app')
}

function appHomeFile(env = process.env, platform = process.platform) {
  return path.join(updateStateDirectory(env, platform), 'app-home.txt')
}

function git(cwd, args) {
  return spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=always', ...args], {
    cwd, encoding: 'utf8', timeout: 180_000, windowsHide: true,
  })
}

function canHostDailyApp(directory) {
  if (!directory || !existsSync(path.join(directory, '.git'))) return false
  const prefix = git(directory, ['rev-parse', '--show-prefix'])
  if (prefix.status !== 0 || prefix.stdout.trim() !== '') return false
  const branch = git(directory, ['branch', '--show-current'])
  if (branch.status !== 0 || branch.stdout.trim() !== 'main') return false
  const status = git(directory, ['status', '--porcelain', '--untracked-files=normal'])
  return status.status === 0 && status.stdout.trim() === ''
}

function ensureAppCheckout({ directory, sourceUrl }) {
  if (!existsSync(path.join(directory, '.git'))) {
    mkdirSync(path.dirname(directory), { recursive: true })
    const cloned = git(path.dirname(directory), ['clone', '--branch', 'main', sourceUrl, directory])
    if (cloned.status !== 0) throw new AppCheckoutError('Could not prepare the daily app checkout. Check Git and the network, then run setup again.')
    return { directory, status: 'cloned' }
  }
  if (!canHostDailyApp(directory)) throw new AppCheckoutError('The daily app checkout is not a clean main branch. It was left unchanged.')
  return { directory, status: 'ready' }
}

function chooseDailyApp(setupRoot, { sourceUrl = repositoryUrl, env = process.env, platform = process.platform } = {}) {
  const selected = canHostDailyApp(setupRoot)
    ? { directory: path.resolve(setupRoot), status: 'current' }
    : ensureAppCheckout({ directory: appCheckoutDirectory(env, platform), sourceUrl })
  mkdirSync(path.dirname(appHomeFile(env, platform)), { recursive: true })
  writeFileSync(appHomeFile(env, platform), selected.directory)
  return selected
}

function readAppHome(env = process.env, platform = process.platform) {
  try { return readFileSync(appHomeFile(env, platform), 'utf8').trim() || null } catch { return null }
}

if (require.main === module) {
  try {
    const selected = chooseDailyApp(path.resolve(__dirname, '..'))
    process.stdout.write(selected.directory)
  } catch (error) {
    console.error(error instanceof AppCheckoutError ? error.message : 'Could not prepare the daily app checkout. Check Git and the network, then run setup again.')
    process.exitCode = 1
  }
}

module.exports = {
  AppCheckoutError, appCheckoutDirectory, appHomeFile, canHostDailyApp, chooseDailyApp, readAppHome, repositoryUrl,
}
```

`repositoryUrl` is re-exported so the probe can require it from `app-checkout.cjs`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm run probe:launcher`

Expected: the new line `PASS: daily app checkout uses clean main, otherwise a separate clone, and never edits a development checkout.` and the existing launcher PASS lines. The command exits 0.

- [ ] **Step 5: Commit**

```bash
git add scripts/update.cjs scripts/app-checkout.cjs scripts/probe-launcher.cjs
git commit -m "Choose a daily checkout that can fast-forward"
```

---

### Task 2: Point Windows shortcuts at the daily checkout

**Files:**
- Modify: `scripts/install-windows-app.ps1`
- Modify: `scripts/probe-launcher.cjs` (the `setup:windows` assertion block around the `windows-app.cs` reads)

**Interfaces:**
- Consumes: `node scripts/app-checkout.cjs` writes the daily directory to stdout and errors to stderr. Exit 0 means that directory is recorded in `app-home.txt`.
- Produces: `Budget Terminal.exe` compiled into that directory, Desktop and Start Menu shortcuts whose `TargetPath` is that exe and whose `WorkingDirectory` is that directory. `install-bt.ps1` is still invoked, so `btd` still runs the setup checkout's `launch-windows.ps1`.

- [ ] **Step 1: Write the failing source assertion**

Replace the installer assertions in the `windows-app.cs` block of `scripts/probe-launcher.cjs` with:

```javascript
  const installer = readFileSync(join(__dirname, 'install-windows-app.ps1'), 'utf8')
  assert.match(installer, /windows-app\.cs/)
  assert.match(installer, /app-checkout\.cjs/, 'setup:windows asks for the daily checkout before compiling the exe')
  assert.match(installer, /\$exe = Join-Path \$appRoot 'Budget Terminal\.exe'/, 'The exe is compiled into the daily checkout')
  assert.doesNotMatch(installer, /\$exe = Join-Path \$root 'Budget Terminal\.exe'/, 'setup:windows must not plant the daily exe in the setup checkout')
  assert.match(installer, /\$shortcut\.WorkingDirectory = \$appRoot/)
  assert.match(installer, /install-bt\.ps1/, 'setup:windows installs btd from the setup checkout')
```

Keep the existing `windows-app.cs` behavior assertions (`launch-windows.ps1`, no `-Dev`, `pause >nul`). Update the notifications assertion in the same block in Task 4; leave it untouched in this task.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run probe:launcher`

Expected: FAIL on `setup:windows asks for the daily checkout before compiling the exe`.

- [ ] **Step 3: Compile into the daily checkout**

In `scripts/install-windows-app.ps1`, keep `$root` as the setup checkout (icon, `windows-app.cs`, and `install-bt.ps1` still come from there). After `$root` is set, resolve the daily directory and compile the exe there:

```powershell
$appRoot = (& node (Join-Path $PSScriptRoot 'app-checkout.cjs')).Trim()
if ($LASTEXITCODE -ne 0 -or -not $appRoot) { throw 'Could not prepare the daily app checkout.' }
$source = Join-Path $PSScriptRoot 'windows-app.cs'
$icon = Join-Path $root 'apps\desktop\resources\budget-terminal-icon.ico'
$exe = Join-Path $appRoot 'Budget Terminal.exe'
```

Remove the old `$source`, `$icon`, and `$exe` assignments that point `$exe` at `$root`.

In the shortcut loop, set:

```powershell
  $shortcut.TargetPath = $exe
  $shortcut.WorkingDirectory = $appRoot
  $shortcut.IconLocation = "$exe,0"
  $shortcut.Description = 'Open Budget Terminal and update it from the published main branch'
```

Keep the `install-bt.ps1` call after the shortcuts. Replace the final `Write-Host` with:

```powershell
Write-Host "Double-click Budget Terminal on the desktop or in the Start Menu. Each launch updates $appRoot when it is a clean main checkout, then builds and opens it."
```

Update the comment at the top of the file so it says the exe is compiled into the daily checkout, and that a setup checkout which is not clean `main` is left unchanged.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm run probe:launcher`

Expected: exit 0, including the Task 1 PASS line.

- [ ] **Step 5: Commit**

```bash
git add scripts/install-windows-app.ps1 scripts/probe-launcher.cjs
git commit -m "Point Windows shortcuts at the daily checkout"
```

---

### Task 3: Point Linux desktop entries at the same daily checkout

**Files:**
- Modify: `scripts/install-linux-launcher.cjs`
- Modify: `scripts/probe-launcher.cjs`

**Interfaces:**
- Consumes: `chooseDailyApp(setupRoot)` from `scripts/app-checkout.cjs`. `setupRoot` remains `path.resolve(__dirname, '..')`.
- Produces: desktop and app-menu `Exec` lines that run `launchers/linux/Launch Budget Terminal.sh` inside the daily directory. `installBtdCommand()` still writes `~/.local/bin/btd` to the setup checkout's `scripts/launch-posix.sh`.

- [ ] **Step 1: Write the failing source assertion**

In the Linux launcher block of `scripts/probe-launcher.cjs` (the block that reads `launchers/linux/Launch Budget Terminal.sh`), add:

```javascript
  const linuxSetup = readFileSync(join(__dirname, 'install-linux-launcher.cjs'), 'utf8')
  assert.match(linuxSetup, /chooseDailyApp\(root\)/, 'setup:linux uses the same daily checkout as setup:windows')
  assert.match(linuxSetup, /installBtdCommand\(\)/, 'btd stays bound to the setup checkout')
  assert.match(linuxSetup, /path\.join\(daily\.directory, 'launchers', 'linux', 'Launch Budget Terminal\.sh'\)/)
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run probe:launcher`

Expected: FAIL on `setup:linux uses the same daily checkout as setup:windows`.

- [ ] **Step 3: Split the desktop entry from btd**

In `scripts/install-linux-launcher.cjs`, require the helper:

```javascript
const { chooseDailyApp } = require('./app-checkout.cjs')
```

Inside `installLinuxLauncher()`, after the platform check and before the destinations are written:

```javascript
  const daily = chooseDailyApp(root)
  const dailyLauncher = path.join(daily.directory, 'launchers', 'linux', 'Launch Budget Terminal.sh')
  const dailyIcon = path.join(daily.directory, 'apps/desktop/resources/budget-terminal-icon.png')
  const dailyEntry = `[Desktop Entry]\nType=Application\nName=Budget Terminal\nComment=Open Budget Terminal and update it from the published main branch\nExec=/bin/sh ${quote(dailyLauncher)}\nIcon=${dailyIcon.replace(/\\/g, '\\\\')}\nTerminal=false\nCategories=Office;Finance;\n`
```

Write `dailyEntry` instead of `entry` to both destinations, and use `dailyEntry` for the `metadata::xfce-exe-checksum` hash. Leave `installBtdCommand()` using the setup checkout `root`. Leave the module-level `entry` unused and delete it if nothing else references it, so the desktop entry cannot silently keep pointing at `root`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm run probe:launcher`

Expected: exit 0.

- [ ] **Step 5: Commit**

```bash
git add scripts/install-linux-launcher.cjs scripts/probe-launcher.cjs
git commit -m "Point Linux shortcuts at the daily checkout"
```

---

### Task 4: Keep the Start Menu shortcut on the daily exe

**Files:**
- Modify: `apps/desktop/electron/services/notificationsHost.ts`
- Modify: `scripts/probe-launcher.cjs` (the assertion that currently requires `launchesCheckout ? checkoutExe`)

**Interfaces:**
- Consumes: `readAppHome()` from `scripts/app-checkout.cjs`, loaded with `createRequire` from `join(checkoutRoot, 'scripts', 'app-checkout.cjs')`. `checkoutRoot` is `resolve(app.getAppPath(), '..', '..')`, the same two-level rule `appUpdates.ts` already uses.
- Produces: the Start Menu shortcut target. When `readAppHome()` names a directory that contains `Budget Terminal.exe`, that exe is the target and the shortcut `cwd` is that directory. Otherwise the target stays the running checkout's `Budget Terminal.exe` when that file exists, and otherwise `process.execPath` with the app path argument, which is what `probe:notifications-native` already checks.

- [ ] **Step 1: Write the failing source assertion**

Replace the notifications assertion in `scripts/probe-launcher.cjs`:

```javascript
  assert.match(readFileSync(resolve(__dirname, '../apps/desktop/electron/services/notificationsHost.ts'), 'utf8'), /readAppHome\(\)/,
    'The Start Menu shortcut follows the recorded daily checkout')
  assert.doesNotMatch(readFileSync(resolve(__dirname, '../apps/desktop/electron/services/notificationsHost.ts'), 'utf8'), /launchesCheckout \? checkoutExe/,
    'A dev launch must not retarget the shortcut to the development checkout')
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run probe:launcher`

Expected: FAIL on `The Start Menu shortcut follows the recorded daily checkout`.

- [ ] **Step 3: Read the recorded home**

In `apps/desktop/electron/services/notificationsHost.ts`, add:

```typescript
import { createRequire } from 'node:module'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const requireScript = createRequire(import.meta.url)

function shortcutTarget(): { target: string; args: string; cwd: string } {
  const checkoutRoot = resolve(app.getAppPath(), '..', '..')
  const ownExe = join(checkoutRoot, 'Budget Terminal.exe')
  try {
    const scripts = requireScript(join(checkoutRoot, 'scripts', 'app-checkout.cjs')) as { readAppHome: () => string | null }
    const home = scripts.readAppHome()
    const dailyExe = home ? join(home, 'Budget Terminal.exe') : ''
    if (home && existsSync(dailyExe)) return { target: dailyExe, args: '', cwd: home }
  } catch { /* this build's checkout has no daily-home helper yet */ }
  if (!app.isPackaged && existsSync(ownExe)) return { target: ownExe, args: '', cwd: checkoutRoot }
  return { target: process.execPath, args: `"${app.getAppPath()}"`, cwd: app.getAppPath() }
}
```

Replace the shortcut fields inside `configureDesktopNotifications` so `shell.writeShortcutLink` uses `shortcutTarget()`:

```typescript
    const target = shortcutTarget()
    if (!shell.writeShortcutLink(join(directory, 'Budget Terminal.lnk'), 'create', {
      target: target.target, args: target.args, cwd: target.cwd,
      description: 'Budget Terminal', appUserModelId: NOTIFICATION_APP_ID,
      icon: join(app.getAppPath(), 'resources/budget-terminal-icon.ico'), iconIndex: 0,
    })) throw new Error('Windows could not register the Start Menu shortcut.')
```

Remove the old `checkoutExe` / `launchesCheckout` block. Keep `configureDesktopNotifications` returning immediately on non-Windows.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm run probe:launcher`

Expected: exit 0.

`apps/desktop/scripts/probe-notifications-native.ts` sets `LOCALAPPDATA` to its temp directory, so `readAppHome()` finds no recorded exe and the shortcut still carries the app-path argument. Do not point that probe at the real Start Menu. Run it only when an Electron UI check is already part of the change:

Run: `npm run probe:notifications-native --workspace budget-terminal-desktop`

Expected: `PASS: real Electron notification show event, Windows identity and usable Start Menu shortcut, isolated saved inbox`. If Electron is not built, run `npm run build` first. A missing display is a failed probe, not a skip.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/electron/services/notificationsHost.ts scripts/probe-launcher.cjs
git commit -m "Keep the Start Menu shortcut on the daily exe"
```

---

### Task 5: Document the daily checkout

**Files:**
- Modify: `docs/updates.md` (Source channel, after the paragraph that starts with `**On every launch.**`)
- Modify: `docs/install.md` (the Windows exe paragraph, and the `npm run setup:linux` paragraph)
- Modify: `CLAUDE.md` (the `setup:windows` sentence in Launchers and repository hygiene)

**Interfaces:**
- Consumes: the behavior from Tasks 1–4.
- Produces: docs that describe the shortcut and the development checkout separately.

- [ ] **Step 1: Update the docs**

In `docs/updates.md`, after the "On every launch" paragraph, add:

```markdown
**Daily shortcut.** Desktop and Start Menu shortcuts, and the Linux desktop and app-menu entries, open a daily checkout. That checkout is the folder `setup:windows` / `setup:linux` was run from when that folder is on `main` with a clean worktree. Otherwise it is a separate clone at `<update-state>/app` (`%LOCALAPPDATA%\BudgetTerminal\app` on Windows, `$XDG_STATE_HOME/BudgetTerminal/app` or `~/.local/state/BudgetTerminal/app` on Linux, `~/Library/Application Support/BudgetTerminal/app` on macOS). The path is recorded in `app-home.txt` beside `update.json`. The next launch of that checkout fast-forwards it with the same rules as any other clean `main` checkout. A development checkout on another branch, or with uncommitted files, is left unchanged. `btd` still runs the checkout where setup was installed.
```

In `docs/install.md`, replace the paragraph that begins `To open the app from an exe` with:

```markdown
To open the app from an exe, run `npm run setup:windows` once. It compiles
`Budget Terminal.exe` into the daily checkout and adds **Budget Terminal**
shortcuts to the Start Menu and desktop. The exe contains no app code. Each
launch runs the shared launcher in that daily checkout, which updates published
`main` when that checkout is clean, then builds and opens the app. When the
folder you ran setup from is not a clean `main` checkout, setup clones the
daily checkout under `%LOCALAPPDATA%\BudgetTerminal\app` and leaves your
folder's branch and files unchanged. Re-run `npm run setup:windows` after
moving a checkout that is itself the daily app.
```

In the Linux `npm run setup:linux` paragraph, add the same daily-checkout rule: the desktop and app-menu entries open the daily checkout, and `btd` stays on the checkout where setup ran.

In `CLAUDE.md`, replace the sentence that says `npm run setup:windows` compiles the exe into the checkout root and that the exe always opens the current source with:

```markdown
`npm run setup:windows` compiles a git-ignored `Budget Terminal.exe` into the daily checkout (`scripts/windows-app.cs`, built with the .NET Framework `csc.exe`) and adds Start Menu and desktop shortcuts to it. The daily checkout is the setup folder when that folder is clean `main`; otherwise it is `%LOCALAPPDATA%\BudgetTerminal\app`, and the setup folder is not switched or reset. `npm run setup:linux` points its desktop and app-menu entries at that same kind of checkout. The exe only runs the `scripts/launch-windows.ps1` beside it. It is not a third launcher, and it never bundles app code. `btd` remains bound to the checkout where setup ran.
```

Keep the rest of that bullet, including the shared install, Electron, build, and verify path.

- [ ] **Step 2: Check the docs against the code**

Run: `npm run probe:launcher`

Expected: exit 0. The probe does not render docs. Read `docs/updates.md`, `docs/install.md`, and the `CLAUDE.md` launcher bullet once and confirm they name `app-home.txt`, the clean-`main` rule, and that a development checkout is left unchanged.

- [ ] **Step 3: Commit**

```bash
git add docs/updates.md docs/install.md CLAUDE.md
git commit -m "Document the daily checkout used by desktop shortcuts"
```

---

### Task 6: Launcher note and verification

**Files:**
- Modify: `launchers/windows/Launch Budget Terminal.cmd`
- Modify: `launchers/linux/Launch Budget Terminal.sh`

**Interfaces:**
- Consumes: the finished behavior.
- Produces: the required one-line launcher note, newest first, on both launchers.

- [ ] **Step 1: Add the note**

Run:

```bash
npm run launcher-note -- "The shared build opens desktop shortcuts from a clean main checkout so a development branch can stay put."
```

- [ ] **Step 2: Verify**

Run: `npm run probe:launcher`

Expected: exit 0, including `PASS: daily app checkout uses clean main, otherwise a separate clone, and never edits a development checkout.`

Run: `npm run typecheck`

Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add "launchers/windows/Launch Budget Terminal.cmd" "launchers/linux/Launch Budget Terminal.sh"
git commit -m "Note the daily checkout in both launchers"
```

## Rollout on this PC

Do this only after Task 4 is in the tree you build, and only when someone asks to retarget the real shortcuts. Do not do it during the probe run.

1. From a checkout that contains `scripts/app-checkout.cjs`, run `npm run setup:windows`.
2. Confirm Desktop and Start Menu `Budget Terminal.lnk` target `%LOCALAPPDATA%\BudgetTerminal\app\Budget Terminal.exe`, and that `C:\Users\Wong Remote Box\Documents\GitHub\Budget-Terminal` is still on `fix/ollama-agents-rough-edges` with the same uncommitted agent files.
3. Double-click the desktop shortcut. Stage `[2/6]` on the new checkout should fast-forward that clone. The development checkout's `HEAD` stays `624fbc0`.
4. An old build of the development checkout still rewrites the Start Menu shortcut to its own exe, because that behavior is in the already-built app. Re-run `npm run setup:windows` to put the shortcut back, then launch a build that contains Task 4.

## Spec coverage

- Dirty feature-branch checkout is not updated: Task 1 throws and the fixture keeps `local.txt` and the branch name. Tasks 2–3 never pass that directory to `launchUpdate`.
- Desktop and Start Menu follow the daily checkout: Task 2.
- Linux entries follow the same choice: Task 3.
- A later dev launch does not reclaim the shortcut once the new host is running: Task 4.
- `btd` still builds the setup checkout: Tasks 2 and 3 keep `install-bt.ps1` and `installBtdCommand()`.
- Packaged `latest-build` channel: no task edits `packagedUpdates.ts` or `package-release.yml`.
- Existing fast-forward, rollback, and "local changes skip the launch" behavior: Task 1 does not change those branches. `probeUpdates` in `probe-launcher.cjs` must still pass.
