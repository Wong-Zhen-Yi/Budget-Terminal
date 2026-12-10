import { reads } from './reads'
import { useRead } from './useRead'

/**
 * The Economic page has no refresh timer, like `init_page42`, which creates none.
 *
 * A cold load is a decade of yearly treasury CSVs against a host that answers in 18-20s,
 * plus four other providers — the slowest fetch in the app. The main process caches the
 * payload on disk for six hours and serves it stale for a week, so a page revisit is free
 * and the global reload (F5) is the only way it goes back to the network.
 */
export function useEconomic(enabled: boolean) {
  return useRead(reads.economic(), { enabled, refetchInterval: false, placeholderData: previous => previous })
}
