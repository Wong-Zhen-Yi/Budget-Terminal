import { useQueries, useQueryClient } from '@tanstack/react-query'
import { reads } from './reads'
import { refreshRead, retainedReadOptions } from './useRead'

export function useScorecardCompanies(symbols: string[]) {
  const client = useQueryClient()
  return useQueries({ queries: symbols.map(symbol => ({
    ...retainedReadOptions(client, reads.scorecardCompany(symbol)),
    refetchOnMount: false,
    refetchInterval: false as const,
  })) })
}

/** Refresh the shared Fundamentals cache, retaining each company's usable snapshot. */
export function useRefreshScorecard() {
  const client = useQueryClient()
  return (symbols: string[]) => Promise.allSettled(symbols.map(symbol => refreshRead(client, reads.scorecardCompany(symbol))))
}
