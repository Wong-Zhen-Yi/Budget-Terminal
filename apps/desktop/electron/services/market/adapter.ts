import type { Candle, ChartsHistoryPayload, ChartsHistoryRequest, EquityMarketUpdate, Fundamentals, OptionQuotesPayload, OptionQuotesRequest, OptionsPayload, Quote } from '../../shared/contract.js'
import type { CachedResult } from '../cache.js'
import type { getOptionsChain, getOptionsExpirations } from '../yahoo/optionsPage.js'
import type { IncrementalOptions, IncrementalSeriesResult } from '../yahoo/series.js'
import type { fetchSparkCloses } from '../yahoo/spark.js'
import type { createBulkQuoteLoader } from '../yahoo/bulkQuotes.js'
import type { ChartResultArray } from 'yahoo-finance2/modules/chart'
import type { Quote as QuoteRow } from 'yahoo-finance2/modules/quote'
import type { QuoteSummaryModules, QuoteSummaryResult } from 'yahoo-finance2/modules/quoteSummary'

/*
 * What a market-data provider can offer. Callers never see an adapter: they ask for a capability
 * through market/index.ts, and the routing in quotes.ts and charts.ts picks the source.
 *
 * Quotes and charts can come from several instruments that must never be mixed up (ADR 0003), so
 * a source also says which instrument it prices. Raw rows keep the shapes the services already
 * read; those types are imported for their shape only.
 */

export type QuoteResult = CachedResult<Quote> & { stale: boolean }
export type SeriesRequest = IncrementalOptions
export type SeriesResult = IncrementalSeriesResult
export type CompanySummary = QuoteSummaryResult
export type CompanySummaryModules = QuoteSummaryModules[]

/** A live price feed that stays connected while the app runs. */
export interface LiveFeed {
  start(): void
  close(): void
}

/** Trades from the exchange session in progress. Needs a saved key. */
export interface SessionQuotes {
  readonly basis: 'session'
  covers(symbol: string): Promise<boolean>
  resolve(symbol: string, force?: boolean): Promise<QuoteResult | null>
  /** Whether the quote belongs to the session in progress rather than repeating a prior close. */
  isCurrent(quote: Pick<Quote, 'asOf'>): boolean
  regularSession(): boolean
  /** Whether this source currently owns the symbol's live price. */
  prefers(symbol: string): boolean
  readonly feed: LiveFeed & {
    poll(): Promise<unknown>
    subscribe(listener: (quote: Quote) => void): () => void
    setCredentialLoader(loader: () => Promise<string | undefined>): void
    credentialsChanged(): void
    setPortfolioLoader(loader: () => Promise<string[]>): void
    portfolioChanged(): void
    setForegroundLoader(loader: () => boolean): void
    setVisibleSymbols(symbols: string[]): void
  }
}

/** Perpetual-contract marks for mapped stocks: a different asset from the share itself. */
export interface PerpetualQuotes {
  readonly basis: 'perpetual'
  covers(symbol: string): boolean
  resolve(symbol: string, force?: boolean): Promise<QuoteResult>
  readonly feed: LiveFeed & {
    subscribe(listener: (update: EquityMarketUpdate) => void | Promise<void>): () => void
  }
}

/** Exchange prices for any listed symbol, possibly delayed. */
export interface ExchangeQuotes {
  readonly basis: 'exchange'
  resolve(symbol: string, force?: boolean): Promise<QuoteResult>
  /** Raw rows for several symbols in one request. */
  snapshots(symbols: string[]): Promise<QuoteRow[]>
  /** A loader that answers every symbol of a fixed list from shared bulk requests. */
  catalog: typeof createBulkQuoteLoader
}

/** Coin prices. `null` means this source has no usable price and the next should be asked. */
export interface CryptoQuotes<Basis extends 'cryptoSpot' | 'cryptoPerpetual'> {
  readonly basis: Basis
  covers(symbol: string): boolean
  resolve(symbol: string): Promise<QuoteResult | null>
}

export type QuoteSource = SessionQuotes | PerpetualQuotes | ExchangeQuotes | CryptoQuotes<'cryptoSpot'> | CryptoQuotes<'cryptoPerpetual'>
export type QuoteBasis = QuoteSource['basis']

export interface PerpetualCandles {
  candles: Candle[]
  source: string
  market: string
  stale: boolean
  fromCache: boolean
  cacheAgeSeconds: number
}

export interface ExchangeCharts {
  readonly basis: 'exchange'
  series(request: SeriesRequest): Promise<SeriesResult>
  /** Daily closes for many symbols at once. */
  closes: typeof fetchSparkCloses
  /** The spelling this source expects, such as BRK-B for BRK.B. */
  symbolFor(symbol: string): string
  /** Raw daily bars for a short window, without caching. */
  recent(symbol: string, lookbackDays: number): Promise<ChartResultArray>
}

export interface PerpetualCharts {
  readonly basis: 'perpetual'
  covers(symbol: string): boolean
  candles(symbol: string, start: Date, interval: string, force?: boolean, requireCoverage?: boolean): Promise<PerpetualCandles>
  /** Keep the latest candle streaming. */
  watch(symbol: string, interval: string): void
}

export interface CryptoPerpetualCharts {
  readonly basis: 'cryptoPerpetual'
  covers(symbol: string): boolean
  history(request: ChartsHistoryRequest): Promise<{ payload: ChartsHistoryPayload; stale: boolean; fromCache: boolean; cacheAgeSeconds: number }>
}

export type ChartSource = ExchangeCharts | PerpetualCharts | CryptoPerpetualCharts
export type ChartBasis = ChartSource['basis']

export interface FundamentalsSource {
  /** Size, instrument type, target and ratios per ticker. A refused ticker still gets a row. */
  facts(tickers: string[], force?: boolean): Promise<Record<string, Fundamentals>>
  /** Raw company records for the named sections. */
  summary(symbol: string, modules: CompanySummaryModules): Promise<CompanySummary>
  /** As `summary`, but an empty answer is an error. */
  requireSummary(symbol: string, modules: CompanySummaryModules): Promise<CompanySummary>
}

export interface OptionsSource {
  /** The busiest contracts in three expiry buckets. */
  top(symbol: string, force?: boolean): Promise<OptionsPayload>
  chain: (...args: Parameters<typeof getOptionsChain>) => ReturnType<typeof getOptionsChain>
  expirations: (...args: Parameters<typeof getOptionsExpirations>) => ReturnType<typeof getOptionsExpirations>
  /** Current marks for recorded contracts. */
  marks(request: OptionQuotesRequest): Promise<OptionQuotesPayload>
}

/** One provider. The capabilities it declares are the ones it fills in. */
export interface MarketDataAdapter {
  readonly id: string
  readonly label: string
  readonly quotes?: readonly QuoteSource[]
  readonly charts?: readonly ChartSource[]
  readonly fundamentals?: FundamentalsSource
  readonly options?: OptionsSource
}

