import { useCallback, useEffect, useState } from 'react'
import { TABS, type Freshness } from '@shared/contract'
import type { ScreenshotCommand } from '@shared/screenshot'
import { useDataHealth, type HealthRecord } from '@/stores/dataHealth'
import { isPageFramePainted } from './firstRender'
import { effectiveFreshness } from './snapshotHealth'

const CHUNK_WAIT_DEADLINE_MS = 5_000
const SEVERITY: Record<Freshness, number> = { failed: 3, partial: 2, stale: 1, cached: 0, fresh: 0 }

export function pageScreenshotStatus(
  pageId: string,
  state: {
    records: Record<string, HealthRecord>
    startup: ReturnType<typeof useDataHealth.getState>['startup']
  } = useDataHealth.getState(),
  now = Date.now(),
): string {
  const startupPage = state.startup?.pages?.[pageId]
  const current = Object.values(state.records).filter((record) => record.page === pageId && !record.previousSession)
  const evaluated = current.map((record) => ({
    record,
    freshness: effectiveFreshness({
      data: null,
      errors: [],
      meta: { source: record.source, freshness: record.freshness, fetchedAt: record.fetchedAt, expiresAt: record.expiresAt },
    }, now, record.freshnessMs),
  }))
  const failed = evaluated.find((entry) => entry.freshness === 'failed')
  if (failed) return `${failed.record.label}: ${failed.record.failureReason || 'failed'}`
  if (startupPage?.state === 'failed') return startupPage.reason || 'Page load failed'
  if (startupPage?.state === 'loading') return startupPage.reason || 'Loading page data...'
  const degraded = evaluated
    .filter((entry) => SEVERITY[entry.freshness] > 0)
    .sort((a, b) => SEVERITY[b.freshness] - SEVERITY[a.freshness])[0]
  if (degraded || startupPage?.state === 'degraded') return 'Current page data loaded'
  if (evaluated.length) return 'Current page data: OK'
  return startupPage?.reason || 'No remote data required'
}

/** Capture overrides presentation only: navigation preferences and startup loads stay intact. */
export function useMcpScreenshot() {
  const [command, setCommand] = useState<ScreenshotCommand | null>(null)
  useEffect(() => window.api.onScreenshotRequested(setCommand), [])
  const complete = useCallback((id: string) => {
    setCommand((current) => current?.id === id ? null : current)
  }, [])
  return { command, complete }
}

export function useScreenshotReady(command: ScreenshotCommand | null, pageId: string, obscured: boolean, startupLoading: boolean, complete: (id: string) => void) {
  useEffect(() => {
    if (!command) return
    let cancelled = false
    let firstFrame = 0
    let secondFrame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = Date.now() + CHUNK_WAIT_DEADLINE_MS
    const findPaintedPage = () => [...document.querySelectorAll<HTMLElement>('[data-page-id]')]
      .find((element) => element.dataset.pageId === pageId && isPageFramePainted(element))
    const settleAndReport = () => {
      // Commit the page, let ResizeObservers size its charts, and give canvases a paint.
      secondFrame = requestAnimationFrame(() => {
        timer = setTimeout(() => {
          if (cancelled) return
          const page = findPaintedPage()
          void window.api.screenshotReady({
            id: command.id, pageId, label: TABS.find((tab) => tab.id === pageId)?.label ?? pageId,
            obscured, startupLoading, status: pageScreenshotStatus(pageId),
            error: !page ? 'The requested page did not render.' : undefined,
          }).catch(() => { /* Capture may have timed out or the host may be shutting down. */ })
            .finally(() => { if (command.page === null) complete(command.id) })
        }, 250)
      })
    }
    const waitForChunk = () => {
      if (cancelled) return
      if (findPaintedPage() || Date.now() >= deadline) settleAndReport()
      else firstFrame = requestAnimationFrame(waitForChunk)
    }
    firstFrame = requestAnimationFrame(waitForChunk)
    return () => {
      cancelled = true
      cancelAnimationFrame(firstFrame)
      cancelAnimationFrame(secondFrame)
      clearTimeout(timer)
    }
  }, [command, pageId, obscured, startupLoading, complete])
}
