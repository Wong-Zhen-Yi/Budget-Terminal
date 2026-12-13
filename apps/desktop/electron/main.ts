import { app, BrowserWindow, dialog, Menu, powerMonitor, screen, shell } from 'electron'
import { createMemoryScaleReader, MEMORY_SAMPLE_MS, SERVICE_MEMORY_BUDGET } from './shared/memoryPolicy.js'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { acquireDataSession } from './services/dataSession.js'
import { loadRenderer } from './services/rendererStartup.js'
import { isTrustedRendererUrl } from './shared/ipcSecurity.js'
import { isSafeExternalUrl } from './services/urls.js'
import { configureBrowserWindow } from './services/browser.js'
import { assertPrivateBrowserStorage } from './services/browserStorage.js'
import { configureYouTubePlayer, isYouTubePlayerContents } from './services/youtubePlayer.js'
import { isYouTubeEmbedUrl } from './shared/youtubePlayer.js'
import { desktopWindowBounds, restoreWindowBounds, useGamingFullscreen } from './shared/windowSize.js'
import { readWindowState, trackWindowState } from './services/windowState.js'
import { chartWindowHash, normalizeChartSymbol } from './shared/chartWindow.js'
import { configureRendererCacheShutdown } from './services/rendererCacheShutdown.js'
import { assertDesktopCertificateSecurity } from './shared/certificateSecurity.js'
import { startDiagnostics, observeDiagnosticWindow } from './services/diagnosticHost.js'
import { diagnosticLog, faultCode } from './services/diagnosticLog.js'
import {
  configureMobileServices, mobileAccessEnabled, mobileHttpPort, mobileAccessListening, mobileIdle, startMobileAccess, startLocalMobileAccess, stopMobileAccess,
} from './services/mobileHost.js'
import { configureTelegramHost, startTelegram, stopTelegram, telegramHasShutdownWork, telegramIdle, telegramReceiving } from './services/telegramHost.js'
import { openMobileWindow } from './services/mobileWindow.js'
import { launchOnStartupStatus, returnToBackgroundService } from './services/launchOnStartup.js'
import { DEFAULT_MOBILE_VIEWPORT, type MobileViewportId } from './shared/mobileAccess.js'
import { evaluateIdleMode, noteIdleActivity, startIdleMode, stopIdleMode } from './services/idleMode.js'
import {
  BACKGROUND_IDLE_MS, OPEN_DIAGNOSTICS_FLAG, OPEN_MOBILE_FLAG, hasBackgroundWork, isBackgroundLaunch, relaunchArgs, secondInstanceAction,
  shouldRestartOntoBuild, shouldReturnToBackground, type HandoffRequest, type InstanceRequest,
} from './shared/backgroundMode.js'

// Windows can retain shader-cache file locks across launches. Keep GPU rendering
// enabled, but avoid Chromium's optional disk caches before it starts the GPU.
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
  // Graphite opens its persistent cache independently of the shader-cache switch.
  const disabledFeatures = app.commandLine.getSwitchValue('disable-features').split(',').filter(Boolean)
  app.commandLine.appendSwitch('disable-features', [...new Set([
    ...disabledFeatures, 'GpuPersistentCache', 'SkiaGraphiteUsePersistentCache',
  ])].join(','))
}

