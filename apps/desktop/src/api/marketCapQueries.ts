import type { MarketCapTier } from '@shared/contract'
import { useRef } from 'react'
import { currentPageForced } from './pageProgress'
import { reads, type Read } from './reads'
import { useRead } from './useRead'

/** A read with its own refresh, which keeps the rows on screen while it runs. */
function useRefreshableRead<T>(read: Read<T>, enabled = true) {
  const force = useRef(false)
  const query = useRead(read, {
    queryFn: () => read.load({ force: force.current || currentPageForced() }),
    enabled,
    refetchInterval: false,
    refetchOnWindowFocus: false,
  })
  const refresh = async () => {
    if (!enabled) return
    force.current = true
    try { await query.refetch() } finally { force.current = false }
  }
  return { ...query, refresh }
}

export function useMarketCap(tier: MarketCapTier) {
  return useRefreshableRead(reads.marketCap(tier))
}

export function useMarketCapSales(symbols: string[]) {
  return useRefreshableRead(reads.marketCapSales(symbols), symbols.length > 0)
}
