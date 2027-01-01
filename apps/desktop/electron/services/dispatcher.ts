import {
  SERVICE_OPERATIONS,
  SERVICE_OPERATION_NAMES,
  changedDomains,
  type ServiceOperationName,
  type ServiceOperationSpec,
  type ServiceTransport,
} from '../shared/operationCatalog.js'
import { serviceReadKey } from '../shared/serviceReadKey.js'
import { describeError, err, failed } from '../shared/envelope.js'
import { normalizeEtfKey } from '../shared/heatmap.js'
import { sofiBookRatios, type SofiPayload } from '../shared/sofi.js'
import type {
  AppMetrics,
  Envelope,
  SavedDataDomain,
  StocksPayload,
} from '../shared/contract.js'
import type { ServiceRequest, ServiceResponse } from '../shared/contracts/operations.js'
import type { BrowserRequest, BrowserResult, BrowserState } from '../shared/browser.js'
import type { MarketApiKeyMutation, MarketApiKeyStatus } from '../shared/marketApiKeys.js'
import { diagnosticRequest } from './diagnosticLog.js'
import { readPageProgress, withPageProgress } from './pageProgress.js'
import { rateGate } from './yahoo/rateGate.js'
import { runWithPriority } from './yahoo/client.js'
import { mcpExecution } from './mcpContext.js'
import { withSourceEnvelope } from './sourceHealth.js'
import { publishSavedDataChanged } from './savedDataEvents.js'
import { getApiUsageSnapshot } from './apiUsage.js'
import { configureCache, getCacheStatus } from './cacheControl.js'
import { getHeatmapProgress } from './heatmap.js'
import { searchTickers } from './tickerSearch.js'
import { rawMarketServices } from './provider.js'
import { liveQuoteFeed, refreshStocksQuote } from './market/index.js'
import { getArticles, saveArticles } from './articlesStore.js'
import { getBitcoin } from './bitcoin.js'
import { getEth } from './eth.js'
import { getMemoryPrices } from './memory.js'
import { getDefeatBetaTerminal } from './defeatbeta/terminal.js'
import { getPolymarket } from './polymarket.js'
import { getForexQuotes, getForexHistory, getForexNews } from './forex.js'
import { getMoney } from './money.js'
import { getHood } from './hood.js'
import { getHims } from './hims.js'
import { getSofi } from './sofi.js'
import { getMu } from './mu.js'
import { getGoogl } from './googl.js'
import { getNvda } from './nvda.js'
import { getAnthropic } from './anthropic.js'
import { getAmzn } from './amzn.js'
import { getAvgo } from './avgo.js'
import { getHomebuilders } from './homebuilders.js'
import { getSemiconductors } from './semiconductors.js'
import { getVst } from './vst.js'
import { getSp500, getSp500Breadth } from './sp500.js'

export interface MainDispatchHost {
  readAppMetrics?: () => Promise<Envelope<AppMetrics>> | Envelope<AppMetrics>
  marketApiKeys?: {
    read: () => Promise<Envelope<MarketApiKeyStatus>>
    mutate: (request: MarketApiKeyMutation) => Promise<Envelope<MarketApiKeyStatus>>
  }
  browser?: {
    status: () => Promise<Envelope<BrowserState>>
    research: (request: BrowserRequest) => Promise<Envelope<BrowserResult>>
  }
  onSavedDataChanged?: (domains: SavedDataDomain[], portfolioMetadataOnly?: boolean, mutation?: string) => void
  onFinnhubCredentialsChanged?: () => void
  /** Optional handler overrides for deterministic offline probes. */
  handlers?: Partial<Record<ServiceOperationName, (request: unknown) => unknown>>
}

/** One operation as a client reaches it. */
export interface ServiceRoute {
  readonly spec: ServiceOperationSpec
  readonly run: (request?: unknown) => unknown
}

export interface MainDispatcher {
  invoke(operation: ServiceOperationName, request?: unknown): unknown
  /** The operations a transport may offer. IPC, MCP and phones all serve exactly these functions. */
  routes(transport: ServiceTransport): Map<ServiceOperationName, ServiceRoute>
}

interface FocusMarketData {
  market?: StocksPayload | null
}

