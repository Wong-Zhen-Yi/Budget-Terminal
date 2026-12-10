import { useCallback } from 'react'
import { reads } from './reads'
import { useRead, useRefreshRead } from './useRead'

export function useAnthropic() {
  return useRead(reads.anthropic(), { refetchInterval: false, placeholderData: previous => previous })
}

export function useRefreshAnthropic() {
  const refresh = useRefreshRead()
  return useCallback(() => refresh(reads.anthropic()), [refresh])
}
