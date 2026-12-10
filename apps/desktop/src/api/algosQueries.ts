import { useQuery } from '@/api/progressiveQuery'
import type { UseQueryResult } from '@tanstack/react-query'

import type { AlgosPayload, Envelope } from '@shared/contract'
import { api, queryKeys } from './client'
import { forcing } from './queries'
import { queryFreshness } from './queryPersistence'

export function useAlgos(symbol: string): UseQueryResult<Envelope<AlgosPayload>> {
  return useQuery({
    queryKey: queryKeys.algos(symbol),
    queryFn: () => api.algos({ symbol, force: forcing() }),
    enabled: Boolean(symbol),
    staleTime: queryFreshness(queryKeys.algos(symbol)),
    placeholderData: (previous) => previous,
  })
}
