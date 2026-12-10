# Linux daily shortcut Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Linux desktop and app-menu shortcuts update from published `main`, while the checkout at `/home/wong2014/Documents/GitHub/Budget-Terminal-2.0` and the `btd` command stay as they are.

**Architecture:** The daily-checkout code is already on published `main` (`dd53b25f36b52924b0ca93d9a467d4ad088490b1`, pull request 25). Source update remains a fast-forward of a clean `main` checkout. Call `chooseDailyApp` with the Documents path as `setupRoot`. That path is `main` with uncommitted files, so the function clones `~/.local/state/BudgetTerminal/app` and records it in `app-home.txt`. Write the desktop entries to that clone's `Launch Budget Terminal.sh`. Do not run `npm run setup:linux`: that script also rebinds `~/.local/bin/btd` to the checkout that contains the script. This worktree is a temporary branch, and the Documents checkout does not contain `chooseDailyApp` yet.

**Tech Stack:** Existing `scripts/app-checkout.cjs` (`chooseDailyApp`), the desktop-entry text in `scripts/install-linux-launcher.cjs`, `scripts/update.cjs --launch`.

## Global Constraints

- Do not stash, switch, reset, commit, pull, or fast-forward `/home/wong2014/Documents/GitHub/Budget-Terminal-2.0`. Its branch, `HEAD`, and working tree stay as they are.
- Do not rewrite `~/.local/bin/btd`. It keeps executing `/home/wong2014/Documents/GitHub/Budget-Terminal-2.0/scripts/launch-posix.sh`.
- Do not run `npm run setup:linux` or `npm run setup:windows` from this worktree or from the Documents checkout.
- Do not shallow-clone. `launchUpdate` needs a full history for `merge-base --is-ancestor`.
- Do not delete `~/.local/state/BudgetTerminal/app` if it already exists and `chooseDailyApp` refuses it.
- Two-space indent, single quotes, no semicolons, in any JS run from this plan.
- Tasks 1–4 change no application source. The launcher note for this plan document is already in both double-click launchers. Do not add another note and do not commit.

## What is broken

Checked on 10 December 2026 on this Linux machine:

- `~/Desktop/Budget Terminal 2.0.desktop`, `~/.local/share/applications/budget-terminal.desktop`, and the hidden `~/.local/share/applications/budget-terminal-desktop.desktop` all exec `/home/wong2014/Documents/GitHub/Budget-Terminal-2.0/launchers/linux/Launch Budget Terminal.sh`.
- `~/.local/bin/btd` execs `scripts/launch-posix.sh` in that same checkout. Leave this binding.
- That checkout is `main` at `4ca6894c` (10 December 2026 10:20 +0800), 9 commits behind `origin/main` (`dd53b25f`). `scripts/app-checkout.cjs` is not in that checkout.
- Seven files are modified. Compared with `origin/main`, the packaging files match the published tree. The two launcher scripts differ only by missing the two daily-checkout comment lines that those 9 commits added. There is no unique uncommitted content to preserve, and the tree is still left unchanged.
- `node scripts/update.cjs --launch` in that checkout returned `{"status":"skipped","reason":"This checkout has local changes. Commit, stash, or move them before updating."}`. `HEAD` stayed `4ca6894c`.
- `~/.local/state/BudgetTerminal/app-home.txt` and `~/.local/state/BudgetTerminal/app` do not exist. `update.json` does not exist. `BUDGET_TERMINAL_SKIP_UPDATES` is unset.
- `~/Desktop/Budget Terminal 3.0.desktop` launches `t3-project-launch budget3`. Leave that file.

## File Structure

| Path | Responsibility |
| --- | --- |
| `scripts/app-checkout.cjs` | Already merged. `chooseDailyApp(setupRoot)` clones when `setupRoot` is not a clean `main`. |
| `scripts/install-linux-launcher.cjs` | Already merged. This plan copies its desktop-entry text and does not execute `installLinuxLauncher()`, because that function also calls `installBtdCommand()`. |
| `~/.local/state/BudgetTerminal/app` | New daily clone. Created by Task 2. |
| `~/.local/state/BudgetTerminal/app-home.txt` | One line: the daily clone path. Written by `chooseDailyApp`. |
| Desktop and app-menu `.desktop` files | Retargeted by Task 3. |

Run Task 2 and Task 3 with `cwd` set to a checkout whose `HEAD` is `dd53b25f36b52924b0ca93d9a467d4ad088490b1` or a descendant that still exports `chooseDailyApp`. The checkout for this session is `/home/wong2014/.t3/worktrees/Budget-Terminal-2.0/t3-8e8426e6-ade0f8fcb9ecc28c`. Its branch name is `t3/analyze-budget-terminal-sh-linux`, so `canHostDailyApp` on that directory is false. Pass the Documents path explicitly.

