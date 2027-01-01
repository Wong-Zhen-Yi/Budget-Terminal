import type { QueryKey } from '@tanstack/react-query'

import type {
  BackgroundRequest,
  BacktestRequest,
  CalendarMonthRequest,
  CardsPerformanceRequest,
  ChartsCompareRequest,
  ChartsHistoryRequest,
  ChartsInterval,
  ChartsRelationshipRequest,
  EarningsCalendarRequest,
  Envelope,
  HeatmapEtfKey,
  HeatmapInterval,
  MarketCapTier,
  MetricsLookback,
  NewsArticle,
  OptionQuotesRequest,
  PositionInput,
  PriceScreenRequest,
  ReturnTimeframe,
  TimeframeLabel,
  UpDownRequest,
  YouTubeVideo,
} from '@shared/contract'
import { TERMINAL_TTL, type DefeatBetaTerminalRequest } from '@shared/defeatbetaTerminal'
import type { ForexPair, ForexRange } from '@shared/forex'
import { marketCapInTier } from '@shared/marketCap'
import { POLYMARKET_TTL, type PolymarketRequest } from '@shared/polymarket'
import type { Sp500Part } from '@shared/sp500'
import { api, queryKeys } from './client'
import { idleQueryKey } from './idleMode'
import { queryFreshness } from './queryPersistence'
import { loadUpDownTargets, upDownTargetsKey } from './upDownTargets'

/** How a read is being asked for: a page reload forces it, startup runs it in the background lane. */
export interface ReadMode extends BackgroundRequest {
  force?: boolean
}

/**
 * One piece of page data: its cache key, how long it stays fresh and how to load it.
 *
 * Every page read is defined once, here. A page observes it with `useRead` (useRead.ts) and
 * startup prepares it with a `warm` task (prefetch.ts), so the two cannot ask for different
 * keys or different data. `probe:reads` fails if either goes around this catalogue.
 */
export interface Read<T> {
  readonly queryKey: QueryKey
  readonly staleTime: number
  readonly load: (mode?: ReadMode) => Promise<T>
}

function read<T>(queryKey: QueryKey, load: (mode: ReadMode) => Promise<T>, staleTime = queryFreshness(queryKey)): Read<T> {
  return { queryKey, staleTime, load: (mode = {}) => load(mode) }
}

/** Saved records and app state: no provider behind them, so a mode changes nothing. */
function local<T>(queryKey: QueryKey, load: () => Promise<T>): Read<T> {
  return read(queryKey, load, Infinity)
}

/** A failed envelope must not replace a usable snapshot or count as loaded. */
function usable<T>(result: Envelope<T>, fallback: string): Envelope<T> {
  if (result.meta.freshness === 'failed') throw new Error(result.meta.failureReason || fallback)
  return result
}

const listKey = (values: string[]) => [...values].sort().join(',')
const ETF_UNAVAILABLE = 'ETF data is unavailable. Try again later.'

/** A stable key for a set of positions, so a re-render does not refetch. */
function positionsSignature(positions: PositionInput[], cashAmount: number): string {
  return `${positions.map((position) => `${position.ticker}:${position.shares}`).sort().join('|')}#${cashAmount}`
}

function cardsSignature(request: CardsPerformanceRequest): string {
  return JSON.stringify({
    interval: request.interval,
    cards: request.cards.map((card) => ({
      ...card,
      symbols: [...card.symbols].sort(),
      weights: Object.entries(card.weights).sort(([left], [right]) => left.localeCompare(right)),
      shares: Object.entries(card.shares).sort(([left], [right]) => left.localeCompare(right)),
    })),
  })
}

