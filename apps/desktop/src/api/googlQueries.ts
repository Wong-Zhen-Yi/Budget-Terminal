import { reads } from './reads'
import { useRead } from './useRead'

export function useGoogl() {
  return useRead(reads.googl(), { refetchInterval: false, placeholderData: previous => previous })
}