const dirname = fileURLToPath(new URL('.', import.meta.url))
const isDev = !app.isPackaged
const demoDirectory = process.env.BUDGET_TERMINAL_DEMO_DIR
const mobilePreview = Boolean(demoDirectory) && process.env.BUDGET_TERMINAL_MOBILE_PREVIEW === '1'
// The sign-in entry starts the headless background services (shared/backgroundMode.ts).
const backgroundLaunch = isBackgroundLaunch(process.argv) && !demoDirectory && !mobilePreview
// It never draws, so it starts no GPU process. Hidden PDF export windows render in software.
if (backgroundLaunch) app.disableHardwareAcceleration()
if (process.argv.includes(OPEN_DIAGNOSTICS_FLAG)) process.env.BUDGET_TERMINAL_OPEN_DIAGNOSTICS = '1'
const windowTitle = demoDirectory ? 'Budget Terminal Demo' : 'Budget Terminal'
if (process.platform === 'darwin') app.setName('Budget Terminal')
if (demoDirectory) {
  const roaming = join(demoDirectory, 'roaming')
  if (process.env.APPDATA !== roaming || process.env.LOCALAPPDATA !== join(demoDirectory, 'local') ||
      process.env.BUDGET_TERMINAL_DATA_DIR !== join(roaming, 'BudgetTerminalElectron') ||
      process.env.CODEX_HOME !== join(demoDirectory, 'codex') || process.env.CLAUDE_CONFIG_DIR !== join(demoDirectory, 'claude') ||
      process.env.GROK_HOME !== join(demoDirectory, 'grok')) {
    throw new Error('Demo profile is incomplete. Start it from the Budget Terminal demo launcher.')
  }
  assertPrivateBrowserStorage(demoDirectory, app.getAppPath())
  // A demo export must default to the test folder, including during automatic backups.
  app.setPath('downloads', join(demoDirectory, 'downloads'))
}
startDiagnostics()
// Isolate Electron's instance lock and browser profile with explicit data overrides.
if (process.env.BUDGET_TERMINAL_DATA_DIR) {
  const profile = join(process.env.BUDGET_TERMINAL_DATA_DIR, 'electron-profile')
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
}
const localMobileAvailable = !demoDirectory
let openMobileOnStartup = localMobileAvailable && !backgroundLaunch &&
  (process.env.BUDGET_TERMINAL_OPEN_MOBILE === '1' || process.argv.includes(OPEN_MOBILE_FLAG))
const instanceRequest: InstanceRequest = {
  openDiagnostics: process.env.BUDGET_TERMINAL_OPEN_DIAGNOSTICS === '1', openMobile: openMobileOnStartup, background: backgroundLaunch,
}
const ownsInstance = app.requestSingleInstanceLock(instanceRequest)
if (!ownsInstance) app.quit()

// Relaunches name the app folder explicitly: the launcher starts source builds as `electron .`.
const launchArgv = app.isPackaged ? process.argv : [process.argv[0], app.getAppPath(), ...process.argv.slice(2)]
let relaunching = false
const HANDOFF_ACK_MS = 1_000
/** Drain saves through before-quit, then start again in the other mode on the build now on disk. */
function relaunchAs(mode: 'desktop' | 'background', request: HandoffRequest = {}) {
  if (relaunching) return
  relaunching = true
  diagnosticLog.write('info', 'app', 'relaunch-requested', { mode })
  // Prefer the systemd user unit for background returns so Launch on startup keeps crash-restart
  // coverage in-session. Desktop hand-off still uses Electron relaunch onto the build on disk.
  if (mode === 'background' && returnToBackgroundService()) {
    app.quit()
    return
  }
  app.relaunch({ args: relaunchArgs(launchArgv, mode, request) })
  app.quit()
}

function returnsToBackground() {
  let signInEntry = false
  try { signInEntry = launchOnStartupStatus().enabled } catch { /* treat an unreadable entry as off */ }
  return shouldReturnToBackground({
    platform: process.platform, demo: Boolean(demoDirectory), signInEntry,
    mobileAccess: mobileAccessEnabled(), telegram: telegramReceiving(),
  })
}