export const reads = {
  // App state and saved records
  cloudSyncStatus: () => local(['cloudSyncStatus'], () => api.cloudSyncStatus()),
  marketApiKeys: () => local(['marketApiKeys'], () => api.marketApiKeys()),
  cacheStatus: () => local(['cacheStatus'], () => api.cacheStatus()),
  appMetrics: () => local(['appMetrics'], () => api.appMetrics()),
  apiUsage: () => local(['apiUsage'], () => api.apiUsage()),
  mcpStatus: () => local(['mcpStatus'], () => api.mcpStatus()),
  launchOnStartup: () => local(['launchOnStartup'], () => api.launchOnStartupStatus()),
  localAgent: () => local(['localAgentSetup'], () => api.localAgentStatus()),
  idleMode: () => local(idleQueryKey, () => api.idleModeStatus()),
  settings: () => local(queryKeys.settings, () => api.settings()),
  articles: () => local(queryKeys.articles, () => api.articles()),
  cards: () => local(queryKeys.cards, () => api.cards()),
  personalFinance: () => local(queryKeys.personalFinance, () => api.personalFinance()),

  // Quotes, charts and options
  quotes: (holdings: string[]) =>
    read(queryKeys.quotes(holdings), mode => api.quotes({ holdings, ...mode })),
  // Keep Backtest isolated from periodic quote fetches and streamed portfolio marks.
  backtestQuotes: (holdings: string[]) =>
    read(['backtestQuotes', listKey(holdings)], mode => api.quotes({ holdings, ...mode })),
  chart: (symbol: string, timeframe: TimeframeLabel) =>
    read(queryKeys.chart(symbol, timeframe), mode => api.chart({ symbol, timeframe, ...mode })),
  chartsHistory: ({ symbol, interval, range }: Pick<ChartsHistoryRequest, 'symbol' | 'interval' | 'range'>) =>
    read(queryKeys.chartsHistory(symbol, interval, range), mode => api.chartsHistory({ symbol, interval, range, ...mode })),
  chartsCompare: (request: ChartsCompareRequest) =>
    read(queryKeys.chartsCompare(request.symbols, request.interval, request.range), mode => api.chartsCompare({ ...request, ...mode })),
  chartsRelationship: (request: ChartsRelationshipRequest) =>
    read(queryKeys.chartsRelationship(request.symbols, request.range, request.rollingWindow), mode => api.chartsRelationship({ ...request, ...mode })),
  options: (symbol: string) => read(queryKeys.options(symbol), mode => api.options({ symbol, ...mode })),
  optionsChain: (symbol: string, expiry: string) =>
    read(queryKeys.optionsChain(symbol, expiry), mode => api.optionsChain({ symbol, expiry, ...mode })),
  optionsExpirations: (symbol: string) =>
    read(queryKeys.optionsExpirations(symbol), mode => api.optionsExpirations({ symbol, ...mode })),
  projections: (symbol: string, timeframe: ChartsInterval) =>
    read(queryKeys.projections(symbol, timeframe), mode => api.projections({ symbol, timeframe, ...mode })),

  // Portfolio, Cards and Personal Finance
  returns: (tickers: string[], window: ReturnTimeframe | HeatmapInterval) =>
    read(queryKeys.returns(tickers, window), mode => api.returns({ tickers, window, ...mode })),
  momentum: (positions: PositionInput[], cashAmount: number, timeframe: ReturnTimeframe) =>
    read(queryKeys.momentum(positionsSignature(positions, cashAmount), timeframe), mode => api.momentum({ positions, cashAmount, timeframe, ...mode })),
  analytics: (positions: PositionInput[], cashAmount: number, currentValues: Record<string, number>, benchmarkSymbol: string, lookback: MetricsLookback) =>
    read(queryKeys.analytics(positionsSignature(positions, cashAmount), benchmarkSymbol, lookback),
      mode => api.analytics({ positions, cashAmount, currentValues, benchmarkSymbol, lookback, ...mode })),
  optionQuotes: (positions: OptionQuotesRequest['positions']) =>
    read(queryKeys.optionQuotes(positions.map(p => `${p.rowId}:${p.ticker}:${p.expiry}:${p.strike}:${p.strategy}`).join('|')),
      mode => api.optionQuotes({ positions, ...mode })),
  cardsPerformance: (request: CardsPerformanceRequest) =>
    read(queryKeys.cardsPerformance(cardsSignature(request)), mode => api.cardsPerformance({ ...request, ...mode })),
  fx: () => read(queryKeys.fx, mode => api.fx(mode)),
  algos: (symbol: string) => read(queryKeys.algos(symbol), mode => api.algos({ symbol, ...mode })),
  backtest: (request: BacktestRequest) =>
    read(['backtest', request.interval, request.range, request.compareSymbol, request.rows.map(row => `${row.symbol}:${row.weight}`).join(',')],
      mode => api.backtest({ ...request, ...mode })),

  // Company research
  tickerSearch: (query: string) => read(queryKeys.tickerSearch(query), mode => api.tickerSearch({ query, ...mode })),
  stocks: (symbol: string) => read(queryKeys.stocks(symbol), mode => api.stocks({ symbol, ...mode })),
  targets: (tickers: string[]) => read(queryKeys.targets(tickers), mode => api.targets({ tickers, ...mode })),
  fundamentals: (tickers: string[]) => read(queryKeys.fundamentals(tickers), mode => api.fundamentals({ tickers, ...mode })),
  fundamentalsPage: (symbol: string) => read(queryKeys.fundamentalsPage(symbol), mode => api.fundamentalsPage({ symbol, ...mode })),
  /** The same cached statements, but a company that cannot load is an error in the comparison. */
  scorecardCompany: (symbol: string) =>
    read(queryKeys.fundamentalsPage(symbol), async mode => usable(await api.fundamentalsPage({ symbol, ...mode }), `${symbol} financials could not load.`)),
  valuation: (symbol: string, customPeers: string[]) =>
    read(queryKeys.valuation(symbol, customPeers), mode => api.valuation({ symbol, customPeers, ...mode })),
  defeatbetaTerminal: (symbol: string, section: DefeatBetaTerminalRequest['section']) =>
    read(queryKeys.defeatbetaTerminal(symbol, section), async mode => usable(await api.defeatbetaTerminal({ symbol, section, ...mode }), 'Section unavailable'), TERMINAL_TTL),
  etfHoldings: (ticker: string) =>
    read(queryKeys.etfHoldings(ticker), async mode => usable(await api.etfHoldings({ ticker, ...mode }), ETF_UNAVAILABLE)),
  etfArbitrage: (ticker: string) =>
    read(queryKeys.etfArbitrage(ticker), async mode => usable(await api.etfArbitrage({ ticker, ...mode }), ETF_UNAVAILABLE)),
  etfAum: () => read(queryKeys.etfAum, async mode => usable(await api.etfAum(mode), ETF_UNAVAILABLE)),
  institutionActivity: (quarter: string) =>
    read(queryKeys.institutionActivity(quarter), mode => api.institutionActivity({ quarter, limit: 50, ...mode })),
  institutionTickerActivity: (symbol: string) =>
    read(queryKeys.institutionTickerActivity(symbol), mode => api.institutionTickerActivity({ symbol, ...mode })),
  discoveryUniverse: () => read(['discoveryUniverse'], () => api.discoveryUniverse()),
  discoveryStartup: (symbol: string) => read(['discoveryStartup'], mode => api.discovery({ symbol, ...mode })),

  // News and video
  news: (tickers: string[]) => read(queryKeys.news(tickers), mode => api.news({ tickers, ...mode })),
  newsPage: (tickers: string[]) => read(queryKeys.newsPage(tickers), mode => api.newsPage({ tickers, ...mode })),
  newsTickerSearch: (tickers: string[]) => read(queryKeys.newsTickerSearch(tickers), () => api.newsTickerSearch({ tickers })),
  newsPreview: ({ url, title, summary }: Pick<NewsArticle, 'url' | 'title' | 'summary'>) =>
    read(queryKeys.newsPreview(url), () => api.newsArticle({ url, title, summary }), Infinity),
  newsThumbnail: (url: string) => read(queryKeys.newsThumbnail(url), () => api.newsThumbnail({ url }), Infinity),
  youtube: (tickers: string[]) => read(queryKeys.youtube(tickers), mode => api.youtube({ tickers, ...mode })),
  youtubeThumbnail: ({ videoId, thumbnailUrl }: Pick<YouTubeVideo, 'videoId' | 'thumbnailUrl'>) =>
    read(queryKeys.youtubeThumbnail(videoId, thumbnailUrl), () => api.youtubeThumbnail({ videoId, thumbnailUrl }), Infinity),

  // Market screens
  globalMarkets: () => read(queryKeys.globalMarkets, mode => api.globalMarkets(mode)),
  preMarket: () => read(queryKeys.preMarket, mode => api.preMarket(mode)),
  tradingVolumes: () => read(queryKeys.tradingVolumes, mode => api.tradingVolumes(mode)),
  heatmap: (etf: HeatmapEtfKey) => read(queryKeys.heatmap(etf), mode => api.heatmap({ etf, ...mode })),
  marketCap: (tier: MarketCapTier) => read(queryKeys.marketCap(tier), async mode => {
    const result = await api.marketCap({ tier, ...mode })
    if (result.data.rows.some((row) => !marketCapInTier(row.marketCap, tier))) {
      throw new Error('The data service returned a different market-cap range. Restart Budget Terminal to load the updated service.')
    }
    return result
  }),
  marketCapSales: (symbols: string[]) => read(['marketCapSales', listKey(symbols)], mode => api.marketCapSales({ symbols, ...mode })),
  priceScreen: (request: PriceScreenRequest) =>
    read(['priceScreen', request.minimumPrice, request.maximumPrice], mode => api.priceScreen({ ...request, ...mode })),
  upDown: (request: Omit<UpDownRequest, 'force'>) =>
    read(queryKeys.upDown(request.source, request.interval, request.symbols ?? []), mode => api.upDown({ ...request, ...mode })),
  upDownTargets: (tickers: string[], revision = 0) =>
    read(upDownTargetsKey(tickers, revision), mode => loadUpDownTargets({ tickers, ...mode })),
  /** Opening Quant restores its latest 12-hour result but never starts the expensive scan. */
  quantLatest: () => read(queryKeys.quant, ({ force: _force, ...mode }) => api.quantScan({ latestOnly: true, ...mode })),
  technicalScan: () => read(queryKeys.technicalScreen, ({ force: _force, ...mode }) => api.technicalScan(mode)),
  /** An explicit F5 requests a new scan even when the automatic session timer is paused. */
  signalsLatest: () => read(queryKeys.signals, ({ force }) => api.signals(force
    ? { forceMarketRefresh: true, forceUniverseRefresh: true }
    : { latestOnly: true })),
  sp500: (part: Sp500Part) => read(['sp500', part], mode => api.sp500({ part, ...mode })),
  sp500Breadth: () => read(['sp500Breadth'], () => api.sp500Breadth({ action: 'status' }), 30_000),

  // Macro, calendars and alternative markets
  economic: () => read(queryKeys.economic, mode => api.economic(mode)),
  money: () => read(queryKeys.money, mode => api.money(mode)),
  calendarMonth: (request: Omit<CalendarMonthRequest, 'force'>) =>
    read(queryKeys.calendarMonth(request.tickers, request.year, request.month), mode => api.calendarMonth({ ...request, ...mode })),
  earningsCalendar: (request: Omit<EarningsCalendarRequest, 'force'>) =>
    read(queryKeys.earningsCalendar(request.rangeKey), mode => api.earningsCalendar({ ...request, ...mode })),
  ipoUpcoming: () => read(queryKeys.ipoUpcoming, mode => api.ipoUpcoming(mode)),
  ipoCompleted: (year: number) => read(queryKeys.ipoCompleted(year), mode => api.ipoCompleted({ year, ...mode })),
  politicsPage: (page: number) => read(queryKeys.politicsPage(page), mode => api.politicsPage({ page, ...mode })),
  polymarket: (request: PolymarketRequest) =>
    read(['polymarket', request.endpoint, request.params ?? {}], mode => api.polymarket({ ...request, ...mode }), POLYMARKET_TTL),
  forexQuotes: () => read(queryKeys.forexQuotes, mode => api.forexQuotes(mode)),
  forexHistory: (pair: ForexPair, range: ForexRange) => read(queryKeys.forexHistory(pair, range), mode => api.forexHistory({ pair, range, ...mode })),
  forexNews: (pair: ForexPair) => read(queryKeys.forexNews(pair), mode => api.forexNews({ pair, ...mode })),
  crypto: () => read(queryKeys.crypto, mode => api.crypto(mode)),

  // Focus pages
  bitcoin: () => read(queryKeys.bitcoin, mode => api.bitcoin(mode)),
  eth: () => read(queryKeys.eth, mode => api.eth(mode)),
  memoryPrices: () => read(queryKeys.memoryPrices, mode => api.memoryPrices(mode)),
  bmnr: () => read(queryKeys.bmnr, mode => api.bmnr(mode)),
  gold: () => read(queryKeys.gold, mode => api.gold(mode)),
  oil: () => read(queryKeys.oil, mode => api.oil(mode)),
  sofi: () => read(queryKeys.sofi, mode => api.sofi(mode)),
  mu: () => read(queryKeys.mu, mode => api.mu(mode)),
  googl: () => read(queryKeys.googl, mode => api.googl(mode)),
  nvda: () => read(queryKeys.nvda, mode => api.nvda(mode)),
  anthropic: () => read(queryKeys.anthropic, mode => api.anthropic(mode)),
  amzn: () => read(queryKeys.amzn, mode => api.amzn(mode)),
  avgo: () => read(queryKeys.avgo, mode => api.avgo(mode)),
  homebuilders: () => read(queryKeys.homebuilders, mode => api.homebuilders(mode)),
  semiconductors: () => read(queryKeys.semiconductors, mode => api.semiconductors(mode)),
  vst: () => read(queryKeys.vst, mode => api.vst(mode)),
  hood: () => read(queryKeys.hood, mode => api.hood(mode)),
  hims: () => read(queryKeys.hims, mode => api.hims(mode)),
}
