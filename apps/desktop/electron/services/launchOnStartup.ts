import path from 'node:path'
import { homedir } from 'node:os'

import { app } from 'electron'

import type { LaunchOnStartupStatus } from '../shared/contract.js'
import { BACKGROUND_FLAG } from '../shared/backgroundMode.js'
import { isDemoProfile } from './env.js'
import { autostartEnabled, autostartFile, setAutostart } from './linuxAutostart.js'
import {
  BACKGROUND_SERVICE_NAME,
  backgroundServiceEnabled,
  installBackgroundService,
  scheduleBackgroundServiceStart,
  uninstallBackgroundService,
} from './linuxBackgroundService.js'

/** The Run registry value Windows lists in Task Manager → Startup apps, and the Linux autostart entry name. */
const ENTRY_NAME = 'Budget Terminal'

/**
 * Source builds run Electron with the app folder as its argument, the way the launcher
 * starts them, so sign-in uses the most recent build without a terminal or rebuild.
 * The entry starts the headless background services (Mobile Access and Telegram; see
 * shared/backgroundMode.ts); opening Budget Terminal later shows the desktop. Electron quotes
 * each argument itself.
 */
function loginItem() {
  return { path: process.execPath, args: [app.getAppPath(), BACKGROUND_FLAG] }
}

/** Entries written before the background server opened the whole desktop at sign-in. They still count as on. */
function legacyLoginItem() {
  return { path: process.execPath, args: [app.getAppPath()] }
}

function unavailableReason(): string | undefined {
  if (isDemoProfile()) return 'Demo profiles cannot open at sign-in.'
  if (process.platform !== 'win32' && process.platform !== 'linux') return 'Available on Windows and Linux.'
  return undefined
}

function linuxCommand(item = loginItem()) {
  return {
    path: item.path,
    args: item.args,
    icon: path.join(app.getAppPath(), 'resources', 'budget-terminal-icon.png'),
    workingDirectory: app.getAppPath(),
  }
}

const sameArgs = (left: string[], right: string[]) =>
  left.length === right.length && left.every((value, index) => value.toLowerCase() === right[index].toLowerCase())

function linuxStartupEnabled(): boolean {
  const command = linuxCommand()
  // Prefer the systemd user unit; an older XDG desktop entry still counts until Settings rewrites it.
  return backgroundServiceEnabled(process.env, homedir(), command)
    || autostartEnabled(autostartFile(), linuxCommand())
    || autostartEnabled(autostartFile(), linuxCommand(legacyLoginItem()))
}

export function launchOnStartupStatus(): LaunchOnStartupStatus {
  const reason = unavailableReason()
  if (reason) return { supported: false, enabled: false, reason }
  if (process.platform === 'linux') {
    return { supported: true, enabled: linuxStartupEnabled() }
  }
  const item = loginItem()
  const legacy = legacyLoginItem()
  // `openAtLogin` only inspects the entry named after the AppUserModelId, so match this
  // entry by name and command. One disabled in Task Manager stays listed but no longer opens.
  const enabled = app.getLoginItemSettings(item).launchItems.some(entry => entry.name === ENTRY_NAME &&
    entry.path.toLowerCase() === item.path.toLowerCase() &&
    (sameArgs(entry.args, item.args) || sameArgs(entry.args, legacy.args)) && entry.enabled)
  return { supported: true, enabled }
}

export function configureLaunchOnStartup(enabled: unknown): LaunchOnStartupStatus {
  if (typeof enabled !== 'boolean') throw new Error('Choose whether Budget Terminal starts when you sign in.')
  const reason = unavailableReason()
  if (reason) throw new Error(reason)
  if (process.platform === 'linux') {
    const command = linuxCommand()
    if (enabled) {
      installBackgroundService(command)
      // Drop the older XDG entry so sign-in does not start two competing --background processes.
      setAutostart(autostartFile(), false, ENTRY_NAME, command)
    } else {
      uninstallBackgroundService()
      setAutostart(autostartFile(), false, ENTRY_NAME, command)
      setAutostart(autostartFile(), false, ENTRY_NAME, linuxCommand(legacyLoginItem()))
    }
  } else {
    // The Run value is keyed by name, so writing it replaces an older full-desktop entry.
    app.setLoginItemSettings({ ...loginItem(), name: ENTRY_NAME, openAtLogin: enabled })
  }
  return launchOnStartupStatus()
}

/**
 * Closing the desktop (or restarting onto a new build) returns to the systemd-managed phone
 * server when Launch on startup installed it, so crash restart keeps applying in-session.
 */
export function returnToBackgroundService(): boolean {
  if (process.platform !== 'linux') return false
  return scheduleBackgroundServiceStart()
}

export { BACKGROUND_SERVICE_NAME }
