import { useEffect, useState } from 'react'
import { isMobileTerminal } from '@/mobile/client'

import { reads } from './reads'
import { useRead } from './useRead'

// Match the main-process crypto cache lifetime without forcing provider requests.
const CRYPTO_REFRESH_MS = 60_000

/** Poll while mounted; switching pages unmounts Crypto and stops its timer. */
export function useCrypto() {
  const [visible, setVisible] = useState(() => !document.hidden)
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])

  return useRead(reads.crypto(), {
    enabled: visible,
    refetchInterval: visible ? CRYPTO_REFRESH_MS : false,
    refetchIntervalInBackground: false,
    placeholderData: previous => previous,
  })
}

/** Diagnostic polling is local IPC and never sends a provider request. */
export function useCryptoProviderUsage() {
  return useRead(reads.apiUsage(), {
    staleTime: 500, enabled: !isMobileTerminal(),
    refetchInterval: 1_000, refetchIntervalInBackground: false, retry: false,
  })
}
