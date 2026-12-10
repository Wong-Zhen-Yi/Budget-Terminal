import { useCallback } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { SP500_OVERVIEW_PARTS, type Sp500BreadthRequest } from '@shared/sp500'
import { api } from './client'
import { reads } from './reads'
import { refreshRead, retainedReadOptions, useRead } from './useRead'

export function useSp500() {
  const client = useQueryClient()
  const queries = useQueries({ queries: SP500_OVERVIEW_PARTS.map((part) => ({
    ...retainedReadOptions(client, reads.sp500(part)),
    refetchOnWindowFocus: false,
  })) })
  const breadth = useRead(reads.sp500Breadth(), {
    refetchInterval: (query) => query.state.data?.data.state === 'running' ? 1000 : false,
    refetchOnMount: false })
  const refresh = useCallback(() => Promise.allSettled(SP500_OVERVIEW_PARTS.map((part) => refreshRead(client, reads.sp500(part)))), [client])
  const scan = useCallback(async (request: Sp500BreadthRequest) => {
    client.setQueryData(reads.sp500Breadth().queryKey, await api.sp500Breadth(request))
  }, [client])
  return { queries, breadth, refresh, scan }
}

export function useSp500Incorporation() {
  return useRead(reads.sp500('incorporation'), { refetchOnWindowFocus: false })
}
