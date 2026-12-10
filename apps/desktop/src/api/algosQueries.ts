import { reads } from './reads'
import { useRead } from './useRead'

export function useAlgos(symbol: string) {
  return useRead(reads.algos(symbol), { enabled: Boolean(symbol) })
}
