import { app, BrowserWindow, Notification, shell } from 'electron'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { NotificationCenter } from './notifications.js'
import type { AppNotification, NotificationCommand } from '../shared/notifications.js'
import { failed, ok } from '../shared/envelope.js'
import { isYouTubePipWindow } from './youtubePlayer.js'

export const NOTIFICATION_APP_ID = 'BudgetTerminal.Desktop'
const desktopNotifications = new Set<Notification>()
let onClick: (() => void) | null = null
// The notification probe bundles this file as CommonJS, where import.meta.url is empty.
const requireScript = createRequire(typeof __filename === 'string' ? __filename : import.meta.url)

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

export function configureDesktopNotifications() {
  if (process.platform !== 'win32') return
  app.setAppUserModelId(NOTIFICATION_APP_ID)
  // The double-click launcher runs an unpackaged Electron app. Register its identity
  // in a per-user Start Menu shortcut so Windows can attribute native toasts.
  try {
    const directory = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    mkdirSync(directory, { recursive: true })
    const target = shortcutTarget()
    if (!shell.writeShortcutLink(join(directory, 'Budget Terminal.lnk'), 'create', {
      target: target.target, args: target.args, cwd: target.cwd,
      description: 'Budget Terminal', appUserModelId: NOTIFICATION_APP_ID,
      icon: join(app.getAppPath(), 'resources/budget-terminal-icon.ico'), iconIndex: 0,
    })) throw new Error('Windows could not register the Start Menu shortcut.')
  } catch (error) { notificationCenter.setupError = String(error) }
}

function deliver(value: AppNotification) {
  if (!Notification.isSupported()) return Promise.reject(new Error('Desktop notifications are unavailable on this system.'))
  return new Promise<void>((resolve, reject) => {
    const notification = new Notification({ title: value.title, body: value.body, silent: false })
    desktopNotifications.add(notification)
    const timer = setTimeout(() => {
      notification.close()
      desktopNotifications.delete(notification)
      reject(new Error('Desktop delivery was not confirmed. Check Windows Settings → System → Notifications and Do not disturb.'))
    }, 5000)
    notification.once('show', () => { clearTimeout(timer); resolve() })
    notification.once('failed', (_event, error) => { clearTimeout(timer); desktopNotifications.delete(notification); reject(new Error(error)) })
    notification.once('close', () => desktopNotifications.delete(notification))
    notification.once('click', () => {
      const window = BrowserWindow.getAllWindows().find(window => !window.isDestroyed() && !isYouTubePipWindow(window))
      if (window && !window.isDestroyed()) {
        if (window.isMinimized()) window.restore()
        window.show(); window.focus()
        onClick?.()
      }
    })
    notification.show()
  })
}
export const notificationCenter = new NotificationCenter({ deliver, supported: () => Notification.isSupported() })
export function onNotificationClick(listener: (() => void) | null) { onClick = listener }
export async function notificationsStatus() {
  try { await notificationCenter.initialize(); return ok(notificationCenter.snapshot(), 'Notifications') }
  catch (error) { return failed(notificationCenter.snapshot(), String(error), 'Notifications') }
}
export async function notificationsCommand(command: NotificationCommand) {
  try { return ok(await notificationCenter.command(command), 'Notifications') }
  catch (error) { return failed(notificationCenter.snapshot(), String(error), 'Notifications') }
}
export async function closeNotifications() {
  await notificationCenter.close()
  for (const notification of desktopNotifications) notification.close()
  desktopNotifications.clear()
}
