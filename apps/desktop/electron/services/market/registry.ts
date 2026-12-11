import { MARKET_CAPABILITIES, type MarketCapability, type MarketProvider } from '../../shared/contracts/marketData.js'
import type { ChartBasis, ChartSource, FundamentalsSource, MarketDataAdapter, OptionsSource, QuoteBasis, QuoteSource } from './adapter.js'
import { coinGeckoAdapter } from './adapters/coingecko.js'
import { finnhubAdapter } from './adapters/finnhub.js'
import { hyperliquidAdapter } from './adapters/hyperliquid.js'
import { yahooAdapter } from './adapters/yahoo.js'

/** Every market-data provider. Adding one means adding its adapter here. */
export const marketAdapters: readonly MarketDataAdapter[] = [yahooAdapter, finnhubAdapter, hyperliquidAdapter, coinGeckoAdapter]

/** Who supplies what, for a client that wants to show or check it. */
export function marketProviders(): MarketProvider[] {
  return marketAdapters.map(adapter => ({
    id: adapter.id, label: adapter.label, capabilities: MARKET_CAPABILITIES.filter(capability => adapter[capability]),
  }))
}

function missing(capability: MarketCapability, basis = ''): never {
  throw new Error(`No market data provider offers ${[basis, capability].filter(Boolean).join(' ')}.`)
}

export function quoteSource<Basis extends QuoteBasis>(basis: Basis): Extract<QuoteSource, { basis: Basis }> {
  for (const adapter of marketAdapters) for (const source of adapter.quotes ?? []) {
    if (source.basis === basis) return source as Extract<QuoteSource, { basis: Basis }>
  }
  return missing('quotes', basis)
}

export function chartSource<Basis extends ChartBasis>(basis: Basis): Extract<ChartSource, { basis: Basis }> {
  for (const adapter of marketAdapters) for (const source of adapter.charts ?? []) {
    if (source.basis === basis) return source as Extract<ChartSource, { basis: Basis }>
  }
  return missing('charts', basis)
}

export function fundamentalsSource(): FundamentalsSource {
  return marketAdapters.find(adapter => adapter.fundamentals)?.fundamentals ?? missing('fundamentals')
}

export function optionsSource(): OptionsSource {
  return marketAdapters.find(adapter => adapter.options)?.options ?? missing('options')
}
