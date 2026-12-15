// Keeps the running app aware of updates, like the launcher does at every start (docs/updates.md).
// - A Git checkout (source channel) checks the published main branch. The launcher installs and builds
//   updates, so Restart to update runs the platform's `restart` command, which applies the update first.
// - A packaged build (packaged channel) checks the release manifest, downloads its package in the
//   background and installs it on Restart to update.
// It checks a few minutes after startup, so startup preloading keeps the network first, then every four hours.
// When a check finds an installable update it opens the install dialog once per published commit.
import { app, BrowserWindow, dialog } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, open, rename } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

import { BUILD_CHANNEL, BUILD_COMMIT } from '../buildInfo.js'
import {
  describePackagedCheck, describePackagedFailure, describeSourceCheck, packagedReady,
  shortCommit, shouldPromptForUpdate, updateChoiceButtons, type UpdateSummary,
} from '../shared/appUpdate.js'
import { CHANNELS, type AppUpdateStatus } from '../shared/contract.js'
import { checkPackagedUpdate, downloadPackagedUpdate, installPlan, PackagedUpdateError, type PackageAsset } from './packagedUpdates.js'

type UpdateScripts = typeof import('../../../../scripts/update.cjs')

const FIRST_CHECK_MS = 3 * 60_000
const CHECK_EVERY_MS = 4 * 60 * 60_000

const requireScript = createRequire(import.meta.url)
const channel = app.isPackaged ? 'packaged' : 'source'
const checkoutRoot = resolve(app.getAppPath(), '..', '..')
const demo = Boolean(process.env.BUDGET_TERMINAL_DEMO_DIR)
// electron-vite dev: the launcher's restart would replace the live session with a production build.
const devServer = !app.isPackaged && Boolean(process.env.ELECTRON_RENDERER_URL)

let scripts: UpdateScripts | null | undefined
function updateScripts(): UpdateScripts | null {
  if (scripts === undefined) {
    try { scripts = requireScript(join(checkoutRoot, 'scripts', 'update.cjs')) as UpdateScripts } catch { scripts = null }
  }
  return scripts
}

const skipped = () => {
  const value = process.env.BUDGET_TERMINAL_SKIP_UPDATES
  return Boolean(value) && value !== '0'
}

let status: AppUpdateStatus = {
  channel,
  releaseChannel: app.isPackaged ? BUILD_CHANNEL : undefined,
  appVersion: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  state: 'idle', currentCommit: BUILD_COMMIT, latestCommit: null, checkedAt: null,
  message: BUILD_COMMIT
    ? `Automatic update checks start a few minutes after launch (build ${shortCommit(BUILD_COMMIT)}).`
    : 'Automatic update checks start a few minutes after launch.',
  canRestart: false, canCheck: !demo,
}
let running: Promise<AppUpdateStatus> | null = null
let restarting = false
let prompting = false
/** Last published commit the install dialog already offered, so Later does not nag every four hours. */
let promptedCommit: string | null = null
let staged: { commit: string; asset: PackageAsset; file: string } | null = null
let timers: Array<ReturnType<typeof setTimeout>> = []

function publish(next: Partial<AppUpdateStatus>): AppUpdateStatus {
  status = { ...status, ...next }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(CHANNELS.appUpdateChanged, status)
  }
  return status
}

const finished = (summary: UpdateSummary): AppUpdateStatus => publish({ ...summary, checkedAt: new Date().toISOString() })
const failure = (message: string): AppUpdateStatus => publish({ state: 'failed', message, canRestart: false, checkedAt: new Date().toISOString() })

async function checkSource(): Promise<AppUpdateStatus> {
  const updater = updateScripts()
  if (!updater) return failure('Updates need the Git checkout Budget Terminal was built from.')
  try {
    const result = await updater.createUpdater(checkoutRoot).check()
    const failedCommit = updater.readUpdateState().failed
    return finished(describeSourceCheck(result, { failedCommit, canRestart: !devServer }))
  } catch (error) {
    return failure(updater.updateErrorMessage(error))
  }
}

