import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  createIdleController, idleSettingsChange, normalizeIdleSettings,
  type IdleActivitySource, type IdleController, type IdleModeSettings, type IdleModeStatus,
} from '../shared/idleMode.js'

/**
 * Main-process owner of low-resource idle mode. The preference is per computer, so it lives
 * beside mobile-access.json in the Electron profile rather than in synced settings.
 * Electron is reached only through `startIdleMode`'s arguments, so offline probes can load
 * this module with a temporary directory and a fake clock.
 */

const FILE = 'idle-mode.json'
const listeners = new Set<(status: IdleModeStatus) => void>()
const forward = (status: IdleModeStatus) => { for (const listener of listeners) listener(status) }
let controller: IdleController = createIdleController({ onChange: forward })
let file = ''
let loading: Promise<void> | undefined
let writes = Promise.resolve()

async function readIdleSettings(path: string): Promise<{ settings: IdleModeSettings; saved: boolean }> {
  try {
    return { settings: normalizeIdleSettings(JSON.parse(await readFile(path, 'utf8'))), saved: true }
  } catch (error) {
    // No file means the defaults; an unreadable file keeps the defaults and says so in Settings.
    return { settings: normalizeIdleSettings(undefined), saved: (error as NodeJS.ErrnoException).code === 'ENOENT' }
  }
}

/** Atomic replace so a crash mid-write never leaves a half-written preference. */
async function writeIdleSettings(path: string, settings: IdleModeSettings): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify({ enabled: settings.enabled, timeoutMinutes: settings.timeoutMinutes })}\n`, { mode: 0o600 })
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

export interface IdleModeHost {
  /** The Electron profile directory (app.getPath('userData')). */
  directory: string
  now?: () => number
  onChange?: (status: IdleModeStatus) => void
}

/** Load the saved preference and start tracking. Activity noted before this resolves still counts. */
export function startIdleMode(host: IdleModeHost): Promise<void> {
  file = join(host.directory, FILE)
  const previous = controller
  const earlier = previous.status()
  controller = createIdleController({ now: host.now, onChange: status => { host.onChange?.(status); forward(status) } })
  previous.stop()
  if (earlier.lastMobileActivity) controller.noteActivity('mobile')
  return loading = (async () => {
    const { settings, saved } = await readIdleSettings(file)
    controller.configure(settings, saved)
  })()
}

export async function idleModeStatus(): Promise<IdleModeStatus> {
  await loading
  return controller.status()
}

export async function configureIdleMode(value: unknown): Promise<IdleModeStatus> {
  await loading
  const next = idleSettingsChange(controller.status(), value)
  const change = writes.then(async () => {
    let saved = true
    try { if (file) await writeIdleSettings(file, next) } catch { saved = false }
    // Apply the choice for this session even if the disk refused it; Settings shows the failure.
    controller.configure(next, saved)
    return controller.status()
  })
  writes = change.then(() => undefined, () => undefined)
  return change
}

export function noteIdleActivity(source: IdleActivitySource): void {
  controller.noteActivity(source)
}

/** Re-check after the system resumes or unlocks: sleep counts as inactivity. */
export function evaluateIdleMode(): void {
  controller.evaluate()
}

export const isDesktopIdle = () => controller.status().desktopIdle
export const isAppIdle = () => controller.status().appIdle

export function subscribeIdleMode(listener: (status: IdleModeStatus) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * Periodic main-process work with an idle cadence: runs `task` every `activeMs`, but at most
 * every `idleMs` while the app is idle (no desktop or phone use for the timeout). When the app
 * wakes, an overdue task runs at once instead of waiting for its next tick. Returns a stop
 * function. This is the one place main-process cadence follows idle mode.
 */
export function idleAwareInterval(task: () => void, activeMs: number, idleMs: number): () => void {
  let lastRun = Date.now()
  const run = () => { lastRun = Date.now(); task() }
  const timer = setInterval(() => {
    if (controller.status().appIdle && Date.now() - lastRun < idleMs) return
    run()
  }, activeMs)
  timer.unref?.()
  const stopWake = subscribeIdleMode(status => {
    if (!status.appIdle && Date.now() - lastRun >= activeMs) run()
  })
  return () => { clearInterval(timer); stopWake() }
}

export function stopIdleMode(): void {
  controller.stop()
}
