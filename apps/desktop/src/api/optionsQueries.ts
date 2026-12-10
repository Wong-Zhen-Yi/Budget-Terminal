import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import type { Envelope, OptionsChainPayload } from '@shared/contract'
import { reads } from './reads'
import { refreshRead, useRead, useRefreshRead } from './useRead'

/**
 * The Options page's two queries.
 *
 * `refetchInterval: false` on both, and neither runs until the page asks: `init_page5`
 * fires nothing at all, and every load on the reference page comes from a button. The
 * expirations sweep is the expensive one — one chain request per listed expiry — so a
 * background refetch would spend the rate budget on a page nobody is looking at, the
 * same rule as Trading Volumes, News and Crypto.
 */

export function useOptionsChain(symbol: string, expiry: string, enabled: boolean) {
  return useRead(reads.optionsChain(symbol, expiry), { enabled: enabled && Boolean(symbol), refetchInterval: false, placeholderData: previous => previous })
}

export function useOptionsExpirations(symbol: string, enabled: boolean) {
  return useRead(reads.optionsExpirations(symbol), { enabled: enabled && Boolean(symbol), refetchInterval: false, placeholderData: previous => previous })
}

/** Load Chain: a forced refetch written straight into the cache the hook reads. */
export function useRefreshOptionsChain(): (symbol: string, expiry: string) => Promise<void> {
  const queryClient = useQueryClient()
  return useCallback(
    async (symbol: string, expiry: string) => {
      const result = await refreshRead(queryClient, reads.optionsChain(symbol, expiry))
      // The response resolves the expiry itself when the requested one is gone, so the
      // resolved key gets the same payload and the page does not fetch it twice.
      if (result.data.expiry && result.data.expiry !== expiry) {
        queryClient.setQueryData(reads.optionsChain(symbol, result.data.expiry).queryKey, result)
      }
    },
    [queryClient],
  )
}

/**
 * Write a chain payload under a second key.
 *
 * A load with no expiry asks under the empty key and Yahoo resolves the nearest one, so
 * following the response with `setExpiry` changes the query key onto an entry that does
 * not exist and fetches the very same chain a second time. Seeding the resolved key
 * first is what `useRefreshOptionsChain` already does for the forced path.
 */
export function useSeedOptionsChain(): (
  symbol: string,
  expiry: string,
  envelope: Envelope<OptionsChainPayload>,
) => void {
  const queryClient = useQueryClient()
  return useCallback(
    (symbol, expiry, envelope) => {
      queryClient.setQueryData(reads.optionsChain(symbol, expiry).queryKey, envelope)
    },
    [queryClient],
  )
}

export function useRefreshOptionsExpirations(): (symbol: string) => Promise<void> {
  const refresh = useRefreshRead()
  return useCallback(async (symbol: string) => { await refresh(reads.optionsExpirations(symbol)) }, [refresh])
}
