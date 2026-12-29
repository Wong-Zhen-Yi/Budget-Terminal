import { app, safeStorage } from 'electron'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TelegramService, telegramConfigSchema } from './telegram.js'
import { isDemoProfile } from './env.js'
import { telegramMobileLink } from './mobileHost.js'

/**
 * Lightweight Telegram host shared by the desktop app and `--background` mode.
 *
 * Keeps data services, CLI workers and MCP dispatch unloaded until a Telegram message actually
 * needs research, `/new` or `/model`. That lets sign-in startup poll Telegram alongside Mobile
 * Access without opening a window or loading the rest of the app.
 */
let telegram: TelegramService | null = null
let startup: Promise<void> | null = null
let prepareServices: (() => Promise<void>) | undefined
let restartHandler: (() => void) | undefined
let flushWorker: (() => Promise<void>) | null = null

export interface TelegramHostOptions {
  prepareServices?: () => Promise<void>
  restart?: () => void
}

export function configureTelegramHost(options: TelegramHostOptions) {
  prepareServices = options.prepareServices
  restartHandler = options.restart
}

export function registerTelegramWorkerFlush(flush: () => Promise<void>) {
  flushWorker = flush
}

function defaultRestart() {
  if (isDemoProfile()) return undefined
  return () => {
    if (restartHandler) {
      restartHandler()
      return
    }
    app.relaunch()
    // The desktop window can delay closing to flush its cache, including on macOS.
    app.once('window-all-closed', () => app.quit())
    app.quit()
  }
}

export function telegramAgent() {
  if (!telegram) {
    const path = join(app.getPath('userData'), 'telegram-settings.bin')
    telegram = new TelegramService({
      load: async () => {
        let bytes: Buffer
        try { bytes = await readFile(path) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
        if (!safeStorage.isEncryptionAvailable()) throw new Error('OS encryption unavailable.')
        return JSON.parse(safeStorage.decryptString(bytes))
      },
      save: async config => {
        if (!config) { await rm(path, { force: true }); return }
        if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
          throw new Error('OS credential encryption is unavailable. Enable the system keyring before connecting Telegram.')
        }
        const bytes = safeStorage.encryptString(JSON.stringify(telegramConfigSchema.parse(config)))
        await writeFile(path + '.tmp', bytes, { mode: 0o600 })
        await rename(path + '.tmp', path)
      },
      reset: async () => (await import('./agentsHost.js')).resetTelegramWorker(),
      command: async (command, argument) => (await import('./agentsHost.js')).runTelegramResearchCommand(command, argument),
      models: async () => (await import('./agentsHost.js')).listTelegramModels(),
      mobileLink: telegramMobileLink,
      restart: defaultRestart(),
      screenshot: async (page, signal) => {
        await prepareServices?.()
        return (await import('./agentsHost.js')).captureTelegramScreenshot(page, signal)
      },
      reply: async (text, signal) => {
        await prepareServices?.()
        return (await import('./agentsHost.js')).replyToTelegramResearch(text, signal)
      },
    })
  }
  return telegram
}

export function startTelegram() {
  return startup ??= telegramAgent().initialize()
}

export function telegramReceiving() {
  return telegram?.receiving() ?? false
}

export function telegramHasShutdownWork() {
  return Boolean(telegram?.receiving() || flushWorker)
}

export function telegramIdle(quietMs: number, now = Date.now()) {
  return telegram ? telegram.isIdle(quietMs, now) : true
}

export async function stopTelegram() {
  await telegram?.close()
  await flushWorker?.()
}

export function resetTelegramHostState() {
  void telegram?.close()
  startup = null
}
