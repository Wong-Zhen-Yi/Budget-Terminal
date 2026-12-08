import { focusManager, type QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import type { IdleModeStatus } from '@shared/idleMode'

/**
 * Renderer side of low-resource idle mode (docs/idle-mode.md). The main process decides when
 * the desktop UI is idle; this module applies it and reports meaningful input.
 *
 * While idle: TanStack treats the window as unfocused, so interval refetches that run only in
 * the foreground pause; startup maintenance refreshes wait (initial page loads and retries of
 * unhealthy pages continue); CSS animations and the per-second clock stop; live quotes are
 * held in the main process and arrive as one update on wake. In-flight requests, mutations
 * and agent runs are never cancelled.
 */

export const idleQueryKey = ['idleMode'] as const

interface DesktopIdleState {
  idle: boolean
  set: (idle: boolean) => void
}

export const useDesktopIdleStore = create<DesktopIdleState>(set => ({ idle: false, set: idle => set({ idle }) }))
export const useDesktopIdle = () => useDesktopIdleStore(state => state.idle)
export const isDesktopIdleNow = () => useDesktopIdleStore.getState().idle

const wakeListeners = new Set<() => void>()
/** Called once each time the desktop UI wakes. */
export function onDesktopWake(listener: () => void): () => void {
  wakeListeners.add(listener)
  return () => { wakeListeners.delete(listener) }
}

/** Input that means someone is using this window. Pointer movement counts; scroll and wheel too. */
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'focus'] as const
/** While active, tell the main process at most this often; an idle window reports the first input at once. */
export const ACTIVITY_REPORT_MS = 15_000

let reportInput: () => void = () => {}
/** Meaningful input that arrives without a DOM event, such as a gamepad press. */
export function reportDesktopActivity() { reportInput() }

export function applyDesktopIdle(idle: boolean) {
  const previous = isDesktopIdleNow()
  if (previous === idle) return
  useDesktopIdleStore.getState().set(idle)
  if (typeof document !== 'undefined') {
    if (idle) document.documentElement.dataset.idle = ''
    else delete document.documentElement.dataset.idle
  }
  if (idle) focusManager.setFocused(false)
  else {
    // Back to the browser's own visibility tracking; this also resumes paused intervals.
    focusManager.setFocused(undefined)
    for (const listener of wakeListeners) listener()
  }
}

/**
 * Follow the main process's idle state and report input. Returns a stop function.
 * Tolerates bridges without idle support (mobile, UI probe fixtures).
 */
export function startDesktopIdleMode(client: QueryClient, target: Window = window): () => void {
  const api = target.api
  if (!api?.onIdleModeChanged || !api.idleActivity) return () => {}
  const apply = (status: IdleModeStatus) => {
    client.setQueryData(idleQueryKey, status)
    applyDesktopIdle(status.desktopIdle)
  }
  const stop = api.onIdleModeChanged(apply)
  let lastReport = 0
  const report = () => {
    const time = Date.now()
    if (!isDesktopIdleNow() && time - lastReport < ACTIVITY_REPORT_MS) return
    lastReport = time
    // Wake locally at once; the main process confirms with its own state change.
    applyDesktopIdle(false)
    void api.idleActivity().catch(() => undefined)
  }
  const options = { capture: true, passive: true } as const
  for (const event of ACTIVITY_EVENTS) target.addEventListener(event, report, options)
  reportInput = report
  void api.idleModeStatus?.().then(status => { if (status) apply(status) }).catch(() => undefined)
  return () => {
    stop()
    if (reportInput === report) reportInput = () => {}
    for (const event of ACTIVITY_EVENTS) target.removeEventListener(event, report, options)
    applyDesktopIdle(false)
  }
}
