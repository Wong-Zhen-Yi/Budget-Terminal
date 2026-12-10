import { FRESHNESS } from '@shared/freshness'
import { reads } from './reads'
import { useRead } from './useRead'

export function useHomebuilders() {
  return useRead(reads.homebuilders(), {
    // Startup prepares the page; active polling renews prices without forcing
    // twelve-hour profiles or ten-minute news to reload on every cycle.
    refetchOnMount: false, refetchOnWindowFocus: false,
    refetchInterval: FRESHNESS.homebuilders, refetchIntervalInBackground: false,
  })
}
