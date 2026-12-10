import { useCallback } from 'react'

import type { ChartsInterval } from '@shared/contract'
import { reads } from './reads'
import { useRead, useRefreshRead } from './useRead'

/**
 * The Projections page's single query.
 *
 * `refetchInterval: false`, and nothing runs until the page asks: `init_page28` fires
 * no request, and `_p28_on_show` only issues the first load once the tab is actually
 * opened. One load is a chart plus one chain request per listed expiry — 21 for AAPL —
 * so a background refetch would be among the most expensive things in the app, the same
 * rule as Trading Volumes, News, Crypto and Options.
 */
export function useProjections(symbol: string, timeframe: ChartsInterval, enabled: boolean) {
  return useRead(reads.projections(symbol, timeframe), { enabled: enabled && Boolean(symbol), refetchInterval: false, placeholderData: previous => previous })
}

/** Load: a forced refetch written straight into the cache the hook reads. */
export function useRefreshProjections(): (symbol: string, timeframe: ChartsInterval) => Promise<void> {
  const refresh = useRefreshRead()
  return useCallback(async (symbol, timeframe) => { await refresh(reads.projections(symbol, timeframe)) }, [refresh])
}
