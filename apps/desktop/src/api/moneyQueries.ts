import { reads } from './reads'
import { useRead } from './useRead'

/** Seven FRED series, refreshed on demand; the service owns freshness and stale fallback. */
export function useMoney(enabled: boolean) {
  return useRead(reads.money(), { enabled, refetchInterval: false, placeholderData: previous => previous })
}