let disposeIpc: (() => void) | null = null
let mainWindow: BrowserWindow | null = null
let mainWindowReady = false
let mobileWindow: { window: BrowserWindow; viewport: MobileViewportId } | null = null
let openingMobile = Promise.resolve()
let releaseDataSession: (() => void) | null = null
let closeCache: (() => Promise<void>) | null = null
let closeQuantWorker: (() => void) | null = null
let closeYahooWorker: (() => void) | null = null
let closeDefeatBetaDecoder: (() => void) | null = null
let backupPending: (() => boolean) | null = null
let flushBackup: (() => Promise<void>) | null = null
let stopMcp: (() => Promise<void>) | null = null
let flushAgents: (() => Promise<void>) | null = null
let flushNotifications: (() => Promise<void>) | null = null
let closeCloudSync: (() => Promise<void>) | null = null
const rendererUrl = isDev && process.env.ELECTRON_RENDERER_URL
  ? process.env.ELECTRON_RENDERER_URL
  : pathToFileURL(join(dirname, '../renderer/index.html')).href

/** Longest the main window waits, after its first paint, for the opening page to render. */
const FIRST_RENDER_FALLBACK_MS = 12_000

function createWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin'
  // Gaming sessions are always fullscreen; elsewhere reopen where the window was left.
  const gaming = useGamingFullscreen(process.platform, process.env)
  const saved = gaming ? undefined : readWindowState()
  const size = restoreWindowBounds(screen.getAllDisplays().map(display => display.workArea), screen.getPrimaryDisplay().workArea, saved)
  const window = new BrowserWindow({
    ...size,
    show: false,
    backgroundColor: '#080b12',
    title: windowTitle,
    icon: join(app.getAppPath(), 'resources', process.platform === 'win32' ? 'budget-terminal-icon.ico' : 'budget-terminal-icon.png'),
    // macOS owns the traffic lights and native fullscreen; other platforms keep the
    // existing custom title bar and window controls.
    frame: isMac,
    fullscreenable: true,
    ...(isMac ? { titleBarStyle: 'hiddenInset' as const } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(dirname, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  if (demoDirectory) window.on('page-title-updated', event => event.preventDefault())
  mainWindow = window
  if (!gaming) trackWindowState(window)
  window.once('closed', () => {
    if (mainWindow === window) {
      mainWindow = null
      mainWindowReady = false
    }
    const child = mobileWindow?.window
    if (child && !child.isDestroyed()) child.destroy()
    // Pop-out charts belong to this window's session.
    for (const chart of chartWindows) if (!chart.isDestroyed()) chart.destroy()
  })

  configureBrowserWindow(window)
  observeDiagnosticWindow(window, rendererUrl)
  configureYouTubePlayer(window)
  configureRendererCacheShutdown(window)

  // Show the window once the opening page has painted its content, rather than an
  // empty frame that fills in afterwards. The renderer reports that page; a bounded
  // fallback still opens the window if the interface never reports.
  let painted = false
  let pageRendered = false
  let revealTimer: ReturnType<typeof setTimeout> | undefined
  const reveal = () => {
    clearTimeout(revealTimer)
    if (mainWindowReady || window.isDestroyed()) return
    if (gaming) window.setFullScreen(true)
    else if (saved?.maximized) window.maximize()
    mainWindowReady = true
    window.show()
    if (openMobileOnStartup) {
      openMobileOnStartup = false
      showConnectedMobile(window)
    }
  }
  window.webContents.ipc.handle('shell:first-render', (event) => {
    const frame = event.senderFrame
    if (!frame || frame !== window.webContents.mainFrame || !isTrustedRendererUrl(frame.url, rendererUrl)) return
    pageRendered = true
    if (painted) reveal()
  })
  window.once('ready-to-show', () => {
    painted = true
    if (pageRendered) reveal()
    else revealTimer = setTimeout(reveal, FIRST_RENDER_FALLBACK_MS)
  })
  window.once('closed', () => clearTimeout(revealTimer))

  // Docking, rotating or changing desktop scaling must not strand the window.
  // Let the compositor own maximized/fullscreen bounds, especially in Gamescope.
  const fitDisplay = () => {
    if (window.isDestroyed()) return
    const display = screen.getDisplayMatching(window.getBounds())
    const fitted = desktopWindowBounds(display.workArea, window.getNormalBounds())
    window.setMinimumSize(fitted.minWidth, fitted.minHeight)
    if (!window.isMaximized() && !window.isFullScreen()) {
      window.setBounds({ x: fitted.x, y: fitted.y, width: fitted.width, height: fitted.height })
    }
  }
  screen.on('display-metrics-changed', fitDisplay)
  screen.on('display-removed', fitDisplay)
  window.on('unmaximize', fitDisplay)
  window.on('leave-full-screen', fitDisplay)
  window.once('closed', () => {
    screen.removeListener('display-metrics-changed', fitDisplay)
    screen.removeListener('display-removed', fitDisplay)
  })

  // Nothing in this app should ever navigate the shell or spawn a window; news links
  // go to the system browser through the explicit IPC channel instead.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.session.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback((permission === 'clipboard-sanitized-write' && isTrustedRendererUrl(contents.getURL(), rendererUrl)) || (
      permission === 'fullscreen' && isYouTubeEmbedUrl(details.requestingUrl) &&
      (isTrustedRendererUrl(contents.getURL(), rendererUrl) || isYouTubePlayerContents(contents.id))
    )))
  window.webContents.session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    Boolean(contents && ((permission === 'clipboard-sanitized-write' && isTrustedRendererUrl(contents.getURL(), rendererUrl)) || (
      permission === 'fullscreen' && isYouTubeEmbedUrl(details.requestingUrl ?? '') &&
      (isTrustedRendererUrl(contents.getURL(), rendererUrl) || isYouTubePlayerContents(contents.id))
    ))))

  // Missing files during a rebuild get a bounded retry and an actionable error.
  void loadRenderer(window, join(dirname, '../renderer/index.html'),
    isDev ? process.env.ELECTRON_RENDERER_URL : undefined).catch((error) => {
    if (window.isDestroyed()) return
    diagnosticLog.write('error', 'app', 'startup-failed', { stage: 'renderer-load', code: faultCode(error) })
    console.error('Budget Terminal interface failed to load:', error)
    dialog.showErrorBox('Budget Terminal could not load its interface', error instanceof Error ? error.message : String(error))
    app.quit()
  })
  return window
}

