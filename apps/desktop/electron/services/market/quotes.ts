import type { EquityMarketUpdate, Quote } from '../../shared/contract.js'
import { captureSources, observeSource } from '../sourceHealth.js'
import type { ExchangeQuotes, PerpetualQuotes, QuoteResult, SessionQuotes } from './adapter.js'
import { quoteSource } from './registry.js'

/**
 * Stock quote routing (ADR 0003). A symbol has a live route when a perpetual is mapped to it or
 * the session source can quote it with a saved key. Services use this to decide whether a
 * current quote should overlay prices from their own feed.
 */
export async function hasLiveQuoteRoute(symbol: string): Promise<boolean> {
  return quoteSource('perpetual').covers(symbol) || await quoteSource('session').covers(symbol)
}

/** The parts of the session source the live stream needs, injectable for offline probes. */
export interface LiveSessionSource extends Pick<SessionQuotes, 'covers' | 'prefers' | 'isCurrent'> {
  feed: Pick<SessionQuotes['feed'], 'start' | 'close' | 'poll' | 'subscribe'>
}

export interface LiveQuoteStreamOptions {
  session?: LiveSessionSource
  perpetual?: Pick<PerpetualQuotes, 'feed'>
  pollMs?: number
}

/**
 * Start both live quote feeds and publish one merged `EquityMarketUpdate` stream.
 * Session ticks publish only while they belong to the session in progress, so a repeated
 * prior close never overwrites a perp or Yahoo price. Perp quotes are withheld for symbols
 * the session source currently owns. Candles and venue data always pass through. Returns a stop function
 * that unsubscribes, stops polling and closes both feeds.
 */
export function startLiveQuoteStream(publish: (update: EquityMarketUpdate) => void, options: LiveQuoteStreamOptions = {}): () => void {
  const session = options.session ?? quoteSource('session')
  const perpetual = options.perpetual ?? quoteSource('perpetual')
  session.feed.start()
  const stopSession = session.feed.subscribe(quote => {
    if (session.isCurrent(quote)) publish({ quotes: [quote], candles: [] })
  })
  const poll = setInterval(() => { void session.feed.poll() }, options.pollMs ?? 1_200)
  poll.unref?.()
  const stopPerpetual = perpetual.feed.subscribe(async update => {
    // Loads the saved key so `prefers` knows whether the session source is enabled.
    await session.covers('AAPL')
    publish({ ...update, quotes: update.quotes.filter(quote => !session.prefers(quote.symbol)) })
  })
  perpetual.feed.start()
  return () => {
    stopPerpetual()
    stopSession()
    clearInterval(poll)
    session.feed.close()
    perpetual.feed.close()
  }
}

/** Controls for the live session feed: its key, the symbols it favours and when it may slow down. */
export function liveQuoteFeed(): SessionQuotes['feed'] {
  return quoteSource('session').feed
}

/** The exchange price only, for callers that must not mix in a live source. */
export function getExchangeQuote(symbol: string, force = false): Promise<QuoteResult> {
  return quoteSource('exchange').resolve(symbol, force)
}

/** The perpetual mark only. Throws when the symbol has no mapped perpetual. */
export async function getPerpetualQuote(symbol: string, force = false): Promise<Quote> {
  return (await quoteSource('perpetual').resolve(symbol, force)).value
}

export const getQuoteSnapshots: ExchangeQuotes['snapshots'] = symbols => quoteSource('exchange').snapshots(symbols)
export const createQuoteCatalog: ExchangeQuotes['catalog'] = (symbols, options) => quoteSource('exchange').catalog(symbols, options)

/** One quote, session-aware caching and coalescing across concurrent callers. */
export async function getQuote(symbol: string, force = false): Promise<Quote> {
  return (await resolveQuote(symbol, force)).value
}

/** Upgrade a usable stock quote without inheriting failures from an unused overlay. */
export async function getPreferredQuoteOverlay(symbol: string, force = false): Promise<Quote | undefined> {
  symbol = symbol.trim().toUpperCase()
  const result = await captureSources(async () => {
    const session = quoteSource('session')
    if (await session.covers(symbol)) {
      const quote = await session.resolve(symbol, force)
      // Outside the session, mapped stocks use their perp mark.
      if (quote && session.isCurrent(quote.value)) return quote.stale ? undefined : quote.value
    }
    if (quoteSource('perpetual').covers(symbol)) return getPerpetualQuote(symbol, force)
  }).catch(() => undefined)
  if (!result?.value || result.snapshot?.stale || result.value.fallbackReason) return undefined
  if (result.snapshot) observeSource(result.snapshot)
  return result.value
}