---

### Task 1: Record the development checkout and confirm it has no unique content

**Files:**
- Read: `/home/wong2014/Documents/GitHub/Budget-Terminal-2.0`
- Test: the commands in this task

**Interfaces:**
- Consumes: nothing
- Produces: a saved status snapshot at `/tmp/budget-terminal-documents-status.txt`. Later tasks compare against it.

- [x] **Step 1: Save the checkout identity**

Run:

```bash
DOC=/home/wong2014/Documents/GitHub/Budget-Terminal-2.0
{
  git -C "$DOC" rev-parse HEAD
  git -C "$DOC" status --porcelain --untracked-files=normal
  git -C "$DOC" diff origin/main --stat
} | tee /tmp/budget-terminal-documents-status.txt
```

Expected:

- First line is `4ca6894cc` followed by the rest of that 40-character revision (the short form is `4ca6894c`).
- Porcelain lists these seven paths and no others: `apps/desktop/electron-builder.yml`, `apps/desktop/package.json`, `docs/packaging.md`, `launchers/linux/Launch Budget Terminal.sh`, `launchers/windows/Launch Budget Terminal.cmd`, `package.json`, `scripts/package.cjs`.
- The diff stat against `origin/main` lists only the two launcher scripts, `2 files changed`.

If `HEAD` is different, or `git diff origin/main --stat` lists any file other than the two launchers, stop. The "no unique content" finding no longer holds, and a later cleanup must be decided separately. Do not reset the tree to make the snapshot match.

- [x] **Step 2: Confirm `btd` and the three shortcuts**

Run:

```bash
echo "=== btd ==="
cat "$HOME/.local/bin/btd"
echo "=== desktop exec lines ==="
grep '^Exec=' \
  "$HOME/Desktop/Budget Terminal 2.0.desktop" \
  "$HOME/.local/share/applications/budget-terminal.desktop" \
  "$HOME/.local/share/applications/budget-terminal-desktop.desktop"
echo "=== daily checkout absent ==="
test ! -e "$HOME/.local/state/BudgetTerminal/app-home.txt" && echo "no app-home"
test ! -e "$HOME/.local/state/BudgetTerminal/app" && echo "no app clone"
```

Expected: `btd` contains `/home/wong2014/Documents/GitHub/Budget-Terminal-2.0/scripts/launch-posix.sh`. All three `Exec=` lines contain that checkout's `launchers/linux/Launch Budget Terminal.sh`. The last two lines are `no app-home` and `no app clone`.

---

### Task 2: Clone the daily checkout without binding `btd` to it

**Files:**
- Read: `scripts/app-checkout.cjs`
- Create (outside the repo): `~/.local/state/BudgetTerminal/app` and `~/.local/state/BudgetTerminal/app-home.txt`

**Interfaces:**
- Consumes: `chooseDailyApp(setupRoot, options)` from `scripts/app-checkout.cjs`. `setupRoot` is `/home/wong2014/Documents/GitHub/Budget-Terminal-2.0`. Return value is `{ directory: string, status: 'current' | 'cloned' | 'ready' }`.
- Produces: `directory` equal to `/home/wong2014/.local/state/BudgetTerminal/app` when `XDG_STATE_HOME` is unset. `status` is `cloned` on the first run and `ready` if that clone already exists and is a clean `main`.

- [x] **Step 1: Refuse to treat either local checkout as the daily app**

Write this file outside the repo and run it. It loads `chooseDailyApp` from the worktree and passes the Documents path as `setupRoot`:

```bash
cat > /tmp/choose-budget-daily.cjs <<'EOF'
const { chooseDailyApp } = require('/home/wong2014/.t3/worktrees/Budget-Terminal-2.0/t3-8e8426e6-ade0f8fcb9ecc28c/scripts/app-checkout.cjs')
const setupRoot = '/home/wong2014/Documents/GitHub/Budget-Terminal-2.0'
const selected = chooseDailyApp(setupRoot)
if (selected.status === 'current') {
  console.error('Refusing to use the development checkout as the daily app.')
  process.exit(1)
}
if (selected.directory !== '/home/wong2014/.local/state/BudgetTerminal/app') {
  console.error('Unexpected daily directory: ' + selected.directory)
  process.exit(1)
}
process.stdout.write(selected.status + '\n' + selected.directory + '\n')
EOF
node /tmp/choose-budget-daily.cjs
```

If this worktree path no longer exists, change only the `require(...)` path to another checkout at `dd53b25f36b52924b0ca93d9a467d4ad088490b1` or later that contains `scripts/app-checkout.cjs`. Keep `setupRoot` as the Documents path.

Expected stdout is one of:

