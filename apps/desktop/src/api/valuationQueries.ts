import { useCallback } from 'react'
import { reads } from './reads'
import { useRead, useRefreshRead } from './useRead'

/**
 * The Valuation page has no refresh timer, like `init_page23`, which creates none: a load
 * is a 16-peer fan-out plus statements, and the reference only ever refetches on Load, on
 * a peer-list change and on F5.
 */
export function useValuation(symbol: string, customPeers: string[], enabled: boolean) {
  return useRead(reads.valuation(symbol, customPeers), { enabled: enabled && Boolean(symbol), refetchInterval: false, placeholderData: previous => previous })
}

/**
 * Register the forced load before the ticker/peer observer renders. A new observer joins
 * this request, and loading/errors belong to the same query.
 */
export function useRefreshValuation(): (symbol: string, customPeers: string[]) => Promise<void> {
  const refresh = useRefreshRead()
  return useCallback(async (symbol, customPeers) => { await refresh(reads.valuation(symbol, customPeers)) }, [refresh])
}