/** Refresh the live equity mark on single-company Focus pages without hiding it in a Proxy trap. */
async function withFocusMarketQuote<T extends FocusMarketData>(
  loader: () => Promise<Envelope<T>>,
  force: boolean,
  onQuote?: (data: T) => T,
): Promise<Envelope<T>> {
  const result = await loader()
  if (!result.data?.market) return result
  try {
    let data: T = { ...result.data, market: await refreshStocksQuote(result.data.market, force) }
    if (onQuote) data = onQuote(data)
    return { ...result, data }
  } catch (error) {
    const reason = `Current price refresh failed: ${describeError(error)}`
    return {
      ...result,
      errors: [...result.errors, err('market prices', reason, 'quote')],
      meta: { ...result.meta, freshness: 'partial', failureReason: reason },
    }
  }
}

function refreshSofiQuote(data: SofiPayload): SofiPayload {
  const quote = data.market?.currentQuote
  if (!quote) return data
  return {
    ...data,
    price: quote.price,
    changePct: quote.change,
    priceAsOf: quote.asOf ?? null,
    valuation: sofiBookRatios(quote.price, data.reports?.quarters.at(-1)),
  }
}

const emptyAppMetrics: AppMetrics = {
  memory: [],
  backup: { state: 'unavailable' },
}

const defaultReadAppMetrics = (): Envelope<AppMetrics> =>
  failed(emptyAppMetrics, 'App metrics require the Electron main process.', 'Electron app metrics')

type TypedServiceHandlers = {
  [K in ServiceOperationName]: (request: ServiceRequest<K>) => Promise<ServiceResponse<K>> | ServiceResponse<K>
}