const chartWindows = new Set<BrowserWindow>()
const MAX_CHART_WINDOWS = 8

/**
 * A pop-out chart: the same trusted shell document opened with `#chart=<symbol>`, so it
 * passes the IPC sender check (which ignores the hash) and renders only the chart workspace.
 */
async function openChartWindow(parent: BrowserWindow, request: unknown): Promise<void> {
  const symbol = normalizeChartSymbol(request)
  if (!symbol) throw new Error('Choose a valid ticker to chart.')
  if (chartWindows.size >= MAX_CHART_WINDOWS) throw new Error(`Close a chart window first (limit ${MAX_CHART_WINDOWS}).`)
  const area = screen.getDisplayMatching(parent.getBounds()).workArea
  const width = Math.min(1180, area.width)
  const height = Math.min(760, area.height)
  // Cascade new windows so several pop-outs never stack exactly on top of each other.
  const offset = (chartWindows.size % 6) * 28
  const window = new BrowserWindow({
    width,
    height,
    minWidth: Math.min(640, area.width),
    minHeight: Math.min(420, area.height),
    x: area.x + Math.max(0, Math.min(Math.floor((area.width - width) / 2) + offset, area.width - width)),
    y: area.y + Math.max(0, Math.min(Math.floor((area.height - height) / 2) + offset, area.height - height)),
    show: false,
    backgroundColor: '#080b12',
    title: `${symbol} · Budget Terminal Chart`,
    icon: join(app.getAppPath(), 'resources', process.platform === 'win32' ? 'budget-terminal-icon.ico' : 'budget-terminal-icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(dirname, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  window.removeMenu()
  chartWindows.add(window)
  window.once('closed', () => chartWindows.delete(window))
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.once('ready-to-show', () => { if (!window.isDestroyed()) window.show() })
  try {
    await loadRenderer(window, join(dirname, '../renderer/index.html'),
      isDev ? process.env.ELECTRON_RENDERER_URL : undefined, { hash: chartWindowHash(symbol) })
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw error
  }
}

function showConnectedMobile(parent: BrowserWindow) {
  void launchConnectedMobile(parent, DEFAULT_MOBILE_VIEWPORT).catch(() => {
    if (!parent.isDestroyed() && !finishingQuit) {
      dialog.showErrorBox('Budget Terminal could not open the iPhone viewport', 'Run btd mobile to rebuild and reopen it. If the viewport still does not open, check Application logs in Settings.')
    }
  })
}

function launchConnectedMobile(parent: BrowserWindow, viewport: MobileViewportId) {
  const launch = openingMobile.then(async () => {
    if (!localMobileAvailable || parent !== mainWindow || parent.isDestroyed() || finishingQuit) {
      throw new Error('The connected mobile window requires the regular desktop session.')
    }
    if (parent.isMinimized()) parent.restore()
    if (mobileWindow?.viewport === viewport) {
      const { window } = mobileWindow
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
      return
    }
    mobileWindow?.window.destroy()
    try {
      const [{ createMobileRoutes }, { mobileTelegram }] = await Promise.all([import('./services/mobileRoutes.js'), import('./services/agentsHost.js')])
      const connection = await startLocalMobileAccess(createMobileRoutes(mobileTelegram))
      try {
        if (parent.isDestroyed() || finishingQuit) throw new Error('Budget Terminal is closing.')
        const window = await openMobileWindow(connection.origin, connection.token, viewport, parent)
        mobileWindow = { window, viewport }
        window.once('closed', () => {
          mobileWindow = null
          void connection.close()
        })
      } catch (error) {
        await connection.close()
        throw error
      }
    } catch (error) {
      if (!parent.isDestroyed() && !finishingQuit) {
        diagnosticLog.write('error', 'app', 'startup-failed', { stage: 'local-mobile', code: faultCode(error) })
      }
      throw new Error('Could not open the mobile window. Rebuild Budget Terminal and try again.')
    }
  })
  openingMobile = launch.catch(() => undefined)
  return launch
}

if (ownsInstance && !mobilePreview) {
  app.on('second-instance', (_event, _argv, _directory, additionalData) => {
    const request = additionalData as InstanceRequest | undefined
    const action = secondInstanceAction(backgroundLaunch, request)
    if (action === 'ignore') return
    if (action === 'hand-off') {
      // Opening Budget Terminal from the background server: the new launch already built the
      // current version, so restart onto it as the desktop app rather than draw a window here.
      // Wait for Chromium to acknowledge the new launch first. An idle server quits at once, and
      // without the acknowledgement the new launch would take the lock and race the relaunch.
      const handoff = { openMobile: request?.openMobile === true, openDiagnostics: request?.openDiagnostics === true }
      setTimeout(() => relaunchAs('desktop', handoff), HANDOFF_ACK_MS)
      return
    }
    if (request?.openMobile === true && localMobileAvailable) {
      if (mainWindow && mainWindowReady) showConnectedMobile(mainWindow)
      else openMobileOnStartup = true
      return
    }
    if (request?.openDiagnostics) process.env.BUDGET_TERMINAL_OPEN_DIAGNOSTICS = '1'
    const window = mainWindow
    if (!window) {
      // macOS keeps the process alive after its window closes. Reuse that process;
      // on other platforms, restore hidden or minimized windows below.
      if (disposeIpc) createWindow()
      return
    }
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    if (request?.openDiagnostics) window.webContents.send('diagnostics:open')
  })
}

if (ownsInstance) app.whenReady().then(async () => {
  let stage = 'certificate-security'
  try {
    assertDesktopCertificateSecurity(process.versions.electron, process.env, name => app.commandLine.hasSwitch(name))
    stage = 'platform-ui'
    if (process.platform === 'darwin') {
      app.dock?.setIcon(join(app.getAppPath(), 'resources/budget-terminal-icon.png'))
    }
    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' },
        { role: 'editMenu' },
        {
          label: 'View',
          submenu: [{ role: 'togglefullscreen', accelerator: 'Control+Command+F' }],
        },
        { role: 'windowMenu' },
      ]))
    }
    stage = 'data-session'
    releaseDataSession = acquireDataSession(demoDirectory ? undefined : app.getAppPath())
    stage = 'idle-mode'
    // Low-resource idle mode (docs/idle-mode.md). Focusing any app window is desktop activity;
    // waking or unlocking the computer is not, but re-checks at once because sleep counts as inactivity.
    void startIdleMode({ directory: app.getPath('userData') }).catch(error => {
      diagnosticLog.write('warn', 'app', 'startup-stage-failed', { stage: 'idle-mode', code: faultCode(error) })
    })
    app.on('browser-window-focus', () => noteIdleActivity('desktop'))
    powerMonitor.on('resume', evaluateIdleMode)
    powerMonitor.on('unlock-screen', evaluateIdleMode)
    configureMobileServices(() => startServices())
    configureTelegramHost({
      prepareServices: () => startServices(),
      restart: demoDirectory ? undefined : () => relaunchAs(backgroundLaunch ? 'background' : 'desktop'),
    })
    if (backgroundLaunch) {
      stage = 'background-server'
      await startBackgroundServer()
      return
    }
    await startServices(next => { stage = next })
    if (mobilePreview) {
      stage = 'mobile-preview'
      const { createMobileRoutes } = await import('./services/mobileRoutes.js')
      // The phone preview never connects a real bot; setup commands explain where to connect one.
      const { origin, token } = await startLocalMobileAccess(createMobileRoutes(async command => ({
        bot: '', error: command ? 'Telegram setup is unavailable in the phone preview. Use Mobile Access with the running app.' : '',
        telegram: { configured: false, enabled: false, receive: false, connected: false, bot: '', chatId: '', error: '' },
      })))
      mainWindow = await openMobileWindow(origin, token)
      mainWindow.once('closed', () => { mainWindow = null })
      return
    }
    stage = 'mcp-host'
    const { startMcpHost } = await import('./mcp/host.js')
    stopMcp = await startMcpHost()
    stage = 'agents'
    const agents = await import('./services/agentsHost.js')
    const { startAgents } = agents
    flushAgents = agents.flushAgents
    // Connect the signed-in Codex and Claude Code CLIs without delaying the window or starting inference.
    void startAgents().catch(error => {
      diagnosticLog.write('warn', 'app', 'startup-stage-failed', { stage: 'agents', code: faultCode(error) })
      console.warn('Agents startup connection failed:', error)
    })
    // Warm the routes so the Settings shortcut can open the viewport promptly.
    if (localMobileAvailable) void import('./services/mobileRoutes.js').catch(() => {})
    stage = 'window-create'
    createWindow()
    void startMobileAccess()
    void import('./services/appUpdates.js').then(updates => updates.startAppUpdates()).catch(error => {
      diagnosticLog.write('warn', 'app', 'startup-stage-failed', { stage: 'app-updates', code: faultCode(error) })
    })
  } catch (error) {
    diagnosticLog.write('error', 'app', 'startup-failed', { stage, code: faultCode(error) })
    // The background server has no window to explain itself in; its failure stays in the application log.
    if (backgroundLaunch) console.error('Budget Terminal background server could not start:', error)
    else dialog.showErrorBox('Budget Terminal could not start', error instanceof Error ? error.message : String(error))
    app.quit()
    return
  }

  app.on('activate', () => {
    if (!mainWindow && !backgroundLaunch) createWindow()
  })
})

