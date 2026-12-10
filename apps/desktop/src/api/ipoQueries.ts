import { reads } from './reads'
import { useRead } from './useRead'

/**
 * The IPO page's two queries.
 *
 * Both are preloaded at app startup, including when the IPO tab has not been visited.
 * The service reuses fresh disk caches and fetches on a cache miss. There is no timer;
 * The global reload (F5) forces a network load even while the daily cache is fresh.
 *
 * They are separate keys on purpose: a failed upcoming scrape must not evict the completed
 * rows, which is the same isolation the two envelopes already carry.
 */

/** `_p21_restore_cached_ipo_calendar`, then `_p21_refresh_upcoming_ipo_calendar`. */
export function useUpcomingIpos() {
  return useRead(reads.ipoUpcoming(), { refetchInterval: false, placeholderData: previous => previous })
}

/** `_p21_restore_cached_completed_ipos`, then `_p21_refresh_completed_ipos`. */
export function useCompletedIpos(year: number) {
  return useRead(reads.ipoCompleted(year), { refetchInterval: false, placeholderData: previous => previous })
}
