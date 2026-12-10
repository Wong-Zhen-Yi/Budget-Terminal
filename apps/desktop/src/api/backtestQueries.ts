import { useMutation, type UseMutationResult } from '@tanstack/react-query'

import type { BacktestPayload, BacktestRequest, Envelope } from '@shared/contract'
import { api } from './client'
import { reads } from './reads'
import { useRead } from './useRead'

export function useBacktestQuotes(holdings: string[]) {
  return useRead(reads.backtestQuotes(holdings), {
    enabled: holdings.length > 0,
    staleTime: Infinity,
    refetchInterval: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

/** Backtest is user-triggered; changing controls never fetches on its own. */
export function useBacktest(): UseMutationResult<Envelope<BacktestPayload>, Error, BacktestRequest> {
  return useMutation({ mutationFn: (request) => api.backtest(request) })
}
