import { reads } from './reads'
import { useRead } from './useRead'

/**
 * The EIA weekly and OPEC daily lanes are long-cached in main, so this minute tick only
 * really refreshes the four crude and product quotes; the dated strip has its own TTL and
 * answers from cache on most ticks.
 */
export function useOil() {
  return useRead(reads.oil(), { refetchInterval: 60_000, placeholderData: previous => previous })
}
