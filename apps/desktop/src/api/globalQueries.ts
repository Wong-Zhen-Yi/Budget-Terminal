import { reads } from './reads'
import { useRead } from './useRead'

/**
 * Seventeen world indexes in one call. Six years of daily history is the same answer all
 * six interval buttons measure against, so switching interval never refetches.
 */
export function useGlobalMarkets() {
  return useRead(reads.globalMarkets())
}