function buildHandlers(host: MainDispatchHost): Record<ServiceOperationName, (request: unknown) => unknown> {
  const onFinnhubChanged = host.onFinnhubCredentialsChanged ?? (() => liveQuoteFeed().credentialsChanged())
  const readAppMetrics = host.readAppMetrics ?? defaultReadAppMetrics

  const base: TypedServiceHandlers = {
    // Desktop / diagnostics / control operations
    apiUsage: () => getApiUsageSnapshot(),
    marketApiKeys: async () => host.marketApiKeys
      ? host.marketApiKeys.read()
      : (await import('./marketApiKeysHost.js')).marketApiKeys.read(),
    mutateMarketApiKeys: async (request) => {
      const result = host.marketApiKeys
        ? await host.marketApiKeys.mutate(request)
        : await (await import('./marketApiKeysHost.js')).marketApiKeys.mutate(request)
      if (result.meta.freshness !== 'failed' && request.provider === 'finnhub') {
        onFinnhubChanged()
      }
      return result
    },
    appMetrics: () => readAppMetrics(),
    startupPriority: (order) => rateGate.preferBackgroundOrder(order),
    cacheStatus: () => getCacheStatus(),
    configureCache: (settings) => configureCache(settings),
    pageProgress: (key) => readPageProgress(key),
    heatmapProgress: (etf) => getHeatmapProgress(normalizeEtfKey(etf)),
    browserStatus: async () => host.browser
      ? host.browser.status()
      : (await import('./browser.js')).browserStatus(),
    browserResearch: async (request) => host.browser
      ? host.browser.research(request)
      : (await import('./browser.js')).browserResearch(request),

    // Core quotes, charts, options, targets, news, fundamentals, portfolio analytics
    quotes: (request) => rawMarketServices.quotes(request),
    defeatbetaTerminal: (request) => getDefeatBetaTerminal(request),
    chart: (request) => rawMarketServices.chart(request),
    chartsHistory: (request) => rawMarketServices.chartsHistory(request),
    chartsCompare: (request) => rawMarketServices.chartsCompare(request),
    chartsRelationship: (request) => rawMarketServices.chartsRelationship(request),
    options: (request) => rawMarketServices.options(request),
    targets: (request) => rawMarketServices.targets(request),
    news: (request) => rawMarketServices.news(request),
    newsPage: (request) => rawMarketServices.newsPage(request),
    newsTickerSearch: (request) => rawMarketServices.newsTickerSearch(request),
    newsArticle: (request) => rawMarketServices.newsArticle(request),
    newsThumbnail: (request) => rawMarketServices.newsThumbnail(request),
    fundamentals: (request) => rawMarketServices.fundamentals(request),
    fundamentalsPage: (request) => rawMarketServices.fundamentalsPage(request),
    returns: (request) => rawMarketServices.returns(request),
    momentum: (request) => rawMarketServices.momentum(request),
    analytics: (request) => rawMarketServices.analytics(request),
    optionQuotes: (request) => rawMarketServices.optionQuotes(request),

    // Saved-data reads and mutations
    portfolio: () => rawMarketServices.portfolio(),
    mutatePortfolio: (mutation) => rawMarketServices.mutatePortfolio(mutation),
    articles: () => getArticles(),
    mutateArticles: (mutation) => saveArticles(mutation),
    cards: () => rawMarketServices.cards(),
    mutateCards: (mutation) => rawMarketServices.mutateCards(mutation),
    cardsPerformance: (request) => rawMarketServices.cardsPerformance(request),
    personalFinance: () => rawMarketServices.personalFinance(),
    mutatePersonalFinance: (mutation) => rawMarketServices.mutatePersonalFinance(mutation),
    settings: () => rawMarketServices.settings(),
    mutateSettings: (mutation) => rawMarketServices.mutateSettings(mutation),

    // Market screens, calendars, forex, macro, crypto
    fx: (request) => rawMarketServices.fx(request),
    globalMarkets: (request) => rawMarketServices.globalMarkets(request),
    preMarket: (request) => rawMarketServices.preMarket(request),
    tradingVolumes: (request) => rawMarketServices.tradingVolumes(request),
    signals: (request) => rawMarketServices.signals(request),
    technicalScan: () => rawMarketServices.technicalScan(),
    marketCapSales: (request) => rawMarketServices.marketCapSales(request),
    marketCap: (request) => rawMarketServices.marketCap(request),
    priceScreen: (request) => rawMarketServices.priceScreen(request),
    calendarMonth: (request) => rawMarketServices.calendarMonth(request),
    earningsCalendar: (request) => rawMarketServices.earningsCalendar(request),
    forexQuotes: (request) => getForexQuotes(request),
    forexHistory: (request) => getForexHistory(request),
    forexNews: (request) => getForexNews(request),
    crypto: (request) => rawMarketServices.crypto(request),

    // Focus research pages (single-company pages refresh their live equity quote explicitly)
    bitcoin: (request) => getBitcoin(request),
    eth: (request) => getEth(request),
    memoryPrices: (request) => getMemoryPrices(request),
    bmnr: (request) => rawMarketServices.bmnr(request),
    sofi: (request) => withFocusMarketQuote(() => getSofi(request), Boolean(request?.force), refreshSofiQuote),
    hood: (request) => withFocusMarketQuote(() => getHood(request), Boolean(request?.force)),
    hims: (request) => withFocusMarketQuote(() => getHims(request), Boolean(request?.force)),
    mu: (request) => withFocusMarketQuote(() => getMu(request), Boolean(request?.force)),
    anthropic: (request) => getAnthropic(request),
    amzn: (request) => withFocusMarketQuote(() => getAmzn(request), Boolean(request?.force)),
    googl: (request) => withFocusMarketQuote(() => getGoogl(request), Boolean(request?.force)),
    nvda: (request) => withFocusMarketQuote(() => getNvda(request), Boolean(request?.force)),
    avgo: (request) => withFocusMarketQuote(() => getAvgo(request), Boolean(request?.force)),
    homebuilders: (request) => getHomebuilders(request),
    semiconductors: (request) => getSemiconductors(request),
    vst: (request) => withFocusMarketQuote(() => getVst(request), Boolean(request?.force)),
    sp500: (request) => getSp500(request),
    sp500Breadth: (request) => getSp500Breadth(request),
    gold: (request) => rawMarketServices.gold(request),
    oil: (request) => rawMarketServices.oil(request),

    // Research workspaces & tools
    heatmap: (request) => rawMarketServices.heatmap(request),
    etfHoldings: (request) => rawMarketServices.etfHoldings(request),
    etfArbitrage: (request) => rawMarketServices.etfArbitrage(request),
    etfAum: (request) => rawMarketServices.etfAum(request),
    upDown: (request) => rawMarketServices.upDown(request),
    upDownTargets: (request) => rawMarketServices.upDownTargets(request),
    valuation: (request) => rawMarketServices.valuation(request),
    money: (request) => getMoney(request),
    economic: (request) => rawMarketServices.economic(request),
    institutionActivity: (request) => rawMarketServices.institutionActivity(request),
    institutionTickerActivity: (request) => rawMarketServices.institutionTickerActivity(request),
    ipoUpcoming: (request) => rawMarketServices.ipoUpcoming(request),
    ipoCompleted: (request) => rawMarketServices.ipoCompleted(request),
    polymarket: (request) => getPolymarket(request),
    politicsPage: (request) => rawMarketServices.politicsPage(request),
    politicsExport: (request) => rawMarketServices.politicsExport(request),
    tickerSearch: searchTickers,
    stocks: (request) => rawMarketServices.stocks(request),
    discoveryUniverse: () => rawMarketServices.discoveryUniverse(),
    discovery: (request) => rawMarketServices.discovery(request),
    optionsChain: (request) => rawMarketServices.optionsChain(request),
    optionsExpirations: (request) => rawMarketServices.optionsExpirations(request),
    projections: (request) => rawMarketServices.projections(request),
    backtest: (request) => rawMarketServices.backtest(request),
    algos: (request) => rawMarketServices.algos(request),
    quantScan: (request) => rawMarketServices.quantScan(request),
    quantPair: (request) => rawMarketServices.quantPair(request),
    youtube: (request) => rawMarketServices.youtube(request),
    youtubeThumbnail: (request) => rawMarketServices.youtubeThumbnail(request),
  }

  const erased = base as unknown as Record<ServiceOperationName, (request: unknown) => unknown>
  return host.handlers ? { ...erased, ...host.handlers } : erased
}

