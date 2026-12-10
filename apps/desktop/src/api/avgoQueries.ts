import { reads } from './reads'
import { useRead } from './useRead'

export function useAvgo() {
  return useRead(reads.avgo(), { refetchInterval: false, placeholderData: previous => previous })
}
