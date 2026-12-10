import { useCallback } from 'react'
import { useQueryClient, type QueryClient, type UseQueryOptions, type UseQueryResult } from '@tanstack/react-query'
import { currentPageForced } from './pageProgress'
import { useQuery } from './progressiveQuery'
import type { Read } from './reads'
import { fetchRetainedQuery, retainedLoader } from './snapshotResult'

/** Query options for a read. The global reload (F5) forces it; nothing else does. */
export function readOptions<T>(read: Read<T>) {
  return { queryKey: read.queryKey, queryFn: () => read.load({ force: currentPageForced() }), staleTime: read.staleTime }
}

/** Observe a read from a page. `options` sets when it runs, never what it loads. */
export function useRead<T>(read: Read<T>, options?: Omit<UseQueryOptions<T>, 'queryKey'>): UseQueryResult<T> {
  return useQuery({ ...readOptions(read), ...options })
}

/** The same options for `useQueries`, which bypasses the page `useQuery` wrapper. */
export function retainedReadOptions<T>(client: QueryClient, read: Read<T>) {
  const options = readOptions(read)
  return { ...options, queryFn: retainedLoader(client, read.queryKey, options.queryFn) }
}

/** Fetch a read again now, past every cache, keeping the snapshot on screen if that fails. */
export function refreshRead<T>(client: QueryClient, read: Read<T>): Promise<T> {
  return fetchRetainedQuery(client, read.queryKey, () => read.load({ force: true }))
}

export function useRefreshRead(): <T>(read: Read<T>) => Promise<T> {
  const client = useQueryClient()
  return useCallback(read => refreshRead(client, read), [client])
}
