import { useQueries, useQueryClient } from '@tanstack/react-query'
import type { UpDownRow } from '@shared/contract'
import { reads } from './reads'
import { upDownTargetBatches } from './upDownTargets'
import { retainedLoader } from './snapshotResult'

export { upDownTargetBatches, upDownTargetsKey } from './upDownTargets'

export function useUpDownTargets(rows: UpDownRow[], force: boolean, revision: number) {
  const client = useQueryClient()
  const batches = upDownTargetBatches(rows)
  const queries = useQueries({ queries: batches.map(tickers => {
    const read = reads.upDownTargets(tickers, force ? revision : 0)
    return { queryKey: read.queryKey, staleTime: read.staleTime, queryFn: retainedLoader(client, read.queryKey, () => read.load({ force })) }
  }) })
  const targets: Record<string, number | null> = {}
  let resolved = 0
  let available = 0
  let failures = 0
  let loading = false
  queries.forEach((query, index) => {
    loading ||= query.isPending || query.isFetching
    if (query.isError || query.data?.meta.freshness === 'failed') failures += 1
    if (query.data || query.isError) {
      resolved += batches[index].length
      for (const ticker of batches[index]) {
        const target = query.data?.data.targets[ticker] ?? null
        targets[ticker] = target
        if (target !== null) available += 1
      }
    }
  })
  return { targets, resolved, available, failures, loading }
}
