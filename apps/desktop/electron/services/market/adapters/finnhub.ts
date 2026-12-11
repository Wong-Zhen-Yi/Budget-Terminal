import { finnhubQuotes } from '../../finnhubQuotes.js'
import type { MarketDataAdapter } from '../adapter.js'

export const finnhubAdapter: MarketDataAdapter = {
  id: 'finnhub',
  label: 'Finnhub',
  quotes: [{
    basis: 'session',
    covers: symbol => finnhubQuotes.configured(symbol),
    resolve: (symbol, force) => finnhubQuotes.resolve(symbol, force),
    isCurrent: quote => finnhubQuotes.isCurrent(quote),
    regularSession: () => finnhubQuotes.regularSession(),
    prefers: symbol => finnhubQuotes.prefers(symbol),
    feed: finnhubQuotes,
  }],
}
