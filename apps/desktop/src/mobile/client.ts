import { isSafeExternalUrl } from '../../electron/services/urls'
import { createApi, type Subscribe } from '@shared/createApi'
import { CHANNELS, type DesktopApi } from '@shared/contract'
import { articleFilename } from '@shared/articles'
import { ok } from '@shared/envelope'
import { MOBILE_PROGRESS_BATCH } from '@shared/mobileAccess'
import type { Envelope } from '@shared/contract'
import type { MobileTelegram, MobileTelegramCommand } from '@shared/telegram'

export const isMobileTerminal = () => document.documentElement.hasAttribute('data-terminal-mobile')

// Plain-HTTP origins (the local mobile window and the direct Tailscale link) share a
// small per-host browser connection pool. Keep connections free for live events and
// user actions during startup preloading.
const maxBackgroundRequests = 3
// The page on screen may use extra connections, so its preload never waits behind
// slow requests for unseen pages. One connection always stays free.
const maxPreferredRequests = 5
let backgroundRequests = 0
let preferredOrder: number | null = null
let waiterSequence = 0
const waitingRequests: Array<{ order: number; sequence: number; start: () => void }> = []

function canStart(order: number) {
  return backgroundRequests < (order === preferredOrder ? maxPreferredRequests : maxBackgroundRequests)
}

/** Start the open page's queued reads first, then lower startup ranks in arrival order. */
function startWaitingRequests() {
  while (waitingRequests.length) {
    const preferred = waitingRequests.findIndex(waiter => waiter.order === preferredOrder)
    const index = preferred >= 0 ? preferred : waitingRequests.reduce((best, waiter, i) => {
      const current = waitingRequests[best]
      return waiter.order < current.order || (waiter.order === current.order && waiter.sequence < current.sequence) ? i : best
    }, 0)
    if (!canStart(waitingRequests[index].order)) return
    const [waiter] = waitingRequests.splice(index, 1)
    backgroundRequests++
    waiter.start()
  }
}

function preferBackgroundOrder(order: number | null) {
  preferredOrder = order !== null && Number.isSafeInteger(order) && order >= 0 ? order : null
  startWaitingRequests()
}

