import { captureSources, observeSource } from '../sourceHealth.js'
import type { CryptoPerpetualCharts, ExchangeCharts, PerpetualCharts, SeriesRequest, SeriesResult } from './adapter.js'
import { chartSource } from './registry.js'

/** Only chart consumers opt in. Adjusted returns, backtests and financial history
 * retain the stock's corporate-action-adjusted series. Never stitch the two assets.
 */
export async function getMarketSeries(options: SeriesRequest & { sourceMarket?: string; stockOnly?: boolean; allowPartialHistory?: boolean }): Promise<SeriesResult> {
  const exchange = chartSource('exchange')
  const perpetual = chartSource('perpetual')
  if (!options.stockOnly && perpetual.covers(options.symbol) && !options.adjusted && options.variant !== 'adjusted') {
    try {
      const captured = await captureSources(() => perpetual.candles(options.symbol, options.start, options.interval, Boolean(options.force || options.refresh), !options.allowPartialHistory))
      const result = captured.value
      if (captured.snapshot) observeSource(captured.snapshot)
      if (options.sourceMarket && result.market !== options.sourceMarket) throw new Error('Indicator market differs from chart market.')
      return {
        rows: result.candles.map(row => ({ ...row, adjclose: row.close })),
        currency: 'USD', longName: `${options.symbol} equity perpetual`, stale: result.stale,
        fromCache: result.fromCache, cacheAgeSeconds: result.cacheAgeSeconds,
        meta: { instrumentType: 'EQUITY_PERP', source: result.source, market: result.market },
      }
    } catch (error) {
      // A perpetual indicator cannot fall back to stock history on a perp chart.
      if (options.sourceMarket) throw error
      const result = await exchange.series(options)
      const reason = error instanceof Error ? error.message : String(error)
      const source = `Yahoo stock history (${reason})`
      observeSource({ fetchedAt: Date.now(), stale: result.stale, fromCache: result.fromCache,
        failures: [], sources: [source] })
      return { ...result, meta: { ...(result.meta as object ?? {}), source, market: undefined } }
    }
  }
  return exchange.series(options)
}

/** Exchange history only, for returns and analysis that must not use a perpetual. */
export const getStockSeries: ExchangeCharts['series'] = request => chartSource('exchange').series(request)
export const getBulkCloses: ExchangeCharts['closes'] = (...request) => chartSource('exchange').closes(...request)
export const getRecentBars: ExchangeCharts['recent'] = (symbol, lookbackDays) => chartSource('exchange').recent(symbol, lookbackDays)
export const exchangeSymbol: ExchangeCharts['symbolFor'] = symbol => chartSource('exchange').symbolFor(symbol)

export const hasPerpetualCandles: PerpetualCharts['covers'] = symbol => chartSource('perpetual').covers(symbol)
export const getPerpetualCandles: PerpetualCharts['candles'] = (...request) => chartSource('perpetual').candles(...request)
export const watchPerpetualCandles: PerpetualCharts['watch'] = (symbol, interval) => chartSource('perpetual').watch(symbol, interval)

/** Explicit coin perpetuals (`-PERP`) have their own history and never fall back to a stock. */
export const isCryptoPerpetual: CryptoPerpetualCharts['covers'] = symbol => chartSource('cryptoPerpetual').covers(symbol)
export const getCryptoPerpetualHistory: CryptoPerpetualCharts['history'] = request => chartSource('cryptoPerpetual').history(request)
