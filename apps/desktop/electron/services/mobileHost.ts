import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MOBILE_DIRECT_LOCAL_PORT, MOBILE_HTTP_PORT, type MobileAccessStatus } from '../shared/mobileAccess.js'
import { createMobileHttp, type MobileRequest } from './mobileHttp.js'
import { readMobileTailnet, type MobileTailnet } from './mobileTailscale.js'
import { liveStatusEvents } from './liveStatusEvents.js'
import { idleAwareInterval, isAppIdle } from './idleMode.js'

let server: Awaited<ReturnType<typeof createMobileHttp>> | undefined
let localServer: Awaited<ReturnType<typeof createMobileHttp>> | undefined
let tailnet: MobileTailnet | null = null
let tailnetIssue = ''
let enabled = false
let stopped = false
let error = ''
let initialization: Promise<void> | undefined
let changes = Promise.resolve()
let stopRefresh: (() => void) | undefined
let checking: Promise<void> | undefined
let prepareServices: (() => Promise<void>) | undefined
let activeRequests = 0
let lastRequestAt = 0
const localSetting = () => join(app.getPath('userData'), 'mobile-access.json')
const demo = () => Boolean(process.env.BUDGET_TERMINAL_DEMO_DIR)
// Development builds serve the phone UI from electron-vite's Vite dev server for hot reload.
const mobileSource = () => ({ devServer: !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined })

/**
 * Probes move the local listeners to other ports so they never meet a running install. The
 * Tailscale setup commands and links always assume the default ports.
 */
function localPort(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : fallback
}

export function mobileHttpPort() {
  return localPort('BUDGET_TERMINAL_MOBILE_PORT', MOBILE_HTTP_PORT)
}

async function refreshTailnet() {
  if (!enabled || stopped) return
  checking ??= readMobileTailnet().then(({ tailnet: next, message }) => {
    if (!enabled || stopped) return
    if (tailnet?.origin !== next?.origin || tailnet?.login !== next?.login || tailnet?.direct?.origin !== next?.direct?.origin) server?.disconnect()
    tailnet = next
    tailnetIssue = message
  }).finally(() => { checking = undefined })
  await checking
}

/**
 * The main process calls this before Mobile Access starts. The hook loads the data services and
 * registers their host wiring; in the background server it runs on the first authorised phone call.
 */
export function configureMobileServices(prepare: () => Promise<void>) {
  prepareServices = prepare
}

/** True when no phone call is running and none arrived within `quietMs`. */
export function mobileIdle(quietMs: number, now = Date.now()) {
  return activeRequests === 0 && now - lastRequestAt >= quietMs
}

export function mobileAccessEnabled() {
  return enabled
}

export function mobileAccessListening() {
  return enabled && Boolean(server)
}

/**
 * Routes load with the services they call, on the first request that passed the Tailscale owner
 * check. Static phone UI files are served before that without loading any provider code.
 */
function lazyRoutes(): MobileRequest {
  let routes: Promise<MobileRequest> | undefined
  const load = async () => {
    await prepareServices?.()
    const [{ createMobileRoutes }, { mobileTelegram }] = await Promise.all([import('./mobileRoutes.js'), import('./agentsHost.js')])
    return createMobileRoutes(mobileTelegram)
  }
  return async (channel, args) => {
    activeRequests++
    try {
      const run = await (routes ??= load().catch(reason => { routes = undefined; throw reason }))
      return await run(channel, args)
    } finally {
      activeRequests--
      lastRequestAt = Date.now()
    }
  }
}

async function listen() {
  if (stopped || !enabled) return
  try {
    server = await createMobileHttp(join(import.meta.dirname, '../renderer'), lazyRoutes(), {
      getTailnet: () => tailnet, port: mobileHttpPort(), directPort: localPort('BUDGET_TERMINAL_MOBILE_DIRECT_PORT', MOBILE_DIRECT_LOCAL_PORT),
      // A phone refused while idle may be ahead of the slower check; re-check at once so its retry succeeds.
      onRefused: () => { if (isAppIdle()) void refreshTailnet() },
    }, mobileSource())
    // While the app is idle the saved link keeps working from the last check; re-check every minute.
    stopRefresh = idleAwareInterval(() => { void refreshTailnet() }, 15_000, 60_000)
    await refreshTailnet()
    error = ''
  } catch {
    error = 'Could not start Mobile Access. Rebuild Budget Terminal and check that local port 4387 is free.'
  }
}

