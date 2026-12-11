/**
 * Market data by capability. Services import quotes, charts, fundamentals and options from here,
 * never from a provider; `probe:market-data` checks that.
 *
 * The routing modules below this one (quotes.ts, charts.ts) are for code that this file itself
 * re-exports, which would otherwise import in a circle.
 */
export * from './quotes.js'
export * from './charts.js'
export * from './fundamentals.js'
export * from './options.js'
export { marketProviders } from './registry.js'

// Whole-page reads built from several capabilities.
export { getChart } from '../yahoo/chart.js'
export { getChartsCompare, getChartsHistory, getChartsRelationship } from '../yahoo/chartsPage.js'
export { emptyFundamentalsPagePayload, FUNDAMENTALS_PAGE_SOURCE, getFundamentalsPage } from '../yahoo/fundamentalsPage.js'
export { getStocks, refreshStocksQuote, STOCKS_SOURCE } from '../yahoo/stocks.js'
export { OPTIONS_PAGE_SOURCE } from '../yahoo/optionsPage.js'
