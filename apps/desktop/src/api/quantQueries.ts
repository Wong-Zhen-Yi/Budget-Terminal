import { useMutation, useQueryClient } from '@tanstack/react-query'

import type {
  Envelope,
  QuantPairDetail,
  QuantPairRequest,
  QuantScanPayload,
  QuantScanRequest,
} from '@shared/contract'
import { api, queryKeys } from './client'
import { reads } from './reads'
import { useRead } from './useRead'

export function useQuantLatest() {
  return useRead(reads.quantLatest())
}

export function useQuantScan() {
  const queryClient = useQueryClient()
  return useMutation<Envelope<QuantScanPayload | null>, Error, QuantScanRequest>({
    mutationFn: (request) => api.quantScan(request),
    onSuccess: (result) => queryClient.setQueryData(queryKeys.quant, result),
  })
}

export function useQuantPair() {
  return useMutation<Envelope<QuantPairDetail | null>, Error, QuantPairRequest>({
    mutationFn: (request) => api.quantPair(request),
  })
}
