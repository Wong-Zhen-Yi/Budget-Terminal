import { reads } from './reads'
import { useRead } from './useRead'
import { PRE_MARKET_REFRESH_MS } from './refreshRates'

/**
 * All six Pre-Market blocks in one call.
 *
 * The reference drives this page off a 15-minute `QTimer` that keeps running whether or
 * not the page is on screen, then defers rendering until it is. React Query gets the
 * same cadence, but `refetchIntervalInBackground: false` is the closer analogue of the
 * deferral — a hidden window stops asking rather than fetching into nothing.
 */
export function usePreMarket() {
  return useRead(reads.preMarket(), { refetchInterval: PRE_MARKET_REFRESH_MS, refetchIntervalInBackground: false })
}
