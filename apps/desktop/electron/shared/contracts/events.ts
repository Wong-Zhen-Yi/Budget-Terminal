import type { SavedDataChanged } from '../contract.js'

/**
 * Something a client may be showing has changed. An event carries no records: the client reads
 * them again, so a missed or repeated event never leaves it with wrong data.
 */
export const SERVICE_EVENT_TYPES = [
  'portfolio.updated',
  'watchlist.updated',
  'personalFinance.updated',
  'cards.updated',
  'articles.updated',
  'settings.updated',
] as const

export type ServiceEventType = (typeof SERVICE_EVENT_TYPES)[number]

export interface ServiceEvent {
  type: ServiceEventType
  /** Rises by one per event for the life of the host process. A gap means events were missed. */
  sequence: number
  /** Epoch milliseconds. */
  at: number
  /** Portfolio only: the change does not affect prices, such as a rename. */
  metadataOnly?: boolean
}

type StateChange = Pick<ServiceEvent, 'type' | 'metadataOnly'>

/**
 * Name the changes behind a saved-data notice. Charts watchlists are stored in the portfolio
 * document, so a notice without a known mutation (an import, or an edit to the file itself)
 * counts as both.
 */
export function serviceEventsFor(change: SavedDataChanged, mutation?: string): StateChange[] {
  return change.domains.flatMap((domain): StateChange[] => {
    if (domain !== 'portfolio') return [{ type: `${domain}.updated` }]
    const portfolio: StateChange = { type: 'portfolio.updated', ...(change.portfolioMetadataOnly ? { metadataOnly: true } : {}) }
    const watchlist: StateChange = { type: 'watchlist.updated' }
    if (mutation === undefined) return [portfolio, watchlist]
    return mutation === 'setChartsWatchlists' ? [watchlist] : [portfolio]
  })
}
