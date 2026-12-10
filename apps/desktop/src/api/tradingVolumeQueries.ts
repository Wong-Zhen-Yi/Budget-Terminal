import { reads } from './reads'
import { useRead } from './useRead'

/**
 * The whole page in one call: a twelve-page screen plus one hundred daily charts.
 *
 * `refetchInterval` is deliberately off, which is the one place this page diverges from
 * the Pre-Market pattern. The reference has no timer either — `_p20_on_show` loads once
 * — and a background refetch here would quietly spend a hundred Yahoo requests every few
 * minutes on a page nobody is reading. F5 is the only way this refetches.
 */
export function useTradingVolumes() {
  return useRead(reads.tradingVolumes(), { refetchInterval: false })
}
