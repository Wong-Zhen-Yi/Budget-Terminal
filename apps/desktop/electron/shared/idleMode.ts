import type { EquityMarketUpdate } from './contract.js'

/**
 * Low-resource idle mode (docs/idle-mode.md). Pure state and helpers shared by the main
 * process, the renderer and offline probes; no Electron or React imports.
 *
 * Two clocks feed one app-wide setting:
 * - desktop activity (input or focus in a desktop window) keeps the desktop UI rendering;
 * - authenticated mobile activity (a phone opening the link or using the page) keeps the
 *   services a phone needs at their normal cadence.
 * The app is idle when neither has been used for the timeout. A phone never wakes the
 * desktop UI, and routine polling or keepalives never count as activity.
 */

export const IDLE_MODE_DEFAULTS = { enabled: true, timeoutMinutes: 5 } as const
export const IDLE_TIMEOUT_BOUNDS = { min: 1, max: 1440 } as const

export interface IdleModeSettings {
  enabled: boolean
  timeoutMinutes: number
}

export type IdleActivitySource = 'desktop' | 'mobile'

export interface IdleModeStatus extends IdleModeSettings {
  /** No desktop input for the timeout: the desktop UI pauses rendering and polling. */
  desktopIdle: boolean
  /** Neither the desktop nor an authenticated phone was used for the timeout. */
  appIdle: boolean
  /** Wall-clock time (ms) of the last meaningful activity from each source. */
  lastDesktopActivity: number
  lastMobileActivity: number
  /** When the desktop UI last went idle, or 0 while it is active. */
  desktopIdleSince: number
  /** False only when the saved preference could not be read or written. */
  saved: boolean
}

/** Whole minutes within bounds; anything else is rejected rather than guessed. */
export function parseIdleTimeout(value: unknown): number | undefined {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof number === 'number' && Number.isInteger(number) && number >= IDLE_TIMEOUT_BOUNDS.min && number <= IDLE_TIMEOUT_BOUNDS.max
    ? number : undefined
}

/** Read a saved or requested preference; missing or invalid fields fall back to the defaults. */
export function normalizeIdleSettings(value: unknown): IdleModeSettings {
  const record = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  return {
    enabled: typeof record.enabled === 'boolean' ? record.enabled : IDLE_MODE_DEFAULTS.enabled,
    timeoutMinutes: parseIdleTimeout(record.timeoutMinutes) ?? IDLE_MODE_DEFAULTS.timeoutMinutes,
  }
}

/** Validate a Settings change. Throws on a malformed request so a typo never silently resets the timeout. */
export function idleSettingsChange(current: IdleModeSettings, value: unknown): IdleModeSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose idle mode settings.')
  const record = value as Record<string, unknown>
  const next = { ...current }
  if ('enabled' in record) {
    if (typeof record.enabled !== 'boolean') throw new Error('Choose whether idle mode is on.')
    next.enabled = record.enabled
  }
  if ('timeoutMinutes' in record) {
    const minutes = parseIdleTimeout(record.timeoutMinutes)
    if (minutes === undefined) throw new Error(`Enter ${IDLE_TIMEOUT_BOUNDS.min}–${IDLE_TIMEOUT_BOUNDS.max} whole minutes.`)
    next.timeoutMinutes = minutes
  }
  return next
}

export interface IdleControllerOptions {
  settings?: IdleModeSettings
  /** Wall-clock milliseconds. Time asleep must count as inactivity, so this is not a monotonic clock. */
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
  onChange?: (status: IdleModeStatus) => void
}

/**
 * Tracks activity and decides when the desktop UI and the app go idle. One timer is armed
 * for the next possible transition; activity only stores a timestamp, except when it
 * wakes an idle state. `evaluate()` re-checks after a system resume, when timers may have
 * been delayed by sleep.
 */
