import { reads } from './reads'
import { useRead } from './useRead'

/** While the archive backfill runs, poll so the history chart fills in as months are read. */
export const MEMORY_BACKFILL_POLL_MS = 20_000

export function useMemoryPrices() {
  return useRead(reads.memoryPrices(), {
    refetchOnMount: false,
    refetchInterval: query => query.state.data?.data.archive.running ? MEMORY_BACKFILL_POLL_MS : false,
    placeholderData: previous => previous,
  })
}
