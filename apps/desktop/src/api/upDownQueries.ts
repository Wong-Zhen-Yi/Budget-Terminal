import type { UpDownRequest } from '@shared/contract'
import { reads } from './reads'
import { useRead } from './useRead'

export function useUpDown(request: Omit<UpDownRequest, 'force'>) {
  return useRead(reads.upDown(request), { refetchInterval: false, placeholderData: previous => previous })
}
