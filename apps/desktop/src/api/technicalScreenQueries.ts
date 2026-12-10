import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { Envelope, TechnicalScanPayload } from '@shared/contract'
import { api, queryKeys } from './client'
import { reads } from './reads'
import { useRead } from './useRead'

/** Disabled queries still read the persisted renderer snapshot without starting a scan. */
export function useTechnicalSnapshot() {
  return useRead(reads.technicalScan(), { enabled: false })
}

export function useTechnicalScan() {
  const queryClient = useQueryClient()
  return useMutation<Envelope<TechnicalScanPayload | null>, Error, void>({
    mutationFn: () => api.technicalScan(),
    onSuccess: (result) => {
      if (result.data) queryClient.setQueryData(queryKeys.technicalScreen, result)
    },
  })
}
