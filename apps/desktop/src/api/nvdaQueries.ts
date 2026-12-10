import { reads } from './reads'
import { useRead } from './useRead'

export function useNvda() {
  return useRead(reads.nvda(), { refetchInterval: false })
}
