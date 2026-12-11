import {
  SERVICE_OPERATIONS,
  SERVICE_OPERATION_NAMES,
  type ServiceOperationName,
  type ServiceOperationSpec,
} from '../shared/operationCatalog.js'
import { serviceReadKey } from '../shared/serviceReadKey.js'
import { describeError, err, failed } from '../shared/envelope.js'
import { normalizeEtfKey } from '../shared/heatmap.js'
import { sofiBookRatios, type SofiPayload, type SofiRequest } from '../shared/sofi.js'
import type {
  AppMetrics,
  Envelope,
  SavedDataDomain,
  StocksPayload,
} from '../shared/contract.js'
import type { BrowserResult, BrowserState } from '../shared/browser.js'
import type { MarketApiKeyStatus } from '../shared/marketApiKeys.js'
import type { CacheSettings } from '../shared/cachePolicy.js'
import type { PolymarketRequest } from '../shared/polymarket.js'
import type { DefeatBetaTerminalRequest } from '../shared/defeatbetaTerminal.js'
import type { ArticlesMutation } from '../shared/articles.js'
import type { HimsRequest } from '../shared/hims.js'
import type { HoodRequest } from '../shared/hood.js'
import type { MuRequest } from '../shared/mu.js'
import type { GooglRequest } from '../shared/googl.js'
import type { NvdaRequest } from '../shared/nvda.js'
import type { AnthropicRequest } from '../shared/anthropic.js'
import type { AmznRequest } from '../shared/amzn.js'
import type { VstRequest } from '../shared/vst.js'
import type { AvgoRequest } from '../shared/avgo.js'
import type { HomebuildersRequest } from '../shared/homebuilders.js'
import type { SemiconductorsRequest } from '../shared/semiconductors.js'
import type { Sp500Request, Sp500BreadthRequest } from '../shared/sp500.js'
import type { MoneyRequest } from '../shared/money.js'
import type { BitcoinRequest } from '../shared/bitcoin.js'
import type { EthRequest } from '../shared/eth.js'
import type { MemoryPricesRequest } from '../shared/memory.js'
import type { ForexHistoryRequest, ForexPairRequest, ForexRequest } from '../shared/forex.js'
import { diagnosticRequest } from './diagnosticLog.js'
import { readPageProgress, withPageProgress } from './pageProgress.js'
import { rateGate } from './yahoo/rateGate.js'
import { runWithPriority } from './yahoo/client.js'
import { mcpExecution } from './mcpContext.js'
import { withSourceEnvelope } from './sourceHealth.js'
import { publishSavedDataChanged } from './savedDataEvents.js'
import { finnhubQuotes } from './finnhubQuotes.js'
import { getApiUsageSnapshot } from './apiUsage.js'
import { configureCache, getCacheStatus } from './cacheControl.js'
import { getHeatmapProgress } from './heatmap.js'
import { rawMarketServices } from './provider.js'
import { refreshStocksQuote } from './yahoo/stocks.js'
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

export type RegisterRoute = <Request>(channel: string, run: (request: Request) => unknown) => void

export interface MainDispatchHost {
  readAppMetrics?: () => Promise<Envelope<AppMetrics>> | Envelope<AppMetrics>
  marketApiKeys?: {
    read: () => Promise<Envelope<MarketApiKeyStatus>>
    mutate: (request: unknown) => Promise<Envelope<MarketApiKeyStatus>>
  }
  browser?: {
    status: () => Promise<Envelope<BrowserState>>
    research: (request: unknown) => Promise<Envelope<BrowserResult>>
  }
  onSavedDataChanged?: (domains: SavedDataDomain[], portfolioMetadataOnly?: boolean, mutation?: string) => void
  onFinnhubCredentialsChanged?: () => void
  /** Optional handler overrides for deterministic offline probes. */
  handlers?: Partial<Record<ServiceOperationName, (request: unknown) => unknown>>
}

export interface MobileServiceRoute {
  readonly operation: ServiceOperationName
  readonly spec: ServiceOperationSpec
  readonly run: (request: unknown) => unknown
}