async function checkPackaged(): Promise<AppUpdateStatus> {
  const updatesDirectory = join(app.getPath('userData'), 'updates')
  try {
    const result = await checkPackagedUpdate({
      currentCommit: BUILD_COMMIT,
      releaseChannel: BUILD_CHANNEL,
      cacheDirectory: updatesDirectory,
    })
    if (result.status !== 'available') {
      staged = null
      return finished(describePackagedCheck(result))
    }
    if (staged?.commit === result.commit && staged.asset.sha256 === result.asset.sha256 &&
        staged.asset.name === result.asset.name && staged.asset.size === result.asset.size) {
      const ready = packagedReady(result.commit)
      return finished(result.fromCache
        ? { ...ready, message: `${ready.message} Using the last successful check while the update source is unavailable.` }
        : ready)
    }
    publish(describePackagedCheck(result))
    const retainCommits = [result.previousCommit, staged?.commit].filter((value): value is string => Boolean(value))
    const file = await downloadPackagedUpdate({
      commit: result.commit, asset: result.asset, directory: updatesDirectory, releaseChannel: BUILD_CHANNEL, retainCommits,
    })
    staged = { commit: result.commit, asset: result.asset, file }
    return finished(packagedReady(result.commit))
  } catch (error) {
    const message = error instanceof PackagedUpdateError ? error.message : 'The update check did not finish. It will run again later.'
    return finished(describePackagedFailure(message, staged?.commit))
  }
}

/** Runs one check; concurrent callers share it. */
export function checkAppUpdates(): Promise<AppUpdateStatus> {
  if (restarting) return Promise.resolve(status)
  if (demo) {
    return Promise.resolve(publish({
      state: 'off', canRestart: false, canCheck: false,
      message: BUILD_COMMIT
        ? `Demo profiles do not update (build ${shortCommit(BUILD_COMMIT)}).`
        : 'Demo profiles do not update.',
    }))
  }
  running ??= (async () => {
    publish({ state: 'checking', message: 'Checking for updates…', canRestart: false })
    return channel === 'packaged' ? checkPackaged() : checkSource()
  })().finally(() => { running = null })
  return running
}

export function appUpdateStatus(): AppUpdateStatus {
  return status
}

function updateWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused && !focused.isDestroyed()) return focused
  return BrowserWindow.getAllWindows().find(window => !window.isDestroyed()) ?? null
}

const updateDialog = (window: BrowserWindow, type: 'info' | 'error', message: string, detail?: string) =>
  dialog.showMessageBox(window, { type, title: 'Budget Terminal Updates', message, detail })

/** Settings or a background check: offer Restart to update / Install update for an installable result. */
async function offerInstallableUpdate(window: BrowserWindow, result: AppUpdateStatus): Promise<void> {
  if (result.latestCommit) promptedCommit = result.latestCommit
  if (prompting || restarting || window.isDestroyed()) return
  prompting = true
  try {
    const choice = await dialog.showMessageBox(window, {
      type: 'info', title: 'Budget Terminal Updates', message: 'A Budget Terminal update is available.', detail: result.message,
      buttons: updateChoiceButtons(result.canRestart), defaultId: 0, cancelId: 1,
    })
    if (choice.response !== 0 || window.isDestroyed()) return
    if (result.canRestart) {
      await restartToUpdate().catch(error => updateDialog(window, 'error', 'Budget Terminal could not restart to update.',
        error instanceof Error ? error.message : undefined))
      return
    }
    const updater = updateScripts()
    if (!updater) return
    try {
      const source = updater.createUpdater(checkoutRoot)
      await source.install(await source.check())
      if (!window.isDestroyed()) await updateDialog(window, 'info', 'Budget Terminal source updated.', updater.reopenMessage)
    } catch (error) {
      if (!window.isDestroyed()) await updateDialog(window, 'error', 'Budget Terminal update failed.', updater.updateErrorMessage(error))
    }
  } finally {
    prompting = false
  }
}

/** Background checks open the install dialog once per published commit. */
async function promptIfUpdateReady(result: AppUpdateStatus): Promise<void> {
  if (!shouldPromptForUpdate(result, promptedCommit) || prompting || restarting) return
  const window = updateWindow()
  if (!window) return
  await offerInstallableUpdate(window, result)
}

/** Starts the background checks. Demo profiles, the dev server and BUDGET_TERMINAL_SKIP_UPDATES=1 check only on request. */
export function startAppUpdates(): () => void {
  if (demo) {
    publish({
      state: 'off', canCheck: false,
      message: BUILD_COMMIT
        ? `Demo profiles do not update (build ${shortCommit(BUILD_COMMIT)}).`
        : 'Demo profiles do not update.',
    })
  }
  else if (devServer) publish({ state: 'off', message: 'Live development does not check for updates by itself.' })
  else if (skipped()) publish({ state: 'off', message: 'Automatic update checks are turned off by BUDGET_TERMINAL_SKIP_UPDATES.' })
  else {
    const check = () => { void checkAppUpdates().then(result => promptIfUpdateReady(result)) }
    const first = setTimeout(check, FIRST_CHECK_MS)
    const every = setInterval(check, CHECK_EVERY_MS)
    first.unref()
    every.unref()
    timers = [first, every]
  }
  return () => {
    for (const timer of timers) clearTimeout(timer)
    timers = []
  }
}

