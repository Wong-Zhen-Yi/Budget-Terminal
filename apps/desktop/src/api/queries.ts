import { useCallback, useEffect } from 'react'
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useQuery } from '@/api/progressiveQuery'

import type {
  Envelope,
  PortfolioMutation,
  PortfolioPayload,
  TimeframeLabel,
} from '@shared/contract'
import { currentPageForced } from './pageProgress'
import { api, queryKeys } from './client'
import { NEWS_REFRESH_MS, QUOTE_REFRESH_MS } from './refreshRates'
import { reads } from './reads'
import { useRead } from './useRead'
import { readPortfolioWithCharts } from '@/stores/charts'

/** True only within the focused page query being explicitly reloaded. */
export function forcing(): boolean {
  return currentPageForced()
}

export function usePortfolio(): UseQueryResult<Envelope<PortfolioPayload>> {
  const queryClient = useQueryClient()

  // The PySide6 app still owns edits, so pick up its writes instead of polling the file.
  useEffect(
    () =>
      api.onPortfolioChanged(() => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.portfolio })
      }),
    [queryClient],
  )

  return useQuery({
    queryKey: queryKeys.portfolio,
    queryFn: readPortfolioWithCharts,
    staleTime: Infinity,
  })
}

export function useQuotes(holdings: string[], includeMacro = false) {
  return useRead(reads.quotes(holdings), {
    enabled: includeMacro || holdings.length > 0,
    refetchInterval: query => {
      const meta = query.state.data?.meta
      return query.state.status !== 'error' && meta && (meta.freshness === 'fresh' || meta.freshness === 'cached') && meta.expiresAt !== undefined
        ? Math.max(QUOTE_REFRESH_MS, meta.expiresAt - Date.now()) : QUOTE_REFRESH_MS
    },
    refetchIntervalInBackground: false,
    staleTime: QUOTE_REFRESH_MS / 2,
  })
}

export function useChart(symbol: string, timeframe: TimeframeLabel) {
  return useRead(reads.chart(symbol, timeframe), { enabled: Boolean(symbol) })
}

export function useOptions(symbol: string) {
  return useRead(reads.options(symbol), { enabled: Boolean(symbol) })
}

export function useTargets(tickers: string[]) {
  return useRead(reads.targets(tickers), { enabled: tickers.length > 0 })
}

export function useNews(tickers: string[], live = false) {
  const read = reads.news(tickers)
  return useRead(read, {
    // Live polling and its Refresh button must bypass the service's longer TTL.
    queryFn: () => read.load({ force: live || forcing() }),
    enabled: tickers.length > 0,
    refetchInterval: live ? NEWS_REFRESH_MS : false,
    refetchIntervalInBackground: false,
  })
}

export function useFundamentals(tickers: string[]) {
  return useRead(reads.fundamentals(tickers), { enabled: tickers.length > 0 })
}

/**
 * Apply one portfolio edit. The main process answers with the whole re-read document,
 * which is written straight into the cache so the table reflects the stored state
 * rather than an optimistic guess — a rejected edit then simply renders unchanged.
 */
export function usePortfolioMutation(): (
  mutation: PortfolioMutation,
) => Promise<Envelope<PortfolioPayload>> {
  const queryClient = useQueryClient()
  return useCallback(
    async (mutation) => {
      const result = await api.mutatePortfolio(mutation)
      queryClient.setQueryData(queryKeys.portfolio, result)
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings })
      return result
    },
    [queryClient],
  )
}
