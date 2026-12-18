import { probePoliticsLive } from './politics-live.js'

import {
  buildPoliticsThemeFlow,
  filterPoliticsTrades,
  formatPoliticsAmount,
  formatPoliticsFlow,
  inferPoliticsTheme,
  normalizePoliticsTradeType,
  parsePoliticsAmount,
  parsePoliticsHtml,
  parsePoliticsParty,
  politicsClipboard,
  politicsFlowSlices,
  politicsTopCounts,
} from '../electron/shared/politics.js'

function equal(actual: unknown, expected: unknown, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`)
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const rawRows = [
  {
    _txId: 'one',
    politician: { firstName: 'Jane', lastName: 'Doe', party: 'Democrat' },
    issuer: { issuerTicker: 'AAPL:US', issuerName: 'Apple Inc' },
    chamber: 'house',
    txType: 'Purchase',
    value: 1_500_000,
    txDate: '2026-08-28T00:00:00Z',
    pubDate: '2026-08-29T00:00:00Z',
  },
  {
    _txId: 'two',
    politician: { firstName: 'John', lastName: 'Smith', party: 'R' },
    issuer: { issuerTicker: 'XOM', issuerName: 'Exxon Mobil Corp' },
    chamber: 'senate',
    txType: 'Partial Sale',
    value: '$250K',
    txDate: '2026-08-27',
    pubDate: '2026-08-30',
  },
  {
    _txId: 'three',
    politician: { firstName: 'Jane', lastName: 'Doe', party: 'D' },
    issuer: { issuerTicker: 'PRIVATE:', issuerName: 'Private Cyber Software Holdings' },
    chamber: 'house',
    txType: 'Exchange',
    value: 20_000,
    txDate: '2026-08-26',
    pubDate: '2026-08-28',
  },
  {
    // Roughly a third of a live page: a disclosed holding the source has no ticker for.
    _txId: 'four',
    politician: { firstName: 'John', lastName: 'Smith', party: 'republican' },
    issuer: { issuerTicker: null, issuerName: 'US TREASURY BILLS' },
    chamber: 'senate',
    txType: 'buy',
    value: 100_000,
    txDate: '2026-08-25',
    pubDate: '2026-08-29',
  },
]

const payload =
  `0:{"data":${JSON.stringify(rawRows)},"more":true}` +
  ',{"className":"mt-6","searchParams":{},"totalCount":37062,"totalPages":371}'
const fixture = `<html><script>self.__next_f.push(${JSON.stringify([1, payload])})</script></html>`

function checkParsing(): void {
  const parsed = parsePoliticsHtml(fixture)
  equal(parsed.rawCount, 4, 'raw count includes every Capitol Trades record')
  equal(parsed.trades.length, 4, 'every record survives, ticker or not')
  equal(parsed.totalCount, 37_062, 'the paginator total is read')
  equal(parsed.totalPages, 371, 'the paginator page count is read')
  equal(parsed.trades[0].ticker, 'AAPL', 'the market suffix is removed from a ticker')
  equal(parsed.trades[0].party, 'Democrat', 'party names normalize')
  equal(parsed.trades[0].theme, 'Technology', 'known tickers use the sector catalog')
  equal(parsed.trades[1].tradeType, 'Sale (Partial)', 'partial sales normalize before full sales')
  equal(parsed.trades[1].amountValue, 250_000, 'compact dollar values parse')
  equal(parsed.trades[2].theme, 'Technology', 'asset-description keywords infer a theme')
  const tickerless = parsed.trades.find((trade) => trade.assetDescription === 'US TREASURY BILLS')
  assert(tickerless, 'a holding without a ticker is kept')
  equal(tickerless.ticker, '', 'a tickerless holding carries an empty ticker')
  equal(tickerless.amountValue, 100_000, 'a tickerless holding keeps its value')
  equal(parsePoliticsHtml('<html>no RSC payload</html>').rawCount, 0, 'missing data parses empty')

  const current = '1c:{"data":"$1d","meta":"$42"}\n'
    + '1e:{"_txId":1,"issuer":"$1f","politician":"$20"}\n'
    + `0:{"initial":{"trades":{"data":${JSON.stringify(rawRows)},"meta":{"paging":{"page":2,"size":12,"totalPages":5,"totalItems":58}}}}}`
  const cut = current.indexOf('issuerTicker') + 5
  const streamed = [current.slice(0, cut), current.slice(cut)]
    .map(chunk => `<script>self.__next_f.push(${JSON.stringify([1, chunk])})</script>`).join('')
  const latest = parsePoliticsHtml(streamed)
  equal(latest.hasTradePayload, true, 'split Flight scripts must contain the inline trades')
  equal(latest.page, 2, 'the actual source page is reported')
  equal(latest.totalCount, 58, 'nested paging metadata supplies the total')
  equal(latest.totalPages, 5, 'nested paging metadata supplies the last page')
  equal(latest.trades[0].ticker, 'AAPL', 'reference rows do not shadow the inline table')
  equal(parsePoliticsHtml('<html>"data":[]</html>').hasTradePayload, undefined, 'an unrelated empty array is not a valid trade page')
}

function checkNormalization(): void {
  equal(parsePoliticsParty('I'), 'Independent', 'independent party')
  equal(parsePoliticsParty(''), 'Unknown', 'missing party')
  equal(normalizePoliticsTradeType('sell'), 'Sale (Full)', 'sell trade')
  equal(normalizePoliticsTradeType('buy'), 'Purchase', 'buy trade')
  equal(parsePoliticsAmount('$1.2B'), 1_200_000_000, 'billion amount')
  equal(parsePoliticsAmount('not known'), null, 'unknown amount')
  equal(formatPoliticsAmount(1_500_000), '$1.5M', 'million display')
  equal(formatPoliticsFlow(-250_000, true), '-$250K', 'signed flow display')
  equal(inferPoliticsTheme('ZZZ', 'Regional bank and mortgage lender'), 'Financials', 'keyword theme')
}

function checkPageMath(): void {
  const trades = parsePoliticsHtml(fixture).trades
  const jane = filterPoliticsTrades(trades, {
    politician: 'Jane Doe',
    ticker: '',
    chamber: 'All',
    party: 'All',
    tradeType: 'All',
    theme: 'All',
  })
  equal(jane.length, 2, 'politician filter is exact')
  equal(politicsTopCounts(trades, 'politician')[0][0], 'Jane Doe', 'top politician')
  equal(politicsTopCounts(trades, 'politician')[0][1], 2, 'top politician count')
  const flow = buildPoliticsThemeFlow(trades)
  equal(flow[0].theme, 'Technology', 'theme flow ranks by gross value')
  equal(flow[0].buy, 1_500_000, 'purchases add to buy flow')
  equal(flow[0].sell, 0, 'exchanges do not count as a sale')
  equal(flow.find((row) => row.theme === 'Energy')?.sell, 250_000, 'sales add to sell flow')
  equal(politicsFlowSlices(flow).length, 3, 'positive gross themes become donut slices')
  assert(
    !politicsTopCounts(trades, 'ticker').some(([ticker]) => !ticker),
    'the ticker leaderboard skips tickerless holdings',
  )
  assert(politicsClipboard(trades).includes('Jane Doe | House | Democrat | AAPL'), 'export columns')
}

function runOffline(): void {
  checkParsing()
  checkNormalization()
  checkPageMath()
  console.log('offline checks passed: RSC parser, normalization, filters, summaries, theme flow, export')
}

runOffline()
if (!process.argv.includes('--offline')) await probePoliticsLive()
