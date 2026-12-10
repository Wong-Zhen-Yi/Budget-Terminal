import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import type { HeatmapEtfKey, HeatmapPayload } from '@shared/contract'
import { HEATMAP_REPLAY_RETRY_MS } from '@shared/heatmap'
import { api } from './client'
import { currentPageForced } from './pageProgress'
import { reads } from './reads'
import { snapshotNeedsHeatmapReplay } from './snapshotResult'
import { useRead } from './useRead'

/**
 * One query per index, so the three buttons hold three independent payloads the way
 * `_p17_results` does and switching back to one already loaded is instant.
 *
 * Startup warms the default SPY map. Other index buttons load their own query on first
 * selection in the foreground: the user is waiting on it, and the phone client queues
 * unranked background reads behind every startup preload. Replay recovery and retries
 * after a failure use the background lane and stop once history is playable.
 */
export function useHeatmap(etf: HeatmapEtfKey) {
  const queryClient = useQueryClient()
  const read = reads.heatmap(etf)
  return useRead(read, {
    queryFn: () => {
      const force = currentPageForced()
      const state = queryClient.getQueryState(read.queryKey)
      const retry = Boolean(state?.data || state?.errorUpdatedAt)
      return read.load({ force, background: !force && retry })
    },
    refetchOnMount: query => snapshotNeedsHeatmapReplay(query.queryKey, query.state.data)
      && !query.state.errorUpdatedAt ? 'always' : false,
    refetchInterval: query => query.state.fetchStatus === 'idle'
      && (!query.state.data || snapshotNeedsHeatmapReplay(query.queryKey, query.state.data))
      ? HEATMAP_REPLAY_RETRY_MS : false,
    placeholderData: (previous) => previous,
  })
}

/** Read local previews while the normal query (including startup warm-up) completes. */
export function useHeatmapProgress(etf: HeatmapEtfKey, loading: boolean): HeatmapPayload | null {
  const [preview, setPreview] = useState<HeatmapPayload | null>(null)
  useEffect(() => {
    setPreview(null)
    if (!loading) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      try {
        const payload = await api.heatmapProgress(etf)
        if (!cancelled && payload?.etf === etf) setPreview(payload)
      } catch {
        // The completed query owns provider errors and retry status.
      } finally {
        if (!cancelled) timer = setTimeout(() => void poll(), 500)
      }
    }
    void poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [etf, loading])
  return loading && preview?.etf === etf ? preview : null
}
