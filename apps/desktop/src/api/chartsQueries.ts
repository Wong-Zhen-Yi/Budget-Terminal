import type { ChartsCompareRequest, ChartsHistoryRequest, ChartsRelationshipRequest } from '@shared/contract'
import { reads } from './reads'
import { useRead } from './useRead'

export function useChartsHistory(request: ChartsHistoryRequest, pollSeconds = 0) {
  return useRead(reads.chartsHistory(request), {
    enabled: Boolean(request.symbol),
    refetchInterval: pollSeconds ? pollSeconds * 1000 : false,
    refetchIntervalInBackground: false,
  })
}

export function useChartsCompare(request: ChartsCompareRequest) {
  return useRead(reads.chartsCompare(request), { enabled: request.symbols.length > 0 })
}

export function useChartsRelationship(request: ChartsRelationshipRequest, enabled: boolean) {
  return useRead(reads.chartsRelationship(request), { enabled })
}
