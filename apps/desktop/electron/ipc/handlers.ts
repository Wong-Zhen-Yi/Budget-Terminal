import { app, BrowserWindow, clipboard, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listVersions, versionPath } from '../services/backupHistory.js'
import { AUTOMATIC_BACKUP_FILENAME, EXPORT_SAVED_DATA_TITLE, IMPORT_SAVED_DATA_TITLE } from '../services/automaticBackup.js'
import type { Envelope, LocalModelSearch, MaintenanceAction, MaintenanceResult, StoredDataVerification, WindowAction } from '../shared/contract.js'
import { CHANNELS } from '../shared/contract.js'
import { ok } from '../shared/envelope.js'
import { yahooProvider } from '../services/provider.js'
import { verifyStoredData } from '../services/portfolioStore.js'
import { downloadFileName } from '../shared/downloadName.js'
import { isSafeExternalUrl } from '../services/urls.js'
import { registerServiceHandlers } from './serviceHandlers.js'
import { cancelMcpCall, configureMcp, getMcpStatus, testMcpConnection } from '../mcp/host.js'
import { publishSavedDataChanged, subscribeSavedDataChanged } from '../services/savedDataEvents.js'
import { articleFilename } from '../shared/articles.js'
import { articlePdfRequestSchema, writeArticlePdfs } from '../services/articlePdf.js'
import { agentsCommand, agentsImage, agentsStatus, closeAgents, refreshLocalAgentRuntime, chooseLocalModel } from '../services/agentsHost.js'
import type { AgentsCommand } from '../shared/agents.js'
import { rendererCacheFlushed } from '../services/rendererCacheShutdown.js'
import { notificationsStatus, notificationsCommand, onNotificationClick } from '../services/notificationsHost.js'
import type { NotificationCommand } from '../shared/notifications.js'
import { startServiceCore } from '../services/core.js'
import { liveQuoteFeed, startLiveQuoteStream } from '../services/market/index.js'
import { cloudSyncCommand, cloudSyncStatus } from '../services/cloudSyncHost.js'
import { liveStatusEvents } from '../services/liveStatusEvents.js'
import { marketApiKeys } from '../services/marketApiKeysHost.js'
import { appUpdateStatus, checkForUpdates, restartToUpdate } from '../services/appUpdates.js'
import { configureLaunchOnStartup, launchOnStartupStatus } from '../services/launchOnStartup.js'
import { localRuntime } from '../services/localRuntime/runtime.js'
import { broadcastMobile, configureMobileAccess, mobileAccessStatus, mobileIdle } from '../services/mobileHost.js'

/** A phone that made a call within this window keeps Finnhub on its foreground schedule. */
const PHONE_FOREGROUND_MS = 2 * 60_000
import { isMobileViewportId, type MobileViewportId } from '../shared/mobileAccess.js'
import { createIdleUpdateBuffer } from '../shared/idleMode.js'
import { configureIdleMode, idleModeStatus, isDesktopIdle, noteIdleActivity, subscribeIdleMode } from '../services/idleMode.js'

