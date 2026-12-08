import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

/**
 * Linux Launch on startup installs a systemd --user unit that runs
 * `electron <app> --background` at sign-in (WantedBy=default.target), with Restart=on-failure
 * so a crash brings Mobile Access back without opening the desktop. Kept free of Electron
 * imports so probes can exercise the unit file in a temporary profile.
 *
 * Restart=on-failure ignores clean exits and SIGTERM, so handing off to the desktop,
 * an idle exit (Mobile Access and Telegram off), and `btd restart` do not loop.
 */
export const BACKGROUND_SERVICE_NAME = 'budget-terminal-background.service'
export const BACKGROUND_SERVICE_DESCRIPTION = 'Budget Terminal phone server'

export interface BackgroundServiceCommand {
  path: string
  args: string[]
  workingDirectory?: string
}

function configHome(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return environment.XDG_CONFIG_HOME && path.isAbsolute(environment.XDG_CONFIG_HOME)
    ? environment.XDG_CONFIG_HOME
    : path.join(home, '.config')
}

export function backgroundServiceDir(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return path.join(configHome(environment, home), 'systemd', 'user')
}

export function backgroundServiceFile(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return path.join(backgroundServiceDir(environment, home), BACKGROUND_SERVICE_NAME)
}

export function backgroundServiceWantsLink(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return path.join(backgroundServiceDir(environment, home), 'default.target.wants', BACKGROUND_SERVICE_NAME)
}

/**
 * systemd ExecStart quoting: double-quote each argument, turn `%` into `%%` and `$` into `$$`
 * (unit-file specifiers / env expansion), then escape `"` and `\`.
 */