export function startMobileAccess() {
  return initialization ??= (async () => {
    if (demo() || stopped) return
    try { enabled = JSON.parse(await readFile(localSetting(), 'utf8'))?.enabled === true }
    catch (reason) { if ((reason as NodeJS.ErrnoException).code !== 'ENOENT') error = 'The local Mobile Access preference could not be read.' }
    if (enabled) await listen()
  })()
}

export async function startLocalMobileAccess(run: MobileRequest) {
  if (stopped) throw new Error('Budget Terminal is closing.')
  const token = randomUUID()
  const listener = await createMobileHttp(join(import.meta.dirname, '../renderer'), run, { localToken: token }, mobileSource())
  if (stopped) {
    await listener.close()
    throw new Error('Budget Terminal is closing.')
  }
  localServer = listener
  return {
    origin: `http://127.0.0.1:${listener.port}`, token,
    close: async () => {
      if (localServer !== listener) return
      localServer = undefined
      await listener.close()
    },
  }
}

function snapshot(): MobileAccessStatus {
  const url = enabled && server && tailnet?.serving ? `${tailnet.origin}/` : ''
  const directUrl = enabled && server?.directPort && tailnet?.direct ? `${tailnet.direct.origin}/` : ''
  return {
    enabled,
    available: !demo(),
    canSetUpLinks: Boolean(tailnet),
    url,
    directUrl,
    message: demo() ? 'Mobile Access is disabled for demo profiles.' : error ||
      (!enabled ? 'Mobile Access is off.' : !server || (!tailnet && !tailnetIssue) ? 'Checking Mobile Access…' : tailnetIssue ||
        (url || directUrl ? 'Mobile Access is configured on this computer.' : 'Set up a private Tailscale link below, then check the connection again.')),
  }
}

export async function mobileAccessStatus() {
  await startMobileAccess()
  await refreshTailnet()
  return snapshot()
}

async function closeListener() {
  stopRefresh?.()
  stopRefresh = undefined
  tailnet = null
  tailnetIssue = ''
  const active = server
  server = undefined
  await active?.close()
}

export async function configureMobileAccess(value: unknown) {
  await startMobileAccess()
  if (typeof value !== 'boolean' || demo() || stopped) return snapshot()
  const change = changes.then(async () => {
    const wasEnabled = enabled
    try {
      if (value) {
        if (!enabled) {
          await writeFile(localSetting(), '{"enabled":true}\n', { mode: 0o600 })
          enabled = true
        }
        if (!server) await listen()
        else await refreshTailnet()
      } else {
        enabled = false
        await closeListener()
        await rm(localSetting(), { force: true })
        error = ''
      }
    } catch {
      error = 'Could not save the Mobile Access preference.'
    }
    if (enabled !== wasEnabled) liveStatusEvents.changed('mobileAccess')
    return snapshot()
  })
  changes = change.then(() => undefined)
  return change
}

export function broadcastMobile(channel: string, payload?: unknown) {
  server?.broadcast(channel, payload)
  localServer?.broadcast(channel, payload)
}

export async function stopMobileAccess() {
  stopped = true
  await initialization
  await changes
  const local = localServer
  localServer = undefined
  await Promise.all([closeListener(), local?.close()])
}

export async function telegramMobileLink(activate: boolean) {
  const { url, directUrl, enabled, available, message } = await (activate ? configureMobileAccess(true) : mobileAccessStatus())
  if (directUrl) {
    return `Connect Tailscale on your phone or tablet, then open this direct link in your browser: ${directUrl}\nIt works without Tailscale DNS. Keep Budget Terminal open on the computer.${url ? `\nHTTPS link for devices using MagicDNS: ${url}` : ''}`
  }
  return url ? `Open Budget Terminal in your phone or tablet browser: ${url}\nConnect Tailscale with the same account as this computer. If your browser can’t find the address, enable Use Tailscale DNS in the Tailscale app and reconnect.`
    : !activate && available && !enabled ? 'Mobile Access is off. Send /mobile to turn it on and get the private link.'
      : `${message} Check Mobile Access under Settings → Labs on the computer.`
}