async function sendRequest(channel: string, args: unknown[]) {
  let response = await fetch(`/api/call/${channel}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-budget-terminal': 'mobile', prefer: 'respond-async' },
    body: JSON.stringify(args),
  })
  // Release the browser connection while the computer waits on providers. This
  // also works on the direct HTTP link, where Safari has few connections per host.
  if (response.status === 202) {
    const { id } = await response.json() as { id: string }
    // Check soon at first: most answers the computer did not send at once follow shortly.
    let delay = 250
    do {
      await new Promise(resolve => setTimeout(resolve, delay))
      delay = Math.min(delay * 2, 2000)
      response = await fetch(`/api/results/${id}`, { headers: { 'x-budget-terminal': 'mobile' } })
      if (response.status === 202) await response.text()
    } while (response.status === 202)
  }
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    throw new Error(result?.message ?? 'Keep Budget Terminal open on the computer and reopen the mobile page.')
  }
  return response
}

async function request(channel: string, args: unknown[]) {
  const [input] = args
  if (location.protocol !== 'http:' || !input || typeof input !== 'object' || !('background' in input) || input.background !== true) {
    return sendRequest(channel, args)
  }
  const value = 'backgroundOrder' in input ? input.backgroundOrder : undefined
  const order = typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : Number.MAX_SAFE_INTEGER
  await new Promise<void>(start => {
    waitingRequests.push({ order, sequence: waiterSequence++, start })
    startWaitingRequests()
  })
  try {
    return await sendRequest(channel, args)
  } finally {
    backgroundRequests--
    startWaitingRequests()
  }
}

const PROGRESS_INTERVAL_MS = 1000

/**
 * Startup loads dozens of pages at once and each asks for its partial results twice a second.
 * Over a phone's few connections those questions crowd out the answers, so ask for all of them
 * in one request a second, and not while the phone page is hidden.
 */
export function createProgressReader(send: (entries: Array<{ key: string; since?: number }>) => Promise<Array<{ key: string; preview: Envelope<unknown> }>>,
  hidden = () => document.visibilityState === 'hidden') {
  const waiting = new Map<string, Array<(preview: Envelope<unknown> | null) => void>>()
  const seen = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = async () => {
    const batch = [...waiting].slice(0, MOBILE_PROGRESS_BATCH)
    for (const [key] of batch) waiting.delete(key)
    const previews = new Map<string, Envelope<unknown>>()
    if (!hidden()) {
      try {
        for (const { key, preview } of await send(batch.map(([key]) => ({ key, since: seen.get(key) })))) {
          previews.set(key, preview)
          seen.delete(key)
          seen.set(key, preview.meta.fetchedAt)
          if (seen.size > 200) seen.delete(seen.keys().next().value!)
        }
      } catch { /* The completed request owns error reporting. */ }
    }
    for (const [key, listeners] of batch) for (const listener of listeners) listener(previews.get(key) ?? null)
    timer = waiting.size ? setTimeout(() => void flush(), PROGRESS_INTERVAL_MS) : undefined
  }
  return (key: string) => new Promise<Envelope<unknown> | null>(resolve => {
    const listeners = waiting.get(key)
    if (listeners) listeners.push(resolve)
    else waiting.set(key, [resolve])
    timer ??= setTimeout(() => void flush(), PROGRESS_INTERVAL_MS)
  })
}

/** Read Telegram setup, or run one setup command on the computer and read the result. */
export async function mobileTelegram(command?: MobileTelegramCommand): Promise<MobileTelegram> {
  return (await request('mobile:telegram', command ? [command] : [])).json()
}

export async function downloadMobileBackup() {
  const response = await request('mobile:backup', [])
  return saveFile('budget-terminal-backup.json', await response.blob())
}

function saveFile(filename: string, contents: Blob) {
  const url = URL.createObjectURL(contents)
  const link = document.createElement('a')
  link.href = url
  link.download = filename.split(/[/\\]/).at(-1) || 'budget-terminal.txt'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return link.download
}

export async function copyMobileText(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text)
  const previous = document.activeElement
  const field = document.createElement('textarea')
  field.value = text
  field.readOnly = true
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px'
  document.body.append(field)
  try {
    field.focus()
    field.select()
    if (!document.execCommand('copy')) throw new Error('Copy is unavailable in this browser.')
  } finally {
    field.remove()
    if (previous instanceof HTMLElement) previous.focus()
  }
}

/** Report phone use to the computer's idle mode at most this often while the page is in use. */
export const MOBILE_ACTIVITY_REPORT_MS = 30_000

/**
 * Opening the page and touching or typing in it is meaningful activity. The computer serves
 * every request while idle either way; this only tells it a phone is in use, so services the
 * phone relies on keep their normal pace. Polling, result checks and the event stream never
 * report activity, so a phone left open on a page does not keep the computer busy.
 */
const sendMobileActivity = async () => {
  // A direct call: it answers immediately, so it needs no result polling.
  const response = await fetch('/api/call/mobile:activity', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-budget-terminal': 'mobile' }, body: '[]',
  })
  await response.body?.cancel()
  if (!response.ok) throw new Error('Activity was not recorded.')
}

export function startMobileActivity(target: Window = window, send: () => Promise<unknown> = sendMobileActivity) {
  let last = 0
  const report = () => {
    if (target.document.visibilityState === 'hidden') return
    const time = Date.now()
    if (time - last < MOBILE_ACTIVITY_REPORT_MS) return
    last = time
    void send().catch(() => { last = 0 })
  }
  const options = { capture: true, passive: true } as const
  for (const event of ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const) target.addEventListener(event, report, options)
  target.document.addEventListener('visibilitychange', report)
  report()
  return () => {
    for (const event of ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const) target.removeEventListener(event, report, options)
    target.document.removeEventListener('visibilitychange', report)
  }
}

export function createMobileApi(): DesktopApi {
  const events = new Map<string, Set<(payload: unknown) => void>>()
  let stream: EventSource | undefined
  let disconnected = false
  const subscribe: Subscribe = (channel, listener) => {
    // Every mobile tab shares one connection for quote updates and desktop edits.
    stream ??= new EventSource('/api/events')
    stream.onmessage = (message) => {
      const { channel, payload } = JSON.parse(message.data) as { channel: string; payload: unknown }
      for (const update of events.get(channel) ?? []) update(payload)
    }
    stream.onerror = () => { disconnected = true }
    stream.onopen = () => {
      if (!disconnected) return
      disconnected = false
      for (const update of events.get(CHANNELS.savedDataChanged) ?? []) {
        update({ domains: ['portfolio', 'articles', 'cards', 'personalFinance', 'settings'] })
      }
    }
    const listeners = events.get(channel) ?? new Set()
    const update = (payload: unknown) => listener(payload as Parameters<typeof listener>[0])
    listeners.add(update)
    events.set(channel, listeners)
    return () => { listeners.delete(update) }
  }
  const api = createApi(async (channel, ...args) => (await request(channel, args)).json(), subscribe, 'linux')
  return {
    ...api,
    pageProgress: createProgressReader(async entries => (await request('mobile:progress', [entries])).json()),
    diagnosticsInitial: async () => false,
    reportDiagnostics: () => {},
    reportFirstRender: () => {},
    setEquityQuoteVisibility: async () => {},
    // Idle mode is configured on the computer; the phone reports its own activity (startMobileActivity).
    onIdleModeChanged: () => () => {},
    idleActivity: async () => {},
    // The desktop rate gate still orders provider work; this orders the browser's connections.
    startupPriority: async order => preferBackgroundOrder(order),
    onCacheFlush: () => () => {},
    onScreenshotRequested: () => () => {},
    onOpenDiagnostics: () => () => {},
    onNotificationClicked: () => () => {},
    onPortfolioChanged: () => () => {},
    openExternal: async url => { if (isSafeExternalUrl(url)) window.open(url, '_blank', 'noopener,noreferrer') },
    saveText: async (filename, contents) => saveFile(filename, new Blob([contents], { type: 'text/plain;charset=utf-8' })),
    writeClipboard: copyMobileText,
    exportArticlesPdf: async ({ articles, all }) => {
      const response = await request(CHANNELS.exportArticlesPdf, [{ all, articles }])
      const path = saveFile(all ? 'budget-terminal-articles.zip' : articleFilename(articles[0].title), await response.blob())
      return ok({ cancelled: false, paths: [path], failures: [] }, 'article PDF export')
    },
  }
}