export function execStartArgument(value: string): string {
  if (/[\0\n\r]/.test(value)) throw new Error('The Budget Terminal path cannot be used in a systemd user unit.')
  // Replacement strings treat `$$` as one `$`, so emit four dollars to keep two in the unit file.
  return '"' + value.replace(/%/g, '%%').replace(/\$/g, '$$$$').replace(/[\\"]/g, '\\$&') + '"'
}

/** Escape systemd path-setting values (`WorkingDirectory=`) the same way as ExecStart args without quotes. */
export function systemdPathValue(value: string): string {
  if (/[\0\n\r]/.test(value)) throw new Error('The Budget Terminal path cannot be used in a systemd user unit.')
  return value.replace(/%/g, '%%').replace(/\$/g, '$$$$')
}

export function execStartLine(command: BackgroundServiceCommand): string {
  return [command.path, ...command.args].map(execStartArgument).join(' ')
}

export function backgroundServiceUnit(command: BackgroundServiceCommand): string {
  // ExecStart uses absolute paths, so WorkingDirectory is optional. systemd path settings do not
  // strip shell quotes the way ExecStart does, and a quoted WorkingDirectory fails as "not absolute".
  const workingDirectory = command.workingDirectory
  const workingDirectoryLine = workingDirectory && !/[\s"\\]/.test(workingDirectory)
    ? [`WorkingDirectory=${systemdPathValue(workingDirectory)}`]
    : []
  return [
    '[Unit]',
    `Description=${BACKGROUND_SERVICE_DESCRIPTION}`,
    // Cap crash loops when this checkout's Electron sandbox is not set up yet.
    'StartLimitIntervalSec=60',
    'StartLimitBurst=3',
    '',
    '[Service]',
    'Type=exec',
    ...workingDirectoryLine,
    `ExecStart=${execStartLine(command)}`,
    'Environment=PATH=/usr/bin:/bin',
    'UMask=0077',
    'Restart=on-failure',
    'RestartSec=5',
    // Only the main Electron process is the unit PID; helpers die with it on a clean quit.
    'KillMode=control-group',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n')
}

function unitValues(text: string): Map<string, string> {
  const values = new Map<string, string>()
  let section = ''
  for (const line of text.split(/\r?\n/)) {
    const header = /^\[(.+)\]\s*$/.exec(line)
    if (header) {
      section = header[1]
      continue
    }
    if (section !== 'Service' && section !== 'Install') continue
    const pair = /^([A-Za-z0-9-]+)\s*=\s*(.*)$/.exec(line)
    // ExecStart can appear more than once when a drop-in clears it; last wins for our unit file.
    if (pair) values.set(pair[1], pair[2])
  }
  return values
}

/** True when this build's unit is installed and enabled for default.target. */
export function backgroundServiceEnabled(
  environment: NodeJS.ProcessEnv = process.env,
  home = homedir(),
  command?: BackgroundServiceCommand,
): boolean {
  const file = backgroundServiceFile(environment, home)
  const wants = backgroundServiceWantsLink(environment, home)
  if (!existsSync(file) || !existsSync(wants)) return false
  if (!command) return true
  try {
    const values = unitValues(readFileSync(file, 'utf8'))
    return values.get('ExecStart') === execStartLine(command)
  } catch {
    return false
  }
}

export function writeBackgroundServiceUnit(
  file: string,
  command: BackgroundServiceCommand,
): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, backgroundServiceUnit(command), { mode: 0o644 })
}

/** Enable by writing the unit and the default.target.wants symlink (what `systemctl enable` does for a user unit). */
export function enableBackgroundServiceFiles(
  environment: NodeJS.ProcessEnv,
  home: string,
  command: BackgroundServiceCommand,
): void {
  const file = backgroundServiceFile(environment, home)
  writeBackgroundServiceUnit(file, command)
  const wants = backgroundServiceWantsLink(environment, home)
  mkdirSync(path.dirname(wants), { recursive: true })
  try { rmSync(wants, { force: true }) } catch { /* replace */ }
  symlinkSync(file, wants)
}

export function disableBackgroundServiceFiles(
  environment: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): void {
  const file = backgroundServiceFile(environment, home)
  const wants = backgroundServiceWantsLink(environment, home)
  try { rmSync(wants, { force: true }) } catch { /* absent */ }
  try { rmSync(file, { force: true }) } catch { /* absent */ }
}

export type SystemctlUser = (args: string[]) => { status: number; stderr: string }

/** Talk to the calling user's systemd. Failures surface as non-zero status for the caller. */
export function systemctlUser(args: string[]): { status: number; stderr: string } {
  const result = spawnSync('systemctl', ['--user', ...args], {
    encoding: 'utf8',
    timeout: 30_000,
    env: process.env,
  })
  if (result.error) return { status: 1, stderr: result.error.message }
  return { status: result.status ?? 1, stderr: (result.stderr || result.stdout || '').trim() }
}

/**
 * Install, enable and start the phone-server unit. `daemon-reload` picks up a rewritten ExecStart
 * after a checkout move. Starting now covers the case where Settings is toggled without a re-login.
 */
export function installBackgroundService(
  command: BackgroundServiceCommand,
  run: SystemctlUser = systemctlUser,
  environment: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): void {
  enableBackgroundServiceFiles(environment, home, command)
  const reload = run(['daemon-reload'])
  if (reload.status !== 0) throw new Error(reload.stderr || 'systemctl daemon-reload failed.')
  const enable = run(['enable', BACKGROUND_SERVICE_NAME])
  if (enable.status !== 0) throw new Error(enable.stderr || 'systemctl enable failed.')
  // Start now so Hermes /pair works without waiting for the next sign-in. Ignore failure when
  // the desktop already holds the single-instance lock; the unit stays enabled for login.
  run(['start', BACKGROUND_SERVICE_NAME])
}

/** Stop and remove the phone-server unit so sign-in no longer starts it. */
export function uninstallBackgroundService(
  run: SystemctlUser = systemctlUser,
  environment: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): void {
  // disable --now is best-effort: the unit may already be absent or inactive.
  run(['disable', '--now', BACKGROUND_SERVICE_NAME])
  disableBackgroundServiceFiles(environment, home)
  run(['daemon-reload'])
}

/**
 * After the desktop quits, start the user unit once the single-instance lock is free.
 * Used when returning to background or restarting onto a new build while Launch on startup is on.
 */
export function scheduleBackgroundServiceStart(
  delayMs = 1_000,
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!backgroundServiceEnabled(environment)) return false
  const child = spawn(
    'sh',
    ['-c', `sleep ${Math.max(0, delayMs) / 1000}; exec systemctl --user start ${BACKGROUND_SERVICE_NAME}`],
    { detached: true, stdio: 'ignore', env: environment },
  )
  child.unref()
  return true
}
