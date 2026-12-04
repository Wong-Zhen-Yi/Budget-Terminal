import type { EquityMarketUpdate, Quote } from '../shared/contract.js'
import { equityMarket } from '../shared/equityMarkets.js'
import { finnhubQuotes } from './finnhubQuotes.js'
import { hyperliquidEquities } from './hyperliquidEquities.js'

/**
 * Stock quote routing beyond Yahoo (ADR 0003). A symbol has a live route when it maps to a
 * Hyperliquid equity perp or Finnhub can quote it with a saved key. Services use this to
 * decide whether a current quote should overlay prices from their own feed.
 */
export async function hasLiveQuoteRoute(symbol: string): Promise<boolean> {
  return Boolean(equityMarket(symbol)) || await finnhubQuotes.configured(symbol)
}

/** The parts of the Finnhub client the live stream needs, injectable for offline probes. */
export interface LiveFinnhubSource {
  start(): void
  close(): void
  poll(): Promise<unknown>
  configured(symbol: string): Promise<boolean>
  prefers(symbol: string): boolean
  isCurrent(quote: Pick<Quote, 'asOf'>): boolean
  subscribe(listener: (quote: Quote) => void): () => void
}

/** The parts of the Hyperliquid equity client the live stream needs. */
export interface LiveEquitySource {
  start(): void
  close(): void
  subscribe(listener: (update: EquityMarketUpdate) => void | Promise<void>): () => void
}

export interface LiveQuoteStreamOptions {
  finnhub?: LiveFinnhubSource
  hyperliquid?: LiveEquitySource
  pollMs?: number
}

/**
 * Start both live quote feeds and publish one merged `EquityMarketUpdate` stream.
 * Finnhub ticks publish only while they belong to the session in progress, so a repeated
 * prior close never overwrites a perp or Yahoo price. Perp quotes are withheld for symbols
 * Finnhub currently owns. Candles and venue data always pass through. Returns a stop function
 * that unsubscribes, stops polling and closes both feeds.
 */
export function startLiveQuoteStream(publish: (update: EquityMarketUpdate) => void, options: LiveQuoteStreamOptions = {}): () => void {
  const finnhub = options.finnhub ?? finnhubQuotes
  const hyperliquid = options.hyperliquid ?? hyperliquidEquities
  finnhub.start()
  const stopFinnhub = finnhub.subscribe(quote => {
    if (finnhub.isCurrent(quote)) publish({ quotes: [quote], candles: [] })
  })
  const poll = setInterval(() => { void finnhub.poll() }, options.pollMs ?? 1_200)
  poll.unref?.()
  const stopEquities = hyperliquid.subscribe(async update => {
    // Loads the saved key so `prefers` knows whether Finnhub is enabled.
    await finnhub.configured('AAPL')
    publish({ ...update, quotes: update.quotes.filter(quote => !finnhub.prefers(quote.symbol)) })
  })
  hyperliquid.start()
  return () => {
    stopEquities()
    stopFinnhub()
    clearInterval(poll)
    finnhub.close()
    hyperliquid.close()
  }
}
