import { useCallback } from 'react'

import type { Envelope, StocksPayload } from '@shared/contract'
import { reads } from './reads'
import { useRead, useRefreshRead } from './useRead'

export function useStocks(symbol: string, snapshot: StocksPayload | null) {
  return useRead(reads.stocks(symbol), {
    enabled: Boolean(symbol),
    placeholderData:
      snapshot?.symbol === symbol
        ? {
            data: snapshot,
            meta: { source: 'restored Stocks session', freshness: 'cached', fetchedAt: snapshot.generatedAt },
            errors: [],
          }
        : undefined,
  })
}

export function useRefreshStocks(): (symbol: string) => Promise<Envelope<StocksPayload>> {
  const refresh = useRefreshRead()
  return useCallback((symbol) => refresh(reads.stocks(symbol)), [refresh])
}
