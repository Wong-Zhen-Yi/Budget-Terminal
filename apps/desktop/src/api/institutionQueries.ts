import { fetchRetainedQuery } from './snapshotResult'
import { useCallback } from 'react'
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useQuery } from '@/api/progressiveQuery'

import type {
  Envelope,
  InstitutionActivityPayload,
  InstitutionTickerActivityPayload,
} from '@shared/contract'
import { institutionConsensus } from '@shared/institutions'
import { api, queryKeys } from './client'
import { queryFreshness } from './queryPersistence'
import { forcing } from './queries'

export const INSTITUTION_ACTIVITY_LIMIT = 50

function normalizeQuarter(quarter: string): string {
  return quarter.replace(/\s+/g, ' ').trim()
}

/**
 * The dossier symbol the page opens on: the saved choice, else the quarter's most-traded
 * stock. Startup preloading resolves it the same way so the first visit is already warm.
 */
export function institutionDossierSymbol(
  saved: string,
  payload: InstitutionActivityPayload | undefined,
): string {
  if (saved) return saved
  if (!payload) return ''
  return institutionConsensus(payload).symbolRows[0]?.symbol ?? payload.buyRows[0]?.symbol ?? ''
}

export function useInstitutionActivity(
  quarter: string,
): UseQueryResult<Envelope<InstitutionActivityPayload>> {
  const normalized = normalizeQuarter(quarter)
  return useQuery({
    queryKey: queryKeys.institutionActivity(normalized),
    queryFn: () => api.institutionActivity({ quarter: normalized, limit: INSTITUTION_ACTIVITY_LIMIT, force: forcing() }),
    staleTime: queryFreshness(queryKeys.institutionActivity(normalized)),
    refetchInterval: false,
    placeholderData: (previous) => previous,
  })
}

export function useRefreshInstitutionActivity(): (
  quarter: string,
) => Promise<Envelope<InstitutionActivityPayload>> {
  const queryClient = useQueryClient()
  return useCallback(async (quarter: string) => {
    const normalized = normalizeQuarter(quarter)
    return fetchRetainedQuery(queryClient, queryKeys.institutionActivity(normalized), () =>
      api.institutionActivity({ quarter: normalized, limit: INSTITUTION_ACTIVITY_LIMIT, force: true }))
  }, [queryClient])
}

export function useInstitutionTickerActivity(
  symbol: string,
): UseQueryResult<Envelope<InstitutionTickerActivityPayload>> {
  return useQuery({
    queryKey: queryKeys.institutionTickerActivity(symbol),
    queryFn: () => api.institutionTickerActivity({ symbol, force: forcing() }),
    staleTime: queryFreshness(queryKeys.institutionTickerActivity(symbol)),
    enabled: Boolean(symbol),
    refetchInterval: false,
    placeholderData: (previous) => previous,
  })
}

export function useRefreshInstitutionTickerActivity(): (
  symbol: string,
) => Promise<Envelope<InstitutionTickerActivityPayload>> {
  const queryClient = useQueryClient()
  return useCallback(async (symbol: string) =>
    fetchRetainedQuery(queryClient, queryKeys.institutionTickerActivity(symbol), () =>
      api.institutionTickerActivity({ symbol, force: true })), [queryClient])
}
