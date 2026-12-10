import { reads } from './reads'
import { useRead } from './useRead'

export function useBitcoin() {
  return useRead(reads.bitcoin(), { refetchInterval: false, placeholderData: previous => previous })
}