```text
cloned
/home/wong2014/.local/state/BudgetTerminal/app
```

or, when the clone was already a clean `main`:

```text
ready
/home/wong2014/.local/state/BudgetTerminal/app
```

The clone contacts `https://github.com/Wong-Zhen-Yi/Budget-Terminal.git` and can take several minutes. Expected failure text, if the daily directory exists and is not a clean `main`: `The daily app checkout is not a clean main branch. It was left unchanged.` Stop on that message. Do not delete the directory.

- [x] **Step 2: Check the clone and the untouched development checkout**

Run:

```bash
DAILY="$HOME/.local/state/BudgetTerminal/app"
git -C "$DAILY" status -sb
git -C "$DAILY" rev-parse HEAD
echo "app-home: $(cat "$HOME/.local/state/BudgetTerminal/app-home.txt")"
echo "=== documents unchanged ==="
DOC=/home/wong2014/Documents/GitHub/Budget-Terminal-2.0
{
  git -C "$DOC" rev-parse HEAD
  git -C "$DOC" status --porcelain --untracked-files=normal
  git -C "$DOC" diff origin/main --stat
} > /tmp/budget-terminal-documents-status-after-clone.txt
cmp /tmp/budget-terminal-documents-status.txt /tmp/budget-terminal-documents-status-after-clone.txt && echo "documents snapshot matches"
echo "=== btd unchanged ==="
cat "$HOME/.local/bin/btd"
```

Expected:

- Daily status is `## main...origin/main` with no modified files. If it prints `ahead` or `behind`, stop and do not fast-forward it by hand; `launchUpdate` in Task 4 is the only updater.
- `app-home.txt` is exactly `/home/wong2014/.local/state/BudgetTerminal/app` with no extra text. `chooseDailyApp` writes the path with `writeFileSync` and no trailing newline required; accept a single trimmed line equal to that path.
- `documents snapshot matches` is printed.
- `btd` still contains `/home/wong2014/Documents/GitHub/Budget-Terminal-2.0/scripts/launch-posix.sh`.

---

### Task 3: Point the shortcuts at the daily launcher

**Files:**
- Modify: `/home/wong2014/Desktop/Budget Terminal.desktop` (create)
- Modify: `/home/wong2014/.local/share/applications/budget-terminal.desktop`
- Delete: `/home/wong2014/Desktop/Budget Terminal 2.0.desktop`
- Modify: `/home/wong2014/.local/share/applications/budget-terminal-desktop.desktop` (its `Exec` and `Icon` only)
- Read: `scripts/install-linux-launcher.cjs` lines 27-55 for the entry text this task repeats

**Interfaces:**
- Consumes: daily directory `/home/wong2014/.local/state/BudgetTerminal/app` from Task 2.
- Produces: visible shortcuts whose `Exec` is `/bin/sh` plus the quoted daily launcher path. `btd` is not a product of this task.

- [x] **Step 1: Install the visible entries and retarget the hidden one**

```bash
cat > /tmp/install-budget-daily-shortcuts.cjs <<'EOF'
const { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { createHash } = require('node:crypto')
const { homedir } = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const daily = '/home/wong2014/.local/state/BudgetTerminal/app'
const home = homedir()
const quote = value => '"' + value.replace(/[\\"`$]/g, '\\$&').replace(/%/g, '%%') + '"'
const dailyLauncher = path.join(daily, 'launchers', 'linux', 'Launch Budget Terminal.sh')
const dailyIcon = path.join(daily, 'apps/desktop/resources/budget-terminal-icon.png')
const dailyEntry = `[Desktop Entry]\nType=Application\nName=Budget Terminal\nComment=Open Budget Terminal and update it from the published main branch\nExec=/bin/sh ${quote(dailyLauncher)}\nIcon=${dailyIcon.replace(/\\/g, '\\\\')}\nTerminal=false\nCategories=Office;Finance;\n`
const desktop = spawnSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8' })
const desktopDirectory = desktop.status === 0 && path.isAbsolute(desktop.stdout.trim())
  ? desktop.stdout.trim()
  : path.join(home, 'Desktop')
const destinations = [
  path.join(process.env.XDG_DATA_HOME || path.join(home, '.local/share'), 'applications/budget-terminal.desktop'),
  path.join(desktopDirectory, 'Budget Terminal.desktop'),
]

rmSync(path.join(desktopDirectory, 'Budget Terminal 2.0.desktop'), { force: true })

for (const destination of destinations) {
  mkdirSync(path.dirname(destination), { recursive: true })
  writeFileSync(destination, dailyEntry, { mode: 0o755 })
  chmodSync(destination, 0o755)
  const checksum = createHash('sha256').update(dailyEntry).digest('hex')
  spawnSync('gio', ['set', destination, 'metadata::trusted', 'true'], { stdio: 'ignore' })
  spawnSync('gio', ['set', '-t', 'string', destination, 'metadata::xfce-exe-checksum', checksum], { stdio: 'ignore' })
  process.stdout.write('Installed launcher: ' + destination + '\n')
}