let services: Promise<void> | undefined
/**
 * Data services and their host wiring, shared by the desktop window, the connected mobile window
 * and the background server. The desktop runs this during startup; the background server runs it
 * on the first authorised phone call. IPC handlers are registered in both, because registration
 * also wires live quotes, saved-data events and notification broadcasts to Mobile Access. With no
 * trusted window, no IPC call is accepted.
 */
function startServices(report: (stage: string) => void = () => {}) {
  return services ??= (async () => {
    report('notifications')
    const notifications = await import('./services/notificationsHost.js')
    if (!demoDirectory) notifications.configureDesktopNotifications()
    flushNotifications = notifications.closeNotifications
    void notifications.notificationCenter.initialize().catch(error => {
      diagnosticLog.write('warn', 'app', 'startup-stage-failed', { stage: 'notifications', code: faultCode(error) })
      console.warn('Notifications startup failed:', error)
    })
    report('automatic-backup')
    const backup = await import('./services/automaticBackup.js')
    backup.configureAutomaticBackup(app.getPath('downloads'))
    backupPending = backup.automaticBackupPending
    flushBackup = backup.flushAutomaticBackup
    // Create a baseline only when absent; keep the last backup if local data has gone missing.
    await backup.initializeAutomaticBackup().catch((error) => {
      diagnosticLog.write('warn', 'app', 'startup-stage-failed', { stage: 'automatic-backup', code: faultCode(error) })
      console.warn('Automatic backup failed:', error)
    })
    report('cloud-sync')
    const sync = await import('./services/cloudSyncHost.js')
    closeCloudSync = sync.closeCloudSync
    await sync.startCloudSync()
    // Resolve paths and take ownership before a service opens its persistent cache.
    report('services')
    const [{ registerIpcHandlers }, { cache }, yahooClient, defeatBetaDecoder, quantWorker] = await Promise.all([
      import('./ipc/handlers.js'),
      import('./services/cache.js'),
      import('./services/yahoo/client.js'),
      import('./services/defeatbeta/decoder.js'),
      import('./services/quantWorker.js'),
    ])
    closeYahooWorker = yahooClient.closeYahooWorker
    closeDefeatBetaDecoder = defeatBetaDecoder.closeDefeatBetaDecoder
    const readMemoryScale = createMemoryScaleReader(() => process.getSystemMemoryInfo(), process.platform)
    const updateCacheBudget = () => {
      const scale = readMemoryScale()
      cache.configureMemoryLimits(SERVICE_MEMORY_BUDGET.bytes * scale, Math.floor(SERVICE_MEMORY_BUDGET.entries * scale))
    }
    updateCacheBudget()
    const cacheBudgetTimer = setInterval(updateCacheBudget, MEMORY_SAMPLE_MS)
    cacheBudgetTimer.unref()
    closeCache = () => {
      clearInterval(cacheBudgetTimer)
      return cache.close()
    }
    closeQuantWorker = quantWorker.closeQuantWorker
    report('ipc-registration')
    disposeIpc = registerIpcHandlers((event) => {
      const frame = event.senderFrame
      return Boolean(frame && frame === event.sender.mainFrame &&
        BrowserWindow.fromWebContents(event.sender) && isTrustedRendererUrl(frame.url, rendererUrl))
    }, launchConnectedMobile, openChartWindow)
  })()
}

