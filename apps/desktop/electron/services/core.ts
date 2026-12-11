import type { ServiceEvent, ServiceOperationName, ServiceRequest, ServiceResponse } from '../shared/contracts/index.js'
import { getSharedDispatcher } from './dispatcher.js'
import { liveQuoteFeed } from './market/index.js'
import { readPortfolios, watchPortfolios } from './portfolioStore.js'
import { publishSavedDataChanged, subscribeSavedDataChanged } from './savedDataEvents.js'
import { subscribeServiceEvents } from './serviceEvents.js'

/** What only the host knows. The desktop supplies all of these; a headless host may supply none. */
export interface ServiceCoreHost {
  /** The saved Finnhub key, read when it is needed. */
  finnhubKey?: () => Promise<string | undefined>
  /** Whether someone is using the app, so live prices keep their faster schedule. */
  isForeground?: () => boolean
  /** The portfolio file was changed by something other than this process. */
  onPortfolioFileChanged?: () => void
}

export interface ServiceCore {
  invoke<Name extends ServiceOperationName>(operation: Name, request: ServiceRequest<Name>): Promise<ServiceResponse<Name>>
  subscribe(listener: (event: ServiceEvent) => void): () => void
  stop(): void
}

/**
 * Start the services' shared behaviour: live-quote priorities, watching the portfolio file and
 * announcing changes. Call it once per process, after the data session is held.
 */
export function startServiceCore(host: ServiceCoreHost = {}): ServiceCore {
  const liveQuotes = liveQuoteFeed()
  if (host.finnhubKey) liveQuotes.setCredentialLoader(host.finnhubKey)
  liveQuotes.setPortfolioLoader(async () => (await readPortfolios()).portfolios
    .filter(portfolio => !portfolio.readOnly).flatMap(portfolio => portfolio.tickers))
  if (host.isForeground) liveQuotes.setForegroundLoader(host.isForeground)
  const stopWatching = watchPortfolios(metadataOnly => {
    publishSavedDataChanged(['portfolio', 'personalFinance'], metadataOnly)
    host.onPortfolioFileChanged?.()
  })
  const stopSavedData = subscribeSavedDataChanged(change => {
    if (change.domains.includes('portfolio') && !change.portfolioMetadataOnly) liveQuotes.portfolioChanged()
  })
  return {
    invoke: async (operation, request) => await getSharedDispatcher().invoke(operation, request) as never,
    subscribe: subscribeServiceEvents,
    stop() {
      stopWatching()
      stopSavedData()
    },
  }
}
