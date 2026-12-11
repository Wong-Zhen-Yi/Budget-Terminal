import { getFundamentals } from '../../yahoo/fundamentals.js'
import { createBulkQuoteLoader } from '../../yahoo/bulkQuotes.js'
import { paced, periodStart, yahoo } from '../../yahoo/client.js'
import { getOptionQuotes } from '../../yahoo/optionQuotes.js'
import { getOptions } from '../../yahoo/options.js'
import { getOptionsChain, getOptionsExpirations } from '../../yahoo/optionsPage.js'
import { resolveYahooQuote } from '../../yahoo/quotes.js'
import { withYahooSummary } from '../../yahoo/requests.js'
import { getYahooSeries } from '../../yahoo/series.js'
import { fetchSparkCloses, yahooSymbol } from '../../yahoo/spark.js'
import type { FundamentalsSource, MarketDataAdapter } from '../adapter.js'

// Every request stays inside paced(), the shared Yahoo rate gate.
const summary: FundamentalsSource['summary'] = (symbol, modules) => paced(() => yahoo.quoteSummary(symbol, { modules }))

export const yahooAdapter: MarketDataAdapter = {
  id: 'yahoo',
  label: 'Yahoo Finance',
  quotes: [{
    basis: 'exchange',
    resolve: (symbol, force) => resolveYahooQuote(symbol, force),
    snapshots: symbols => paced(() => yahoo.quote(symbols)),
    catalog: createBulkQuoteLoader,
  }],
  charts: [{
    basis: 'exchange',
    series: request => getYahooSeries(request),
    closes: fetchSparkCloses,
    symbolFor: yahooSymbol,
    recent: (symbol, lookbackDays) => paced(() => yahoo.chart(symbol, { period1: periodStart(lookbackDays), interval: '1d' })),
  }],
  fundamentals: {
    facts: getFundamentals,
    summary,
    requireSummary: (symbol, modules) => withYahooSummary(symbol, () => summary(symbol, modules)),
  },
  options: { top: getOptions, chain: getOptionsChain, expirations: getOptionsExpirations, marks: getOptionQuotes },
}
