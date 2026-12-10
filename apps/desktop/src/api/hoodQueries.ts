import { reads } from './reads'
import { useRead } from './useRead'

export function useHood() {
  return useRead(reads.hood(), { refetchInterval: false, placeholderData: previous => previous })
}