// Wait for failures that happen before the launcher closes this window, including spawn errors.
async function waitForLauncher(child: ChildProcess): Promise<void> {
  const [code] = await once(child, 'exit').catch(() => {
    throw new Error('The launcher could not start. Check the launcher installation and try again.')
  })
  // On a successful restart the launcher waits for this process to exit before building.
  throw new Error(code === 0
    ? 'The launcher exited before closing Budget Terminal. Try checking for updates again.'
    : 'The launcher could not restart Budget Terminal. See the launcher output and try again.')
}

// Runs the platform's restart command, which closes this app after its saves, applies the update, builds
// and reopens it. Windows shows its console so build output stays visible; elsewhere it writes a log.
async function restartThroughLauncher(): Promise<void> {
  const updater = updateScripts()
  if (!updater) throw new Error('The launcher scripts are missing from this checkout.')
  await updater.createUpdater(checkoutRoot).assertClean()
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('BUDGET_TERMINAL_OPEN_') && key !== 'ELECTRON_RUN_AS_NODE'))
  // The user explicitly requested an update, even if automatic checks are disabled.
  delete env[updater.skipVariable]
  if (process.platform === 'win32') {
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(checkoutRoot, 'scripts', 'launch-windows.ps1'), 'restart'], {
      cwd: checkoutRoot, env, detached: true, stdio: 'ignore', windowsHide: false,
    })
    child.unref()
    await waitForLauncher(child)
    return
  }
  const logs = join(updater.updateStateDirectory(), 'launcher-logs')
  await mkdir(logs, { recursive: true })
  const log = await open(join(logs, `update-restart-${Date.now()}.log`), 'a')
  try {
    const child = spawn('/bin/sh', [join(checkoutRoot, 'scripts', 'launch-posix.sh'), 'restart'], {
      cwd: checkoutRoot, env, detached: true, stdio: ['ignore', log.fd, log.fd],
    })
    child.unref()
    await waitForLauncher(child)
  } finally {
    await log.close()
  }
}

async function installPackaged(): Promise<void> {
  if (!staged) throw new PackagedUpdateError('No downloaded update is ready. Check for updates again.')
  const plan = installPlan({ kind: staged.asset.kind, file: staged.file, appImage: process.env.APPIMAGE })
  if (plan.type === 'run') {
    const installer = spawn(plan.command, plan.args, { detached: true, stdio: 'ignore' })
    await once(installer, 'spawn')
    installer.unref()
    app.quit()
    return
  }
  // Replace the AppImage in one rename, then start the new file once this process has saved and exited.
  const next = `${plan.to}.update`
  await copyFile(plan.from, next)
  await chmod(next, 0o755)
  await rename(next, plan.to)
  app.relaunch({ execPath: plan.to, args: process.argv.slice(1) })
  app.quit()
}

export async function restartToUpdate(): Promise<void> {
  if (!status.canRestart || restarting) throw new Error('No update is ready to install.')
  restarting = true
  const previous = status
  publish({ message: 'Closing Budget Terminal to install the update…', canRestart: false })
  try {
    if (channel === 'packaged') await installPackaged()
    else await restartThroughLauncher()
  } catch (error) {
    const message = error instanceof Error && !('code' in error) ? error.message : 'The update could not start.'
    publish(channel === 'packaged' ? { ...previous, message } : { state: 'failed', canRestart: false, message })
    throw new Error(message)
  } finally {
    restarting = false
  }
}

/** Settings → Check for updates: checks now and offers the next step in a dialog. */
export async function checkForUpdates(window: BrowserWindow): Promise<void> {
  if (restarting || !status.canCheck) return
  // Restart / Install already know the update; skip a second network check before the confirm dialog.
  const known = status.state === 'available' || status.state === 'ready'
  const result = known ? status : await checkAppUpdates()
  if (window.isDestroyed()) return
  if (result.state === 'failed') {
    await updateDialog(window, 'error', 'Budget Terminal could not check for updates.', result.message)
    return
  }
  const installable = result.state === 'available' || result.state === 'ready'
  if (!installable) {
    await updateDialog(window, 'info', result.message)
    return
  }
  // The dev server cannot restart through the launcher: fast-forward the checkout as before.
  await offerInstallableUpdate(window, result)
}