/**
 * Single main-process dispatch seam shared by Electron IPC, MCP, and Mobile.
 *
 * Owns priority lanes, in-flight read coalescing, progressive page previews, uniform
 * source-envelope provenance, diagnostics, and saved-data change broadcasts.
 */
export function createMainDispatcher(
  host: MainDispatchHost = {},
  pendingReads: Map<string, Promise<unknown>> = new Map(),
): MainDispatcher {
  const handlers = buildHandlers(host)
  const publishChanged = host.onSavedDataChanged ?? publishSavedDataChanged

  const runOperation = (operation: ServiceOperationName, request: unknown): unknown => {
    const spec: ServiceOperationSpec = SERVICE_OPERATIONS[operation]
    const handler = handlers[operation]
    const execute = (): unknown => {
      if (!spec.managed) return handler(request)

      const domain = spec.savedDataDomain
      const key = domain ? `${spec.channel}:${JSON.stringify(request ?? {})}` : serviceReadKey(spec.channel, request)
      const ownScan = Boolean(spec.ownScanInMcp && mcpExecution.getStore())
      if (!domain && !ownScan && pendingReads.has(key)) return pendingReads.get(key)!

      const background = (request as { background?: boolean } | undefined)?.background
      const backgroundOrder = (request as { backgroundOrder?: number } | undefined)?.backgroundOrder
      const result = runWithPriority(
        background ? 'background' : 'foreground',
        async () => withPageProgress(key, async () => spec.sourceEnvelope
          ? withSourceEnvelope(() => Promise.resolve(handler(request)) as Promise<Envelope<unknown>>)
          : handler(request)),
        backgroundOrder,
      )

      if (domain) {
        return result.then((value) => {
          const envelope = value as { meta?: { freshness?: string } } | undefined
          if (envelope?.meta?.freshness !== 'failed') {
            const mutation = String((request as { type?: string } | undefined)?.type)
            const portfolioMetadataOnly = domain === 'portfolio'
              && ['rename', 'reorder', 'setChartsWatchlists'].includes(mutation)
            publishChanged(changedDomains(domain), portfolioMetadataOnly, mutation)
          }
          return value
        })
      }

      if (ownScan) return result
      pendingReads.set(key, result)
      void result.then(() => pendingReads.delete(key), () => pendingReads.delete(key))
      return result
    }

    return spec.diagnosticPolling ? execute() : diagnosticRequest(spec.channel, execute)
  }

  return {
    invoke: runOperation,
    routes(transport) {
      const routes = new Map<ServiceOperationName, ServiceRoute>()
      for (const operation of SERVICE_OPERATION_NAMES) {
        const spec = SERVICE_OPERATIONS[operation]
        if (spec.transports[transport]) routes.set(operation, { spec, run: request => runOperation(operation, request) })
      }
      return routes
    },
  }
}

const sharedPendingReads = new Map<string, Promise<unknown>>()
let sharedHost: MainDispatchHost = {}
let sharedDispatcher: MainDispatcher | undefined

/** Attach Electron-only host adapters once when the desktop process starts. */
export function configureMainDispatchHost(host: MainDispatchHost): void {
  sharedHost = { ...sharedHost, ...host }
  sharedDispatcher = createMainDispatcher(sharedHost, sharedPendingReads)
}

/** Process-wide dispatcher so desktop IPC, MCP, and Mobile coalesce in-flight reads together. */
export function getSharedDispatcher(): MainDispatcher {
  return sharedDispatcher ??= createMainDispatcher(sharedHost, sharedPendingReads)
}