/**
 * The sign-in start: Mobile Access and Telegram polling without opening a window, renderer,
 * external MCP bridge, desktop agents or update checks. Data services load on demand on the
 * first authorised phone call or Telegram research request, and the process restarts onto a
 * rebuilt bundle once both phones and Telegram are quiet, so a later lazy import never meets
 * deleted chunk files.
 */
async function startBackgroundServer() {
  await Promise.all([startMobileAccess(), startTelegram()])
  const mobileOn = mobileAccessEnabled()
  const telegramOn = telegramReceiving()
  if (!hasBackgroundWork({ mobileAccess: mobileOn, telegram: telegramOn })) {
    diagnosticLog.write('info', 'app', 'background-idle')
    console.log('Mobile Access and Telegram receiving are off, so the Budget Terminal background server has nothing to run. Turn on Mobile Access in Settings → Labs or Telegram receiving in Agents → Telegram.')
    app.quit()
    return
  }
  const mobileReady = mobileAccessListening()
  if (mobileOn && !mobileReady) {
    diagnosticLog.write('error', 'app', 'startup-failed', { stage: 'background-listen' })
    console.error(`Budget Terminal background server could not listen on 127.0.0.1:${mobileHttpPort()}. Another program may be using the port.`)
    if (!telegramOn) {
      app.quit()
      return
    }
  }
  const active = [
    ...(mobileReady ? [`Mobile Access on 127.0.0.1:${mobileHttpPort()}`] : []),
    ...(telegramOn ? ['Telegram'] : []),
  ]
  console.log(`Budget Terminal background server is running (${active.join(' and ')}). Open Budget Terminal to show the desktop.`)
  const bundle = fileURLToPath(import.meta.url)
  const builtAt = () => { try { return statSync(bundle).mtimeMs } catch { return null } }
  const startedBuild = builtAt()
  if (startedBuild === null) return
  const watch = setInterval(() => {
    if (shouldRestartOntoBuild({
      startedBuild,
      currentBuild: builtAt(),
      now: Date.now(),
      phoneIdle: mobileIdle(BACKGROUND_IDLE_MS),
      telegramIdle: telegramIdle(BACKGROUND_IDLE_MS),
    })) {
      clearInterval(watch)
      relaunchAs('background')
    }
  }, 15_000)
  watch.unref()
}

