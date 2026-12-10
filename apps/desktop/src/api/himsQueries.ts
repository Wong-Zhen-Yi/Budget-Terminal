import { reads } from './reads'
import { useRead } from './useRead'

export function useHims() {
  return useRead(reads.hims(), {
    // Startup refreshes expired snapshots; opening the page reuses that result.
    // Retain it even while the page's query observer is suspended or unmounted.
    refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    refetchInterval: false, placeholderData: previous => previous,
  })
}
