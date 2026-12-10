import type { PriceScreenRequest } from '@shared/contract'
import { reads } from './reads'
import { useRead } from './useRead'

export function usePriceScreen(request: PriceScreenRequest) {
  return useRead(reads.priceScreen(request), { refetchInterval: false })
}
