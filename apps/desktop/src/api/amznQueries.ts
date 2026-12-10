import { reads } from './reads'
import { useRead } from './useRead'

export function useAmzn() {
  return useRead(reads.amzn(), { refetchInterval: false, placeholderData: previous => previous })
}
