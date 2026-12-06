import path from 'node:path'

import { app } from 'electron'

import type { LaunchOnStartupStatus } from '../shared/contract.js'
import { BACKGROUND_FLAG } from '../shared/backgroundMode.js'
import { autostartEnabled, autostartFile, setAutostart } from './linuxAutostart.js'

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
  if (process.env.BUDGET_TERMINAL_DEMO_DIR) return 'Demo profiles cannot open at sign-in.'
  if (process.platform !== 'win32' && process.platform !== 'linux') return 'Available on Windows and Linux.'
  return undefined
}

function linuxCommand(item = loginItem()) {
  return { ...item, icon: path.join(app.getAppPath(), 'resources', 'budget-terminal-icon.png') }
}

const sameArgs = (left: string[], right: string[]) =>
  left.length === right.length && left.every((value, index) => value.toLowerCase() === right[index].toLowerCase())

export function launchOnStartupStatus(): LaunchOnStartupStatus {
  const reason = unavailableReason()
  if (reason) return { supported: false, enabled: false, reason }
  if (process.platform === 'linux') {
    const file = autostartFile()
    return { supported: true, enabled: autostartEnabled(file, linuxCommand()) || autostartEnabled(file, linuxCommand(legacyLoginItem())) }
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
  if (process.platform === 'linux') setAutostart(autostartFile(), enabled, ENTRY_NAME, linuxCommand())
  // The Run value is keyed by name, so writing it replaces an older full-desktop entry.
  else app.setLoginItemSettings({ ...loginItem(), name: ENTRY_NAME, openAtLogin: enabled })
  return launchOnStartupStatus()
}