app.on('window-all-closed', () => {
  // The background server never owns a window; hidden PDF export windows closing must not stop it.
  // A quit (SIGTERM from btd restart, signing out, a relaunch) can arrive here after the renderer
  // cache flush interrupts its window close. Finish that quit; never turn it into a background start.
  if (relaunching || quitRequested) {
    app.quit()
    return
  }
  if (backgroundLaunch) return
  if (!mobilePreview && returnsToBackground()) {
    relaunchAs('background')
    return
  }
  if (mobilePreview || process.platform !== 'darwin') app.quit()
})

let quitRequested = false
let finishingQuit = false
let drainedQuit = false
app.on('before-quit', (event) => {
  quitRequested = true
  diagnosticLog.write('info', 'app', 'shutdown-requested')
  if (drainedQuit || (!stopMcp && !flushAgents && !flushNotifications && !closeCache && !backupPending?.() && !mobileAccessListening() && !telegramHasShutdownWork())) return
  event.preventDefault()
  if (finishingQuit) return
  finishingQuit = true
  void (async () => {
    try {
      await Promise.all([stopMcp?.(), flushAgents ? flushAgents() : stopTelegram(), stopMobileAccess()])
      await flushNotifications?.()
      await closeCloudSync?.()
      await flushBackup?.()
    } finally {
      await closeCache?.()
    }
  })().catch((error) => console.warn('Shutdown flush failed:', error)).finally(() => {
    drainedQuit = true
    app.quit()
  })
})

app.on('will-quit', () => {
  stopIdleMode()
  disposeIpc?.()
  disposeIpc = null
  void closeCache?.()
  closeQuantWorker?.()
  closeYahooWorker?.()
  closeDefeatBetaDecoder?.()
})

// btd restart and btd mobile on macOS and Linux send SIGTERM; quit through before-quit so saves drain first.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => app.quit())

// Hold ownership until the process exits, including any final in-flight store writes.
process.once('exit', () => releaseDataSession?.())
