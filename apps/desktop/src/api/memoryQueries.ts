import { useQuery } from './progressiveQuery'
import { api, queryKeys } from './client'
import { forcing } from './queries'
import { queryFreshness } from './queryPersistence'

/** While the archive backfill runs, poll so the history chart fills in as months are read. */
export const MEMORY_BACKFILL_POLL_MS = 20_000

export function useMemoryPrices() {
  return useQuery({
    queryKey: queryKeys.memoryPrices,
    queryFn: () => api.memoryPrices({ force: forcing() }),
    staleTime: queryFreshness(queryKeys.memoryPrices),
    refetchOnMount: false,
    refetchInterval: query => query.state.data?.data.archive.running ? MEMORY_BACKFILL_POLL_MS : false,
    placeholderData: previous => previous,
  })
}
