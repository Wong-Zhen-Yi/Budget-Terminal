import { useCallback } from 'react'

import type { Envelope, FundamentalsPagePayload } from '@shared/contract'
import { reads } from './reads'
import { useRead, useRefreshRead } from './useRead'

export function useFundamentalsPage(symbol: string, snapshot: FundamentalsPagePayload | null) {
  return useRead(reads.fundamentalsPage(symbol), {
    enabled: Boolean(symbol),
    placeholderData:
      snapshot?.symbol === symbol && snapshot.displayCurrency === 'USD' && snapshot.currencyVersion === 2
        ? {
            data: snapshot,
            meta: {
              source: 'restored Fundamentals session',
              freshness: 'cached',
              fetchedAt: snapshot.generatedAt,
            },
            errors: [],
          }
        : undefined,
  })
}

export function useRefreshFundamentalsPage(): (symbol: string) => Promise<Envelope<FundamentalsPagePayload>> {
  const refresh = useRefreshRead()
  return useCallback((symbol) => refresh(reads.fundamentalsPage(symbol)), [refresh])
}
