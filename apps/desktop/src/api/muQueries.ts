import { reads } from './reads'
import { useRead } from './useRead'

export function useMu() {
  return useRead(reads.mu(), { refetchInterval: false, placeholderData: previous => previous })
}