export function createIdleController(options: IdleControllerOptions = {}) {
  const now = options.now ?? Date.now
  const setTimer = options.setTimer ?? ((callback, ms) => {
    const timer = setTimeout(callback, ms)
    ;(timer as { unref?: () => void }).unref?.()
    return timer
  })
  const clearTimer = options.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let settings = normalizeIdleSettings(options.settings)
  let saved = true
  const started = now()
  let lastDesktop = started
  let lastMobile = 0
  let desktopIdle = false
  let appIdle = false
  let desktopIdleSince = 0
  let timer: unknown
  let stopped = false

  const timeoutMs = () => settings.timeoutMinutes * 60_000
  const status = (): IdleModeStatus => ({
    ...settings, desktopIdle, appIdle, lastDesktopActivity: lastDesktop, lastMobileActivity: lastMobile, desktopIdleSince, saved,
  })
  const publish = () => {
    const value = status()
    options.onChange?.(value)
  }

  function evaluate(): boolean {
    if (stopped) return false
    if (timer !== undefined) clearTimer(timer)
    timer = undefined
    const time = now()
    const limit = timeoutMs()
    const nextDesktop = settings.enabled && time - lastDesktop >= limit
    const nextApp = nextDesktop && time - lastMobile >= limit
    const changed = nextDesktop !== desktopIdle || nextApp !== appIdle
    if (nextDesktop && !desktopIdle) desktopIdleSince = time
    if (!nextDesktop) desktopIdleSince = 0
    desktopIdle = nextDesktop
    appIdle = nextApp
    if (settings.enabled && !appIdle) {
      // Wake at the earlier pending transition; at least one second apart.
      const due = [!desktopIdle ? lastDesktop + limit : Infinity, lastMobile + limit].filter(value => value > time)
      const next = Math.min(...due)
      if (Number.isFinite(next)) timer = setTimer(evaluate, Math.max(1_000, next - time))
    }
    if (changed) publish()
    return changed
  }

  // Arm the first transition; the app starts active.
  evaluate()

  return {
    status,
    /** Meaningful use of a desktop window or the authenticated phone page. */
    noteActivity(source: IdleActivitySource) {
      if (stopped) return
      const time = now()
      if (source === 'desktop') lastDesktop = time
      else lastMobile = time
      // Re-arm only when this activity wakes something or no timer is armed.
      if ((source === 'desktop' && desktopIdle) || appIdle || timer === undefined) evaluate()
    },
    configure(next: IdleModeSettings, persisted = true) {
      const changed = next.enabled !== settings.enabled || next.timeoutMinutes !== settings.timeoutMinutes || persisted !== saved
      settings = normalizeIdleSettings(next)
      saved = persisted
      // Changing the preference is itself desktop activity, so turning idle mode back on
      // never puts the window to sleep under the pointer that just clicked it.
      lastDesktop = now()
      if (!evaluate() && changed) publish()
    },
    evaluate: () => { evaluate() },
    stop() {
      stopped = true
      if (timer !== undefined) clearTimer(timer)
      timer = undefined
    },
  }
}

export type IdleController = ReturnType<typeof createIdleController>

/**
 * Coalesces live equity updates while the desktop UI is idle, so nothing is rendered until
 * it wakes, and then one update carries the latest quote per symbol and every candle bucket.
 * Bounded: past the limit the oldest candle buckets are dropped, never the latest quotes.
 */
export function createIdleUpdateBuffer(limit = 4_000) {
  const quotes = new Map<string, EquityMarketUpdate['quotes'][number]>()
  const candles = new Map<string, EquityMarketUpdate['candles'][number]>()
  let hyperliquid: EquityMarketUpdate['hyperliquid']
  let received = 0
  return {
    add(update: EquityMarketUpdate) {
      received += 1
      for (const quote of update.quotes) {
        quotes.delete(quote.symbol)
        quotes.set(quote.symbol, quote)
        if (quotes.size > limit) quotes.delete(quotes.keys().next().value!)
      }
      for (const event of update.candles) {
        const key = `${event.symbol}\u0000${event.market}\u0000${event.interval}\u0000${event.candle.time}`
        candles.delete(key)
        candles.set(key, event)
        if (candles.size > limit) candles.delete(candles.keys().next().value!)
      }
      if (update.hyperliquid) hyperliquid = update.hyperliquid
    },
    /** Updates received since the last drain (for diagnostics and probes). */
    get received() { return received },
    get size() { return quotes.size + candles.size + (hyperliquid ? 1 : 0) },
    drain(): EquityMarketUpdate | undefined {
      if (!quotes.size && !candles.size && !hyperliquid) { received = 0; return undefined }
      const update: EquityMarketUpdate = {
        quotes: [...quotes.values()],
        candles: [...candles.values()].sort((a, b) => a.candle.time - b.candle.time),
        ...(hyperliquid ? { hyperliquid } : {}),
      }
      quotes.clear(); candles.clear(); hyperliquid = undefined; received = 0
      return update
    },
  }
}
