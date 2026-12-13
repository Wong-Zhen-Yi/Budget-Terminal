import type { SignalCandidate } from './contract.js'

export interface SignalBar {
  timestamp: number
  open: number | null
  high: number | null
  low: number | null
  close: number
  volume: number | null
}

export const SIGNAL_EXCHANGES = ['NYQ', 'NMS', 'NGM', 'NCM', 'ASE'] as const

/** The screener is paged rather than taken as one top-100 slice. */
export const SIGNAL_SCREEN_PAGE_SIZE = 250
export const SIGNAL_SCREEN_OFFSETS = [0, 250] as const
export const SIGNAL_SCREEN_TARGET = 400
export const SIGNAL_MINIMUM_DOLLAR_VOLUME = 20e6

function finite(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

function firstPositive(...values: unknown[]): number | null {
  for (const value of values) {
    const numeric = finite(value)
    if (numeric !== null && numeric > 0) return numeric
  }
  return null
}

function exchangeLabel(code: string): string {
  return code === 'NYQ'
    ? 'NYSE'
    : ['NMS', 'NGM', 'NCM'].includes(code)
      ? 'Nasdaq'
      : code === 'ASE'
        ? 'NYSE American'
        : code
}

function isoDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10)
}

export interface SignalQuoteLike {
  symbol?: unknown
  quoteType?: unknown
  exchange?: unknown
  longName?: unknown
  shortName?: unknown
  regularMarketPrice?: unknown
  intradayprice?: unknown
  marketCap?: unknown
  intradaymarketcap?: unknown
  averageDailyVolume3Month?: unknown
  averageDailyVolume10Day?: unknown
  regularMarketVolume?: unknown
}

export type SignalQuoteCandidate = Pick<
  SignalCandidate,
  'ticker' | 'name' | 'exchange' | 'price' | 'marketCap' | 'estimatedDollarVolume'
>

/** Quote-level universe prefilter using fields already present on the screener row. */
export function signalCandidateFromQuote(quote: SignalQuoteLike): SignalQuoteCandidate | null {
  if (String(quote.quoteType ?? '').trim().toUpperCase() !== 'EQUITY') return null
  const exchange = String(quote.exchange ?? '').trim().toUpperCase()
  if (!(SIGNAL_EXCHANGES as readonly string[]).includes(exchange)) return null
  const ticker = String(quote.symbol ?? '').trim().toUpperCase()
  const price = firstPositive(quote.regularMarketPrice, quote.intradayprice)
  const marketCap = firstPositive(quote.marketCap, quote.intradaymarketcap)
  if (!ticker || price === null || marketCap === null || price < 5 || marketCap < 2e9) return null
  const averageVolume = firstPositive(
    quote.averageDailyVolume3Month,
    quote.averageDailyVolume10Day,
    quote.regularMarketVolume,
  )
  return {
    ticker,
    name: String(quote.longName ?? quote.shortName ?? ticker).trim() || ticker,
    exchange: exchangeLabel(exchange),
    price,
    marketCap,
    estimatedDollarVolume: averageVolume === null ? 0 : price * averageVolume,
  }
}

/** Median dollar volume of the last 20 fully completed sessions. */
export function completedMedianDollarVolume(
  bars: SignalBar[],
  sessionDate: string,
  lookback = 20,
): number | null {
  const values = bars
    .filter((bar) => isoDay(bar.timestamp) < sessionDate)
    .flatMap((bar) => {
      const volume = finite(bar.volume)
      return volume !== null && volume > 0 && bar.close > 0 ? [bar.close * volume] : []
    })
    .slice(-lookback)
    .sort((left, right) => left - right)
  if (values.length < lookback) return null
  const middle = Math.floor(values.length / 2)
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
}
