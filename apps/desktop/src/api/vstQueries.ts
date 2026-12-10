import { reads } from './reads'
import { useRead } from './useRead'

export function useVst() {
  return useRead(reads.vst(), { refetchInterval: false, placeholderData: previous => previous })
}