export interface MainDispatcher {
  invoke(operation: ServiceOperationName, request?: unknown): unknown
  registerDesktop(registerRoute: RegisterRoute): void
  createMobileServiceRoutes(): Map<string, MobileServiceRoute>
  createServiceMap(filter?: (operation: ServiceOperationName, spec: ServiceOperationSpec) => boolean): Map<ServiceOperationName, (request: unknown) => unknown>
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

function buildHandlers(host: MainDispatchHost): Record<ServiceOperationName, (request: unknown) => unknown> {
  const onFinnhubChanged = host.onFinnhubCredentialsChanged ?? (() => finnhubQuotes.credentialsChanged())
  const readAppMetrics = host.readAppMetrics ?? defaultReadAppMetrics

  const base: Record<ServiceOperationName, (request: unknown) => unknown> = {
    // Desktop / diagnostics / control operations
    apiUsage: () => getApiUsageSnapshot(),
    marketApiKeys: async () => host.marketApiKeys
      ? host.marketApiKeys.read()
      : (await import('./marketApiKeysHost.js')).marketApiKeys.read(),
    mutateMarketApiKeys: async (request) => {
      const result = host.marketApiKeys
        ? await host.marketApiKeys.mutate(request)
        : await (await import('./marketApiKeysHost.js')).marketApiKeys.mutate(request)
      if (result.meta.freshness !== 'failed' && (request as { provider?: string } | undefined)?.provider === 'finnhub') {
        onFinnhubChanged()
      }
      return result
    },
    appMetrics: () => readAppMetrics(),
    startupPriority: (order) => rateGate.preferBackgroundOrder(order as number | null),
    cacheStatus: () => getCacheStatus(),
    configureCache: (settings) => configureCache(settings as CacheSettings),
    pageProgress: (key) => readPageProgress(key as string),
    heatmapProgress: (etf) => getHeatmapProgress(normalizeEtfKey(etf as string)),
    browserStatus: async () => host.browser
      ? host.browser.status()
      : (await import('./browser.js')).browserStatus(),
    browserResearch: async (request) => host.browser
      ? host.browser.research(request)
      : (await import('./browser.js')).browserResearch(request),

    // Core quotes, charts, options, targets, news, fundamentals, portfolio analytics
    quotes: (request) => rawMarketServices.quotes(request as Parameters<typeof rawMarketServices.quotes>[0]),
    defeatbetaTerminal: (request) => getDefeatBetaTerminal(request as DefeatBetaTerminalRequest),
    chart: (request) => rawMarketServices.chart(request as Parameters<typeof rawMarketServices.chart>[0]),
    chartsHistory: (request) => rawMarketServices.chartsHistory(request as Parameters<typeof rawMarketServices.chartsHistory>[0]),
    chartsCompare: (request) => rawMarketServices.chartsCompare(request as Parameters<typeof rawMarketServices.chartsCompare>[0]),
    chartsRelationship: (request) => rawMarketServices.chartsRelationship(request as Parameters<typeof rawMarketServices.chartsRelationship>[0]),
    options: (request) => rawMarketServices.options(request as Parameters<typeof rawMarketServices.options>[0]),
    targets: (request) => rawMarketServices.targets(request as Parameters<typeof rawMarketServices.targets>[0]),
    news: (request) => rawMarketServices.news(request as Parameters<typeof rawMarketServices.news>[0]),
    newsPage: (request) => rawMarketServices.newsPage(request as Parameters<typeof rawMarketServices.newsPage>[0]),
    newsTickerSearch: (request) => rawMarketServices.newsTickerSearch(request as Parameters<typeof rawMarketServices.newsTickerSearch>[0]),
    newsArticle: (request) => rawMarketServices.newsArticle(request as Parameters<typeof rawMarketServices.newsArticle>[0]),
    newsThumbnail: (request) => rawMarketServices.newsThumbnail(request as Parameters<typeof rawMarketServices.newsThumbnail>[0]),
    fundamentals: (request) => rawMarketServices.fundamentals(request as Parameters<typeof rawMarketServices.fundamentals>[0]),
    fundamentalsPage: (request) => rawMarketServices.fundamentalsPage(request as Parameters<typeof rawMarketServices.fundamentalsPage>[0]),
    returns: (request) => rawMarketServices.returns(request as Parameters<typeof rawMarketServices.returns>[0]),
    momentum: (request) => rawMarketServices.momentum(request as Parameters<typeof rawMarketServices.momentum>[0]),
    analytics: (request) => rawMarketServices.analytics(request as Parameters<typeof rawMarketServices.analytics>[0]),
    optionQuotes: (request) => rawMarketServices.optionQuotes(request as Parameters<typeof rawMarketServices.optionQuotes>[0]),

    // Saved-data reads and mutations
    portfolio: () => rawMarketServices.portfolio(),
    mutatePortfolio: (mutation) => rawMarketServices.mutatePortfolio(mutation as Parameters<typeof rawMarketServices.mutatePortfolio>[0]),
    articles: () => getArticles(),
    mutateArticles: (mutation) => saveArticles(mutation as ArticlesMutation),
    cards: () => rawMarketServices.cards(),
    mutateCards: (mutation) => rawMarketServices.mutateCards(mutation as Parameters<typeof rawMarketServices.mutateCards>[0]),
    cardsPerformance: (request) => rawMarketServices.cardsPerformance(request as Parameters<typeof rawMarketServices.cardsPerformance>[0]),
    personalFinance: () => rawMarketServices.personalFinance(),
    mutatePersonalFinance: (mutation) => rawMarketServices.mutatePersonalFinance(mutation as Parameters<typeof rawMarketServices.mutatePersonalFinance>[0]),
    settings: () => rawMarketServices.settings(),
    mutateSettings: (mutation) => rawMarketServices.mutateSettings(mutation as Parameters<typeof rawMarketServices.mutateSettings>[0]),

    // Market screens, calendars, forex, macro, crypto
    fx: (request) => rawMarketServices.fx(request as Parameters<typeof rawMarketServices.fx>[0]),
    globalMarkets: (request) => rawMarketServices.globalMarkets(request as Parameters<typeof rawMarketServices.globalMarkets>[0]),
    preMarket: (request) => rawMarketServices.preMarket(request as Parameters<typeof rawMarketServices.preMarket>[0]),
    tradingVolumes: (request) => rawMarketServices.tradingVolumes(request as Parameters<typeof rawMarketServices.tradingVolumes>[0]),
    signals: (request) => rawMarketServices.signals(request as Parameters<typeof rawMarketServices.signals>[0]),
    technicalScan: () => rawMarketServices.technicalScan(),
    marketCapSales: (request) => rawMarketServices.marketCapSales(request as Parameters<typeof rawMarketServices.marketCapSales>[0]),
    marketCap: (request) => rawMarketServices.marketCap(request as Parameters<typeof rawMarketServices.marketCap>[0]),
    priceScreen: (request) => rawMarketServices.priceScreen(request as Parameters<typeof rawMarketServices.priceScreen>[0]),
    calendarMonth: (request) => rawMarketServices.calendarMonth(request as Parameters<typeof rawMarketServices.calendarMonth>[0]),
    earningsCalendar: (request) => rawMarketServices.earningsCalendar(request as Parameters<typeof rawMarketServices.earningsCalendar>[0]),
    forexQuotes: (request) => getForexQuotes(request as ForexRequest),
    forexHistory: (request) => getForexHistory(request as ForexHistoryRequest),
    forexNews: (request) => getForexNews(request as ForexPairRequest),
    crypto: (request) => rawMarketServices.crypto(request as Parameters<typeof rawMarketServices.crypto>[0]),

    // Focus research pages (single-company pages refresh their live equity quote explicitly)
    bitcoin: (request) => getBitcoin(request as BitcoinRequest),
    eth: (request) => getEth(request as EthRequest),
    memoryPrices: (request) => getMemoryPrices(request as MemoryPricesRequest),
    bmnr: (request) => rawMarketServices.bmnr(request as Parameters<typeof rawMarketServices.bmnr>[0]),
    sofi: (request) => withFocusMarketQuote(() => getSofi(request as SofiRequest), Boolean((request as SofiRequest | undefined)?.force), refreshSofiQuote),
    hood: (request) => withFocusMarketQuote(() => getHood(request as HoodRequest), Boolean((request as HoodRequest | undefined)?.force)),
    hims: (request) => withFocusMarketQuote(() => getHims(request as HimsRequest), Boolean((request as HimsRequest | undefined)?.force)),
    mu: (request) => withFocusMarketQuote(() => getMu(request as MuRequest), Boolean((request as MuRequest | undefined)?.force)),
    anthropic: (request) => getAnthropic(request as AnthropicRequest),
    amzn: (request) => withFocusMarketQuote(() => getAmzn(request as AmznRequest), Boolean((request as AmznRequest | undefined)?.force)),
    googl: (request) => withFocusMarketQuote(() => getGoogl(request as GooglRequest), Boolean((request as GooglRequest | undefined)?.force)),
    nvda: (request) => withFocusMarketQuote(() => getNvda(request as NvdaRequest), Boolean((request as NvdaRequest | undefined)?.force)),
    avgo: (request) => withFocusMarketQuote(() => getAvgo(request as AvgoRequest), Boolean((request as AvgoRequest | undefined)?.force)),
    homebuilders: (request) => getHomebuilders(request as HomebuildersRequest),
    semiconductors: (request) => getSemiconductors(request as SemiconductorsRequest),
    vst: (request) => withFocusMarketQuote(() => getVst(request as VstRequest), Boolean((request as VstRequest | undefined)?.force)),
    sp500: (request) => getSp500(request as Sp500Request),
    sp500Breadth: (request) => getSp500Breadth(request as Sp500BreadthRequest),
    gold: (request) => rawMarketServices.gold(request as Parameters<typeof rawMarketServices.gold>[0]),
    oil: (request) => rawMarketServices.oil(request as Parameters<typeof rawMarketServices.oil>[0]),

    // Research workspaces & tools
    heatmap: (request) => rawMarketServices.heatmap(request as Parameters<typeof rawMarketServices.heatmap>[0]),
    etfHoldings: (request) => rawMarketServices.etfHoldings(request as Parameters<typeof rawMarketServices.etfHoldings>[0]),
    etfArbitrage: (request) => rawMarketServices.etfArbitrage(request as Parameters<typeof rawMarketServices.etfArbitrage>[0]),
    etfAum: (request) => rawMarketServices.etfAum(request as Parameters<typeof rawMarketServices.etfAum>[0]),
    upDown: (request) => rawMarketServices.upDown(request as Parameters<typeof rawMarketServices.upDown>[0]),
    upDownTargets: (request) => rawMarketServices.upDownTargets(request as Parameters<typeof rawMarketServices.upDownTargets>[0]),
    valuation: (request) => rawMarketServices.valuation(request as Parameters<typeof rawMarketServices.valuation>[0]),
    money: (request) => getMoney(request as MoneyRequest),
    economic: (request) => rawMarketServices.economic(request as Parameters<typeof rawMarketServices.economic>[0]),
    institutionActivity: (request) => rawMarketServices.institutionActivity(request as Parameters<typeof rawMarketServices.institutionActivity>[0]),
    institutionTickerActivity: (request) => rawMarketServices.institutionTickerActivity(request as Parameters<typeof rawMarketServices.institutionTickerActivity>[0]),
    ipoUpcoming: (request) => rawMarketServices.ipoUpcoming(request as Parameters<typeof rawMarketServices.ipoUpcoming>[0]),
    ipoCompleted: (request) => rawMarketServices.ipoCompleted(request as Parameters<typeof rawMarketServices.ipoCompleted>[0]),
    polymarket: (request) => getPolymarket(request as PolymarketRequest),
    politicsPage: (request) => rawMarketServices.politicsPage(request as Parameters<typeof rawMarketServices.politicsPage>[0]),
    politicsExport: (request) => rawMarketServices.politicsExport(request as Parameters<typeof rawMarketServices.politicsExport>[0]),
    stocks: (request) => rawMarketServices.stocks(request as Parameters<typeof rawMarketServices.stocks>[0]),
    discoveryUniverse: () => rawMarketServices.discoveryUniverse(),
    discovery: (request) => rawMarketServices.discovery(request as Parameters<typeof rawMarketServices.discovery>[0]),
    optionsChain: (request) => rawMarketServices.optionsChain(request as Parameters<typeof rawMarketServices.optionsChain>[0]),
    optionsExpirations: (request) => rawMarketServices.optionsExpirations(request as Parameters<typeof rawMarketServices.optionsExpirations>[0]),
    projections: (request) => rawMarketServices.projections(request as Parameters<typeof rawMarketServices.projections>[0]),
    backtest: (request) => rawMarketServices.backtest(request as Parameters<typeof rawMarketServices.backtest>[0]),
    algos: (request) => rawMarketServices.algos(request as Parameters<typeof rawMarketServices.algos>[0]),
    quantScan: (request) => rawMarketServices.quantScan(request as Parameters<typeof rawMarketServices.quantScan>[0]),
    quantPair: (request) => rawMarketServices.quantPair(request as Parameters<typeof rawMarketServices.quantPair>[0]),
    youtube: (request) => rawMarketServices.youtube(request as Parameters<typeof rawMarketServices.youtube>[0]),
    youtubeThumbnail: (request) => rawMarketServices.youtubeThumbnail(request as Parameters<typeof rawMarketServices.youtubeThumbnail>[0]),
  }

  return host.handlers ? { ...base, ...host.handlers } : base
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
            publishChanged(domain === 'settings' ? ['settings'] : [domain, 'settings'], portfolioMetadataOnly, mutation)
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
    registerDesktop(registerRoute) {
      for (const operation of SERVICE_OPERATION_NAMES) {
        const spec = SERVICE_OPERATIONS[operation]
        if (!spec.transports.desktop) continue
        registerRoute(spec.channel, (request: unknown) => runOperation(operation, request))
      }
    },
    createMobileServiceRoutes() {
      const routes = new Map<string, MobileServiceRoute>()
      for (const operation of SERVICE_OPERATION_NAMES) {
        const spec = SERVICE_OPERATIONS[operation]
        if (!spec.transports.mobile) continue
        routes.set(spec.channel, { operation, spec, run: (request) => runOperation(operation, request) })
      }
      return routes
    },
    createServiceMap(filter) {
      const routes = new Map<ServiceOperationName, (request: unknown) => unknown>()
      for (const operation of SERVICE_OPERATION_NAMES) {
        const spec = SERVICE_OPERATIONS[operation]
        if (filter && !filter(operation, spec)) continue
        routes.set(operation, (request) => runOperation(operation, request))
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
