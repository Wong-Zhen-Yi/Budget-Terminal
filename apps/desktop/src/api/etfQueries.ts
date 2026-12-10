import { useCallback } from 'react'
import { reads } from './reads'
import { useRead, useRefreshRead } from './useRead'

const policy = { refetchInterval: false, refetchOnWindowFocus: false, retry: false } as const

export function useEtfHoldings(ticker: string) {
  const symbol = ticker.trim().toUpperCase()
  return useRead(reads.etfHoldings(symbol), { ...policy, enabled: Boolean(symbol) })
}

/** Basket analysis is an explicit action, never an automatic quote fan-out on tab selection. */
export function useEtfArbitrage(ticker: string) {
  return useRead(reads.etfArbitrage(ticker.trim().toUpperCase()), { ...policy, enabled: false })
}

export function useEtfAum() {
  return useRead(reads.etfAum(), policy)
}

/** Holdings keep their own snapshot and timestamp; this replaces only the basket. */
export function useRefreshEtfArbitrage(): (ticker: string) => Promise<void> {
  const refresh = useRefreshRead()
  return useCallback(async (ticker: string) => {
    const symbol = ticker.trim().toUpperCase()
    if (symbol) await refresh(reads.etfArbitrage(symbol))
  }, [refresh])
}
