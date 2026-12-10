import { reads } from './reads'
import { useRead } from './useRead'

/** Physical lanes are long-cached in main; this minute tick refreshes only market proxies. */
export function useGold() {
  return useRead(reads.gold(), { refetchInterval: 60_000, placeholderData: previous => previous })
}
