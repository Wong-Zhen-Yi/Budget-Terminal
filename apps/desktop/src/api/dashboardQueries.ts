import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query'

import { MACRO_SYMBOLS, type ChartPayload, type Envelope } from '@shared/contract'
import { reads } from './reads'
import { retainedReadOptions } from './useRead'

// Stable combined results keep the dashboard's health-report effect from rerunning
// simply because useQueries returned a new array during a parent render.
function combineCharts(results: UseQueryResult<Envelope<ChartPayload>>[]) {
  return results.map(({ data, error, isEnabled, isLoading, isError, isFetching }) => ({ data, error, isEnabled, isLoading, isError, isFetching }))
}

export function useMacroCharts(enabled = true) {
  const client = useQueryClient()
  return useQueries({
    combine: combineCharts,
    queries: MACRO_SYMBOLS.map(({ symbol }) => ({
      enabled,
      ...retainedReadOptions(client, reads.chart(symbol, '1 Day')),
    })),
  })
}