const hidden = path.join(process.env.XDG_DATA_HOME || path.join(home, '.local/share'), 'applications/budget-terminal-desktop.desktop')
const previous = readFileSync(hidden, 'utf8')
const next = previous
  .replace(/^Exec=.*$/m, 'Exec=/bin/sh ' + quote(dailyLauncher))
  .replace(/^Icon=.*$/m, 'Icon=' + dailyIcon)
if (next === previous) {
  console.error('Hidden desktop entry did not contain Exec and Icon lines to retarget.')
  process.exit(1)
}
writeFileSync(hidden, next)
process.stdout.write('Retargeted hidden launcher: ' + hidden + '\n')
EOF
node /tmp/install-budget-daily-shortcuts.cjs
```

Expected stdout names three paths: the app-menu `budget-terminal.desktop`, `~/Desktop/Budget Terminal.desktop`, and the hidden `budget-terminal-desktop.desktop`.

- [x] **Step 2: Check every launcher path**

Run:

```bash
DAILY="$HOME/.local/state/BudgetTerminal/app/launchers/linux/Launch Budget Terminal.sh"
echo "=== visible and hidden exec ==="
grep '^Exec=' \
  "$HOME/Desktop/Budget Terminal.desktop" \
  "$HOME/.local/share/applications/budget-terminal.desktop" \
  "$HOME/.local/share/applications/budget-terminal-desktop.desktop"
echo "=== old desktop name gone ==="
test ! -e "$HOME/Desktop/Budget Terminal 2.0.desktop" && echo "old desktop entry removed"
echo "=== hidden file keeps its window class ==="
grep '^StartupWMClass=' "$HOME/.local/share/applications/budget-terminal-desktop.desktop"
grep '^NoDisplay=' "$HOME/.local/share/applications/budget-terminal-desktop.desktop"
echo "=== btd still on the documents checkout ==="
cat "$HOME/.local/bin/btd"
test -x "$DAILY" && echo "daily launcher exists"
```

Expected:

- Every `Exec=` line is `Exec=/bin/sh "/home/wong2014/.local/state/BudgetTerminal/app/launchers/linux/Launch Budget Terminal.sh"`.
- `old desktop entry removed` and `daily launcher exists` are printed.
- Hidden file still has `StartupWMClass=budget-terminal-desktop` and `NoDisplay=true`.
- `btd` still contains `/home/wong2014/Documents/GitHub/Budget-Terminal-2.0/scripts/launch-posix.sh`.
- `~/Desktop/Budget Terminal 3.0.desktop` is unread and unchanged.

---

### Task 4: Prove the daily checkout can update and the development checkout was not moved

**Files:**
- Read: `~/.local/state/BudgetTerminal/app/scripts/update.cjs`
- Test: the commands in this task

**Interfaces:**
- Consumes: the daily clone from Task 2 and the snapshot from Task 1.
- Produces: a `--launch` result of `current` or `updated` for the daily clone, and a skipped result for the Documents checkout.

- [x] **Step 1: Run the launch update check in the daily clone**

```bash
node "$HOME/.local/state/BudgetTerminal/app/scripts/update.cjs" --launch
```

Expected JSON is either `{"status":"current","revision":"<40 hex chars>"}` or `{"status":"updated","revision":"<40 hex chars>","previous":"<40 hex chars>"}`. Any `skipped` status means this plan failed. Do not open the Electron app in this step. The first real double-click still builds; that build is the existing launcher, not part of this change.

- [x] **Step 2: Run the same check in the development checkout and compare the snapshot**

```bash
node "/home/wong2014/Documents/GitHub/Budget-Terminal-2.0/scripts/update.cjs" --launch
DOC=/home/wong2014/Documents/GitHub/Budget-Terminal-2.0
{
  git -C "$DOC" rev-parse HEAD
  git -C "$DOC" status --porcelain --untracked-files=normal
  git -C "$DOC" diff origin/main --stat
} > /tmp/budget-terminal-documents-status-final.txt
cmp /tmp/budget-terminal-documents-status.txt /tmp/budget-terminal-documents-status-final.txt && echo "documents snapshot matches"
```

Expected: the Documents check prints `{"status":"skipped","reason":"This checkout has local changes. Commit, stash, or move them before updating."}` and `documents snapshot matches` is printed. That skip is the development tree staying put. The desktop shortcut no longer launches that tree.

- [x] **Step 3: Stop**

There is no commit. The application source on this branch stays unchanged.
