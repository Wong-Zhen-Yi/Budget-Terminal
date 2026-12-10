import { reads } from './reads'
import { useRead } from './useRead'

/** One query per Capitol Trades page, matching the reference's page-numbered disk caches. */
export function usePoliticsPage(page: number) {
  return useRead(reads.politicsPage(page), { placeholderData: previous => previous })
}
