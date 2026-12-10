import { reads } from './reads'
import { useRead } from './useRead'

export function useSofi() {
  return useRead(reads.sofi(), { refetchInterval: false, placeholderData: previous => previous })
}