async function resolveQuote(symbol: string, force = false): Promise<QuoteResult> {
  symbol = symbol.trim().toUpperCase()
  // Coins bypass stock credentials and every stock quote source.
  if (quoteSource('cryptoSpot').covers(symbol)) {
    const coin = await quoteSource('cryptoSpot').resolve(symbol) ?? await quoteSource('cryptoPerpetual').resolve(symbol)
    if (!coin) throw new Error(`${symbol}: crypto quote unavailable.`)
    return coin
  }
  const session = quoteSource('session')
  let sessionFailure: string | undefined
  let traded: QuoteResult | null = null
  try { traded = await session.resolve(symbol, force) }
  catch (error) { sessionFailure = error instanceof Error ? error.message : 'Finnhub quote unavailable.' }
  if (traded) {
    if (session.isCurrent(traded.value)) return traded
    // Before the open, after the close and overnight the session source repeats the last
    // close until it streams a trade. Use the sources that apply without it; this is
    // expected routing, not a failure, so it adds no diagnostic.
    try { return await resolveExistingQuote(symbol, force) } catch { return traded }
  }
  // During regular hours a failed session refresh keeps a stock quote rather than a perp mark.
  const result = await resolveExistingQuote(symbol, force,
    await session.covers(symbol) && session.regularSession())
  if (!sessionFailure) return result
  const reason = `${sessionFailure} Using ${result.value.source ?? 'existing market data provider'}.`
  observeSource({ fetchedAt: Date.now(), stale: result.stale, fromCache: result.fromCache, failures: [reason] })
  return { ...result, value: { ...result.value, fallbackReason: [reason, result.value.fallbackReason].filter(Boolean).join(' ') } }
}

async function resolveExistingQuote(symbol: string, force: boolean, stockOnly = false): Promise<QuoteResult> {
  const exchange = quoteSource('exchange')
  if (stockOnly) return exchange.resolve(symbol, force)
  const perpetual = quoteSource('perpetual')
  if (perpetual.covers(symbol)) {
    try {
      return await perpetual.resolve(symbol, force)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      const fallback = await exchange.resolve(symbol, force)
      observeSource({ fetchedAt: Date.now(), stale: false, fromCache: fallback.fromCache,
        failures: [`${symbol}: Hyperliquid unavailable; using Yahoo stock quote. ${reason}`], sources: ['Yahoo stock quote fallback'] })
      return { ...fallback, value: { ...fallback.value, source: 'Yahoo Finance (Hyperliquid fallback)', fallbackReason: reason } }
    }
  }
  return exchange.resolve(symbol, force)
}

export interface QuoteBatch {
  quotes: Record<string, Quote>
  missing: string[]
  errors: Array<{ symbol: string; reason: string }>
  fromCacheCount: number
  staleCount: number
  cacheAgeSeconds: number
}

/** Fetch many symbols concurrently; the rate gate decides how many actually run at once. */
export async function getQuotes(symbols: string[], force = false, onProgress?: (quotes: Record<string, Quote>) => void): Promise<QuoteBatch> {
  const unique = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))]
  const preview: Record<string, Quote> = {}
  const settled = await Promise.allSettled(unique.map(async symbol => {
    const result = await resolveQuote(symbol, force)
    preview[symbol] = result.value
    onProgress?.({ ...preview })
    return result
  }))

  const quotes: Record<string, Quote> = {}
  const missing: string[] = []
  const errors: Array<{ symbol: string; reason: string }> = []
  let fromCacheCount = 0
  let staleCount = 0
  let cacheAgeSeconds = 0
  settled.forEach((outcome, index) => {
    const symbol = unique[index]
    if (outcome.status === 'fulfilled') {
      quotes[symbol] = outcome.value.value
      if (outcome.value.value.fallbackReason) errors.push({ symbol,
        reason: outcome.value.value.fallbackReason })
      if (outcome.value.fromCache) fromCacheCount += 1
      if (outcome.value.stale) staleCount += 1
      cacheAgeSeconds = Math.max(cacheAgeSeconds, outcome.value.ageSeconds)
    } else {
      missing.push(symbol)
      errors.push({
        symbol,
        reason: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
      })
    }
  })
  return { quotes, missing, errors, fromCacheCount, staleCount, cacheAgeSeconds }
}