export function registerIpcHandlers(
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean,
  launchMobileWindow: (parent: BrowserWindow, viewport: MobileViewportId) => Promise<void>,
  openChartWindow: (parent: BrowserWindow, symbol: unknown) => Promise<void>,
): () => void {
  const handle: typeof ipcMain.handle = (channel, listener) => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrustedSender(event)) throw new Error('Untrusted IPC sender')
      return listener(event, ...args)
    })
  }
  const provider = yahooProvider
  handle(CHANNELS.checkForUpdates, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window) await checkForUpdates(window)
  })
  handle(CHANNELS.appUpdateStatus, () => appUpdateStatus())
  handle(CHANNELS.restartToUpdate, () => restartToUpdate())
  const core = startServiceCore({
    finnhubKey: () => marketApiKeys.getForService('finnhub'),
    // An idle desktop is not foreground. A phone in use still is, including when the background server has no window.
    isForeground: () => !mobileIdle(PHONE_FOREGROUND_MS) ||
      (!isDesktopIdle() && BrowserWindow.getAllWindows().some(window => !window.isDestroyed() && window.isVisible() && !window.isMinimized())),
    onPortfolioFileChanged: () => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(CHANNELS.portfolioChanged)
    },
  })
  handle(CHANNELS.equityQuoteVisibility, (_event, symbols: unknown) => {
    if (!Array.isArray(symbols) || symbols.length > 2000 || symbols.some(symbol => typeof symbol !== 'string' || symbol.length > 32)) throw new Error('Invalid visible symbols')
    liveQuoteFeed().setVisibleSymbols(symbols)
  })
  const sendEquity = (update: unknown) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) window.webContents.send(CHANNELS.equityMarketChanged, update)
    }
  }
  // Phones keep the live stream. An idle desktop UI gets nothing to render until it wakes,
  // then one coalesced update with the latest quote per symbol and every candle bucket.
  const idleEquity = createIdleUpdateBuffer()
  const stopLiveQuotes = startLiveQuoteStream(update => {
    broadcastMobile(CHANNELS.equityMarketChanged, update)
    if (isDesktopIdle()) idleEquity.add(update)
    else sendEquity(update)
  })
  handle(CHANNELS.idleModeStatus, () => idleModeStatus())
  handle(CHANNELS.configureIdleMode, (_event, change: unknown) => configureIdleMode(change))
  handle(CHANNELS.idleActivity, () => { noteIdleActivity('desktop') })
  const stopIdleMode = subscribeIdleMode(status => {
    if (!status.desktopIdle) {
      const pending = idleEquity.drain()
      if (pending) sendEquity(pending)
    }
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) window.webContents.send(CHANNELS.idleModeChanged, status)
    }
  })
  const stopLiveStatus = liveStatusEvents.subscribe(event => {
    if (event.kind === 'notifications') broadcastMobile(CHANNELS.liveStatusChanged, event)
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) window.webContents.send(CHANNELS.liveStatusChanged, event)
    }
  })
  handle(CHANNELS.cloudSyncStatus, () => ok(cloudSyncStatus(), 'cloud sync'))
  handle(CHANNELS.cloudSyncCommand, (_event, command) => cloudSyncCommand(command))
  handle(CHANNELS.mobileAccessStatus, () => mobileAccessStatus())
  handle(CHANNELS.configureMobileAccess, (_event, value) => configureMobileAccess(value))
  handle(CHANNELS.launchOnStartupStatus, () => launchOnStartupStatus())
  handle(CHANNELS.configureLaunchOnStartup, (_event, enabled: unknown) => configureLaunchOnStartup(enabled))
  const localAgentChanged = () => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(CHANNELS.localAgentChanged)
    }
  }
  localRuntime.listen({ chosen: chooseLocalModel, memory: () => { liveStatusEvents.changed('agents'); localAgentChanged() }, changed: () => {
    void (async () => {
      try { await refreshLocalAgentRuntime() } catch { /* Agents keeps its current session. */ }
      localAgentChanged()
    })()
  } })
  localRuntime.setFileChooser(async () => {
    const parent = BrowserWindow.getFocusedWindow()
    const options = { title: 'Add model file', properties: ['openFile' as const], filters: [{ name: 'GGUF model', extensions: ['gguf'] }] }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  handle(CHANNELS.localAgentStatus, () => localRuntime.status())
  handle(CHANNELS.configureLocalAgent, (_event, command: unknown) => localRuntime.configure(command))
  handle(CHANNELS.searchLocalModels, (_event, request: LocalModelSearch) => localRuntime.search(request))
  handle(CHANNELS.launchMobileWindow, async (event, viewport: unknown) => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    if (!parent || !isMobileViewportId(viewport)) throw new Error('Choose a supported mobile viewport size.')
    await launchMobileWindow(parent, viewport)
  })
  handle(CHANNELS.browserControl, async (_event, request) => (await import('../services/browser.js')).browserControl(request))
  handle(CHANNELS.browserViewport, async (_event, viewport) => (await import('../services/browser.js')).setBrowserViewport(viewport))
  handle(CHANNELS.youtubePlayer, async (event, viewport) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('YouTube player requires an application window')
    return (await import('../services/youtubePlayer.js')).setYouTubePlayerViewport(window, viewport)
  })
  handle(CHANNELS.agentsStatus, () => agentsStatus())
  handle(CHANNELS.notificationsStatus, () => notificationsStatus())
  handle(CHANNELS.notificationsCommand, (_event, command: NotificationCommand) => notificationsCommand(command))
  onNotificationClick(() => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send(CHANNELS.notificationClicked)
  })
  handle(CHANNELS.agentsCommand, (_event, command: AgentsCommand) => agentsCommand(command))
  handle(CHANNELS.agentsImage, (_event, id: string) => agentsImage(id))
  handle(CHANNELS.mcpStatus, () => getMcpStatus())
  handle(CHANNELS.configureMcp, (_event, policy: unknown) => configureMcp(policy))
  handle(CHANNELS.testMcpConnection, () => testMcpConnection())
  handle(CHANNELS.cancelMcpCall, (_event, id: number) => cancelMcpCall(id))
  registerServiceHandlers((channel, run) => {
    handle(channel, (_event, request) => run(request))
  })

  handle(CHANNELS.verifyStoredData, async (_event, request: StoredDataVerification): Promise<Envelope<boolean>> =>
    ok(await verifyStoredData(request), 'portfolio store'),
  )

  /**
   * The User Data buttons. The renderer has already confirmed the destructive ones, so
   * all that is left here is resolving a path — dismissing the dialog is a normal
   * outcome and comes back as `performed: false`, not an error.
   */
  handle(
    CHANNELS.maintenance,
    async (event, action: MaintenanceAction): Promise<Envelope<MaintenanceResult>> => {
      const window = BrowserWindow.fromWebContents(event.sender)
      const notify = async (pending: Promise<Envelope<MaintenanceResult>>) => {
        const result = await pending
        if (result.data.performed) publishSavedDataChanged(
          action === 'importUserData' || action === 'clearUserData' || action.startsWith('restoreVersion:')
            ? ['articles', 'portfolio', 'cards', 'personalFinance', 'settings'] : ['settings'],
        )
        return result
      }
      const cancelled = (message: string) =>
        ok({ action, performed: false, message, path: '' }, 'settings store')

      if (action === 'listVersions') {
        return ok({ action, performed: false, message: '', path: '', versions: await listVersions() }, 'settings store')
      }
      if (action.startsWith('restoreVersion:')) {
        const version = await versionPath(action.slice('restoreVersion:'.length))
        if (!version) return cancelled('This version is no longer available.')
        const options = {
          type: 'warning' as const, title: 'Restore saved version', buttons: ['Cancel', 'Restore'], defaultId: 0, cancelId: 0,
          message: 'Replace saved records and settings with the version from ' + new Date(version.savedAt).toLocaleString() + '?',
          detail: 'This replaces portfolios, personal finance, watchlists, cards, articles and preferences. A recovery copy is saved first. Connected cloud accounts may sync these changes.',
        }
        const choice = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
        if (choice.response !== 1) return cancelled('Restore cancelled.')
        return notify(provider.importUserData(version.path))
      }
      if (action === 'exportUserData') {
        const options = {
          title: EXPORT_SAVED_DATA_TITLE,
          defaultPath: join(app.getPath('downloads'), AUTOMATIC_BACKUP_FILENAME),
          filters: [{ name: 'JSON files', extensions: ['json'] }],
        }
        const result = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options)
        if (result.canceled || !result.filePath) return cancelled('Export cancelled.')
        return notify(provider.exportUserData(result.filePath))
      }

      if (action === 'importUserData') {
        const options = {
          title: IMPORT_SAVED_DATA_TITLE,
          properties: ['openFile' as const],
          filters: [{ name: 'JSON files', extensions: ['json'] }],
        }
        const result = window
          ? await dialog.showOpenDialog(window, options)
          : await dialog.showOpenDialog(options)
        const [selected] = result.filePaths
        if (result.canceled || !selected) return cancelled('Import cancelled.')
        return notify(provider.importUserData(selected))
      }

      if (action === 'clearUserData') return notify(provider.clearUserData())
      if (action === 'resetCache') return notify(provider.resetCache())
      throw new Error('Unknown maintenance action')
    },
  )

  handle(CHANNELS.openExternal, async (_event, url: string) => {
    if (!isSafeExternalUrl(url)) throw new Error('That link cannot be opened.')
    await shell.openExternal(url)
  })

  handle(
    CHANNELS.saveText,
    async (event, suggestedName: string, contents: string): Promise<string | null> => {
      const window = BrowserWindow.fromWebContents(event.sender)
      const result = window
        ? await dialog.showSaveDialog(window, { defaultPath: downloadFileName(suggestedName) })
        : await dialog.showSaveDialog({ defaultPath: downloadFileName(suggestedName) })
      if (result.canceled || !result.filePath) return null
      await writeFile(result.filePath, contents, 'utf8')
      return result.filePath
    },
  )

  handle(CHANNELS.writeClipboard, (_event, contents: string) => {
    clipboard.writeText(contents)
  })

  handle(CHANNELS.exportArticlesPdf, async (event, value: unknown) => {
    const request = articlePdfRequestSchema.parse(value)
    const window = BrowserWindow.fromWebContents(event.sender)
    let destination: string | undefined
    if (request.all) {
      const options = { title: 'Export all Articles as individual PDFs', properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
      if (!result.canceled) destination = result.filePaths[0]
    } else {
      const options = { title: 'Export article as PDF', defaultPath: articleFilename(request.articles[0].title), filters: [{ name: 'PDF document', extensions: ['pdf'] }] }
      const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      if (!result.canceled) destination = result.filePath
    }
    if (!destination) return ok({ cancelled: true, paths: [], failures: [] }, 'article PDF export')
    return ok(await writeArticlePdfs(request, destination), 'article PDF export')
  })

  handle(CHANNELS.rendererCacheFlushed, event => rendererCacheFlushed(event.sender))

  handle(CHANNELS.openChartWindow, async (event, symbol: unknown) => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    if (!parent) throw new Error('Chart windows require an application window.')
    await openChartWindow(parent, symbol)
  })

  handle(CHANNELS.windowControl, (event, action: WindowAction) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return
    if (action === 'minimize') window.minimize()
    else if (action === 'close') window.close()
    else if (window.isFullScreen()) window.setFullScreen(false)
    else if (window.isMaximized()) window.unmaximize()
    else window.maximize()
  })

  const stopSavedData = subscribeSavedDataChanged((payload) => {
    broadcastMobile(CHANNELS.savedDataChanged, payload)
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send(CHANNELS.savedDataChanged, payload)
  })

  return () => {
    onNotificationClick(null)
    closeAgents()
    core.stop()
    stopLiveStatus()
    stopSavedData()
    stopLiveQuotes()
    stopIdleMode()
    for (const channel of Object.values(CHANNELS)) ipcMain.removeHandler(channel)
  }
}
