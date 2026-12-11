import { equityMarket } from '../../../shared/equityMarkets.js'
import { cryptoPerpSymbol } from '../../../shared/cryptoWorkspace.js'
import { cryptoCharts } from '../../cryptoCharts.js'
import { isCryptoQuoteSymbol, resolveCryptoPerpetualQuote } from '../../cryptoQuotes.js'
import { hyperliquidEquities } from '../../hyperliquidEquities.js'
import type { MarketDataAdapter } from '../adapter.js'

const covers = (symbol: string) => Boolean(equityMarket(symbol))

export const hyperliquidAdapter: MarketDataAdapter = {
  id: 'hyperliquid',
  label: 'Hyperliquid',
  quotes: [{
    basis: 'perpetual',
    covers,
    async resolve(symbol, force) {
      const quote = await hyperliquidEquities.getQuote(symbol, force)
      return { value: quote, fromCache: false, stale: false, ageSeconds: Math.max(0, (Date.now() - quote.asOf!) / 1000) }
    },
    feed: hyperliquidEquities,
  }, {
    basis: 'cryptoPerpetual',
    covers: isCryptoQuoteSymbol,
    resolve: resolveCryptoPerpetualQuote,
  }],
  charts: [{
    basis: 'perpetual',
    covers,
    candles: (...request) => hyperliquidEquities.getCandles(...request),
    watch: (symbol, interval) => hyperliquidEquities.watchCandles(symbol, interval),
  }, {
    basis: 'cryptoPerpetual',
    covers: symbol => Boolean(cryptoPerpSymbol(symbol)),
    history: request => cryptoCharts.getHistory(request),
  }],
}
