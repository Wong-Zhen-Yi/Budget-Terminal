import { reads } from './reads'
import { useRead } from './useRead'

/**
 * The BMNR page's single query.
 *
 * The startup scheduler owns hourly snapshots, so mounting the page adds no timer.
 * F5 can also request a new snapshot through the shared provider gates.
 */
export function useBmnr() {
  return useRead(reads.bmnr(), { refetchInterval: false, placeholderData: previous => previous })
}
