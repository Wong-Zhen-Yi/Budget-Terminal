import { CHANNELS } from './contract.js'
import type { DesktopApi, SavedDataDomain } from './contract.js'

export type ServiceOperationKind = 'read' | 'mutation' | 'control' | 'progress'
export type RequestArity = 'none' | 'optional' | 'required'

export interface ServiceOperationSpec {
  readonly channel: string
  readonly kind: ServiceOperationKind
  readonly request: RequestArity
  /** Managed operations run in the priority rate gate, track page progress, coalesce in-flight reads, and apply source provenance. */
  readonly managed: boolean
  /** Wrap execution in withSourceEnvelope to preserve nested source provenance and stale/failure metadata. */
  readonly sourceEnvelope: boolean
  /** Inject { force: true, background: false } on explicit page reload (F5 / Cmd+R). */
  readonly forceReload?: boolean
  /** Poll pageProgress while this read is in flight to surface progressive partial previews. */
  readonly progressive?: boolean
  /** Saved-data domain broadcast after a non-failed mutation. */
  readonly savedDataDomain?: SavedDataDomain
  /** High-frequency polling or scheduling routes excluded from diagnostic request logs. */
  readonly diagnosticPolling?: boolean
  /** MCP scan calls run uncoalesced so they report independent progress and honour cancellation. */
  readonly ownScanInMcp?: boolean
  readonly transports: {
    readonly desktop: boolean
    readonly mcp: boolean
    readonly mobile: boolean
    /** Runs without Electron, through `npm run serve`. */
    readonly headless: boolean
  }
}

const ALL_TRANSPORTS = { desktop: true, mcp: true, mobile: true, headless: true } as const
const DESKTOP_ONLY = { desktop: true, mcp: false, mobile: false, headless: false } as const
const DESKTOP_AND_MCP = { desktop: true, mcp: true, mobile: false, headless: false } as const

interface ManagedReadOptions {
  request?: RequestArity
  forceReload?: boolean
  progressive?: boolean
  ownScanInMcp?: boolean
}

function managedRead(channel: string, options: ManagedReadOptions = {}): ServiceOperationSpec {
  return {
    channel,
    kind: 'read',
    request: options.request ?? 'required',
    managed: true,
    sourceEnvelope: true,
    ...(options.forceReload ? { forceReload: true } : {}),
    ...(options.progressive ? { progressive: true } : {}),
    ...(options.ownScanInMcp ? { ownScanInMcp: true } : {}),
    transports: ALL_TRANSPORTS,
  }
}

function savedMutation(channel: string, savedDataDomain: SavedDataDomain): ServiceOperationSpec {
  return {
    channel,
    kind: 'mutation',
    request: 'required',
    managed: true,
    sourceEnvelope: true,
    savedDataDomain,
    transports: ALL_TRANSPORTS,
  }
}

/**
 * Single declarative catalog of every main-process service operation.
 *
 * Electron IPC, MCP, Mobile HTTP, preload/browser API bridges, and renderer reload/progress
 * policy all derive from this table instead of maintaining separate switchboards.
 */
export const SERVICE_OPERATIONS = {
  // Desktop / diagnostics / control operations (unmanaged direct dispatch)
  apiUsage: {
    channel: CHANNELS.apiUsage, kind: 'read', request: 'none', managed: false, sourceEnvelope: false,
    diagnosticPolling: true, transports: { ...DESKTOP_AND_MCP, headless: true },
  },
  marketApiKeys: {
    channel: CHANNELS.marketApiKeys, kind: 'read', request: 'none', managed: false, sourceEnvelope: false,
    transports: DESKTOP_ONLY,
  },
  mutateMarketApiKeys: {
    channel: CHANNELS.marketApiKeysMutate, kind: 'mutation', request: 'required', managed: false, sourceEnvelope: false,
    transports: DESKTOP_ONLY,
  },
  appMetrics: {
    channel: CHANNELS.appMetrics, kind: 'read', request: 'none', managed: false, sourceEnvelope: false,
    diagnosticPolling: true, transports: DESKTOP_ONLY,
  },
  startupPriority: {
    channel: CHANNELS.startupPriority, kind: 'control', request: 'required', managed: false, sourceEnvelope: false,
    diagnosticPolling: true, transports: DESKTOP_ONLY,
  },
  cacheStatus: {
    channel: CHANNELS.cacheStatus, kind: 'read', request: 'none', managed: false, sourceEnvelope: false,
    transports: DESKTOP_ONLY,
  },
  configureCache: {
    channel: CHANNELS.configureCache, kind: 'control', request: 'required', managed: false, sourceEnvelope: false,
    transports: DESKTOP_ONLY,
  },
  pageProgress: {
    channel: CHANNELS.pageProgress, kind: 'progress', request: 'required', managed: false, sourceEnvelope: false,
    diagnosticPolling: true, transports: DESKTOP_ONLY,
  },
  heatmapProgress: {
    channel: CHANNELS.heatmapProgress, kind: 'progress', request: 'required', managed: false, sourceEnvelope: false,
    diagnosticPolling: true, transports: DESKTOP_ONLY,
  },
  browserStatus: {
    channel: CHANNELS.browserStatus, kind: 'read', request: 'none', managed: false, sourceEnvelope: false,
    transports: DESKTOP_AND_MCP,
  },
  browserResearch: {
    channel: CHANNELS.browserResearch, kind: 'control', request: 'required', managed: false, sourceEnvelope: false,
    transports: DESKTOP_AND_MCP,
  },

  // Core quotes, charts, options, targets, news, fundamentals, portfolio analytics
  quotes: managedRead(CHANNELS.quotes, { forceReload: true, progressive: true }),
  defeatbetaTerminal: managedRead(CHANNELS.defeatbetaTerminal, { forceReload: true }),
  chart: managedRead(CHANNELS.chart, { forceReload: true }),
  chartsHistory: managedRead(CHANNELS.chartsHistory, { forceReload: true }),
  chartsCompare: managedRead(CHANNELS.chartsCompare, { forceReload: true }),
  chartsRelationship: managedRead(CHANNELS.chartsRelationship, { forceReload: true }),
  options: managedRead(CHANNELS.options, { forceReload: true }),
  targets: managedRead(CHANNELS.targets, { forceReload: true, progressive: true }),
  news: managedRead(CHANNELS.news, { forceReload: true }),
  newsPage: managedRead(CHANNELS.newsPage, { forceReload: true }),
  newsTickerSearch: managedRead(CHANNELS.newsTickerSearch, { forceReload: true }),
  newsArticle: managedRead(CHANNELS.newsArticle, { forceReload: true }),
  newsThumbnail: managedRead(CHANNELS.newsThumbnail),
  fundamentals: managedRead(CHANNELS.fundamentals, { forceReload: true, progressive: true }),
  fundamentalsPage: managedRead(CHANNELS.fundamentalsPage, { forceReload: true }),
  returns: managedRead(CHANNELS.returns, { forceReload: true }),
  momentum: managedRead(CHANNELS.momentum, { forceReload: true }),
  analytics: managedRead(CHANNELS.analytics, { forceReload: true }),
  optionQuotes: managedRead(CHANNELS.optionQuotes, { forceReload: true }),

  // Saved-data reads and mutations
  portfolio: managedRead(CHANNELS.portfolio, { request: 'none' }),
  mutatePortfolio: savedMutation(CHANNELS.portfolioMutate, 'portfolio'),
  articles: managedRead(CHANNELS.articles, { request: 'none' }),
  mutateArticles: savedMutation(CHANNELS.articlesMutate, 'articles'),
  cards: managedRead(CHANNELS.cards, { request: 'none' }),
  mutateCards: savedMutation(CHANNELS.cardsMutate, 'cards'),
  cardsPerformance: managedRead(CHANNELS.cardsPerformance, { forceReload: true }),
  personalFinance: managedRead(CHANNELS.personalFinance, { request: 'none' }),
  mutatePersonalFinance: savedMutation(CHANNELS.personalFinanceMutate, 'personalFinance'),
  settings: managedRead(CHANNELS.settings, { request: 'none' }),
  mutateSettings: savedMutation(CHANNELS.settingsMutate, 'settings'),

  // Market screens, calendars, forex, macro, crypto
  fx: managedRead(CHANNELS.fx, { forceReload: true }),
  globalMarkets: managedRead(CHANNELS.globalMarkets, { forceReload: true, progressive: true }),
  preMarket: managedRead(CHANNELS.preMarket, { forceReload: true, progressive: true }),
  tradingVolumes: managedRead(CHANNELS.tradingVolumes, { forceReload: true, progressive: true }),
  signals: managedRead(CHANNELS.signals),
  technicalScan: managedRead(CHANNELS.technicalScan, { request: 'optional', ownScanInMcp: true }),
  marketCapSales: managedRead(CHANNELS.marketCapSales, { forceReload: true }),
  marketCap: managedRead(CHANNELS.marketCap, { forceReload: true, progressive: true }),
  priceScreen: managedRead(CHANNELS.priceScreen, { forceReload: true, progressive: true }),
  calendarMonth: managedRead(CHANNELS.calendarMonth, { forceReload: true }),
  earningsCalendar: managedRead(CHANNELS.earningsCalendar, { forceReload: true }),
  forexQuotes: managedRead(CHANNELS.forexQuotes, { forceReload: true, progressive: true }),
  forexHistory: managedRead(CHANNELS.forexHistory, { forceReload: true }),
  forexNews: managedRead(CHANNELS.forexNews, { forceReload: true }),
  crypto: managedRead(CHANNELS.crypto, { forceReload: true, progressive: true }),

  // Focus research pages
  bitcoin: managedRead(CHANNELS.bitcoin, { forceReload: true, progressive: true }),
  eth: managedRead(CHANNELS.eth, { forceReload: true }),
  memoryPrices: managedRead(CHANNELS.memoryPrices, { forceReload: true }),
  bmnr: managedRead(CHANNELS.bmnr, { forceReload: true, progressive: true }),
  sofi: managedRead(CHANNELS.sofi, { forceReload: true, progressive: true }),
  hood: managedRead(CHANNELS.hood, { forceReload: true, progressive: true }),
  hims: managedRead(CHANNELS.hims, { forceReload: true, progressive: true }),
  mu: managedRead(CHANNELS.mu, { forceReload: true, progressive: true }),
  anthropic: managedRead(CHANNELS.anthropic, { forceReload: true }),
  amzn: managedRead(CHANNELS.amzn, { forceReload: true, progressive: true }),
  googl: managedRead(CHANNELS.googl, { forceReload: true, progressive: true }),
  nvda: managedRead(CHANNELS.nvda, { forceReload: true, progressive: true }),
  avgo: managedRead(CHANNELS.avgo, { forceReload: true, progressive: true }),
  homebuilders: managedRead(CHANNELS.homebuilders, { forceReload: true, progressive: true }),
  semiconductors: managedRead(CHANNELS.semiconductors, { forceReload: true, progressive: true }),
  vst: managedRead(CHANNELS.vst, { forceReload: true, progressive: true }),
  sp500: managedRead(CHANNELS.sp500, { forceReload: true }),
  sp500Breadth: managedRead(CHANNELS.sp500Breadth, { forceReload: true }),
  gold: managedRead(CHANNELS.gold, { forceReload: true, progressive: true }),
  oil: managedRead(CHANNELS.oil, { forceReload: true, progressive: true }),

  // Research workspaces & tools
  heatmap: managedRead(CHANNELS.heatmap, { forceReload: true }),
  etfHoldings: managedRead(CHANNELS.etfHoldings, { forceReload: true }),
  etfArbitrage: managedRead(CHANNELS.etfArbitrage, { forceReload: true }),
  etfAum: managedRead(CHANNELS.etfAum, { forceReload: true }),
  upDown: managedRead(CHANNELS.upDown, { forceReload: true }),
  upDownTargets: managedRead(CHANNELS.upDownTargets, { forceReload: true }),
  valuation: managedRead(CHANNELS.valuation, { forceReload: true }),
  money: managedRead(CHANNELS.money, { forceReload: true, progressive: true }),
  economic: managedRead(CHANNELS.economic, { forceReload: true, progressive: true }),
  institutionActivity: managedRead(CHANNELS.institutionActivity, { forceReload: true }),
  institutionTickerActivity: managedRead(CHANNELS.institutionTickerActivity, { forceReload: true }),
  ipoUpcoming: managedRead(CHANNELS.ipoUpcoming, { forceReload: true }),
  ipoCompleted: managedRead(CHANNELS.ipoCompleted, { forceReload: true }),
  polymarket: managedRead(CHANNELS.polymarket, { forceReload: true }),
  politicsPage: managedRead(CHANNELS.politicsPage, { forceReload: true }),
  politicsExport: managedRead(CHANNELS.politicsExport),
  tickerSearch: managedRead(CHANNELS.tickerSearch, { forceReload: true }),
  stocks: managedRead(CHANNELS.stocks, { forceReload: true, progressive: true }),
  discoveryUniverse: managedRead(CHANNELS.discoveryUniverse, { request: 'none' }),
  discovery: managedRead(CHANNELS.discovery),
  optionsChain: managedRead(CHANNELS.optionsChain, { forceReload: true }),
  optionsExpirations: managedRead(CHANNELS.optionsExpirations, { forceReload: true }),
  projections: managedRead(CHANNELS.projections, { forceReload: true, progressive: true }),
  backtest: managedRead(CHANNELS.backtest, { forceReload: true }),
  algos: managedRead(CHANNELS.algos, { forceReload: true }),
  quantScan: managedRead(CHANNELS.quantScan, { ownScanInMcp: true }),
  quantPair: managedRead(CHANNELS.quantPair, { forceReload: true }),
  youtube: managedRead(CHANNELS.youtube, { forceReload: true }),
  youtubeThumbnail: managedRead(CHANNELS.youtubeThumbnail),
} as const satisfies Record<string, ServiceOperationSpec>

export type ServiceOperationName = keyof typeof SERVICE_OPERATIONS

/** A way of reaching the operations. Each one offers the operations its catalog flag allows. */
export type ServiceTransport = keyof ServiceOperationSpec['transports']

// Compile-time guards: every catalog entry must agree with DesktopApi method names and arities.
type _AssertServiceOperationsOnDesktopApi = ServiceOperationName extends keyof DesktopApi ? true : never
const _assertServiceOperationsOnDesktopApi: _AssertServiceOperationsOnDesktopApi = true
void _assertServiceOperationsOnDesktopApi

type ApiFn<K extends keyof DesktopApi> = Extract<NonNullable<DesktopApi[K]>, (...args: never[]) => unknown>
type ExpectedRequestArity<K extends ServiceOperationName> =
  Parameters<ApiFn<K>> extends []
    ? 'none'
    : [] extends Parameters<ApiFn<K>>
      ? 'optional'
      : 'required'
type _AssertServiceRequestArities = {
  [K in ServiceOperationName]: typeof SERVICE_OPERATIONS[K]['request'] extends ExpectedRequestArity<K> ? true : never
}[ServiceOperationName]
const _assertServiceRequestArities: _AssertServiceRequestArities = true
void _assertServiceRequestArities

export const SERVICE_OPERATION_NAMES = Object.keys(SERVICE_OPERATIONS) as ServiceOperationName[]

export const OPERATION_CHANNELS: Readonly<Record<ServiceOperationName, string>> = Object.fromEntries(
  SERVICE_OPERATION_NAMES.map(name => [name, SERVICE_OPERATIONS[name].channel]),
) as Record<ServiceOperationName, string>

export const CHANNEL_TO_OPERATION: ReadonlyMap<string, ServiceOperationName> = new Map(
  SERVICE_OPERATION_NAMES.map(name => [SERVICE_OPERATIONS[name].channel, name]),
)

const operationSpecs: Readonly<Record<ServiceOperationName, ServiceOperationSpec>> = SERVICE_OPERATIONS

export const FORCE_RELOAD_OPERATIONS: ReadonlySet<string> = new Set(
  SERVICE_OPERATION_NAMES.filter(name => operationSpecs[name].forceReload),
)

export const PROGRESSIVE_OPERATIONS: ReadonlySet<string> = new Set(
  SERVICE_OPERATION_NAMES.filter(name => operationSpecs[name].progressive),
)

export const MCP_SERVICE_OPERATIONS: readonly ServiceOperationName[] = SERVICE_OPERATION_NAMES.filter(
  name => SERVICE_OPERATIONS[name].transports.mcp,
)

export const MOBILE_SERVICE_OPERATIONS: readonly ServiceOperationName[] = SERVICE_OPERATION_NAMES.filter(
  name => SERVICE_OPERATIONS[name].transports.mobile,
)

export const SAVED_DATA_MUTATION_DOMAINS = {
  mutateArticles: 'articles',
  mutatePortfolio: 'portfolio',
  mutateCards: 'cards',
  mutatePersonalFinance: 'personalFinance',
  mutateSettings: 'settings',
} as const satisfies Partial<Record<ServiceOperationName, SavedDataDomain>>

export const HEADLESS_SERVICE_OPERATIONS: readonly ServiceOperationName[] = SERVICE_OPERATION_NAMES.filter(
  name => SERVICE_OPERATIONS[name].transports.headless,
)

/** What a successful edit changes. The saved-backup time in settings moves with every edit. */
export function changedDomains(edited: SavedDataDomain): SavedDataDomain[] {
  return edited === 'settings' ? ['settings'] : [edited, 'settings']
}

/** Desktop shell and host invoke methods outside the managed service catalog. */
export const SHELL_INVOKE_CHANNELS = {
  checkForUpdates: { channel: CHANNELS.checkForUpdates, arity: 0 },
  appUpdateStatus: { channel: CHANNELS.appUpdateStatus, arity: 0 },
  restartToUpdate: { channel: CHANNELS.restartToUpdate, arity: 0 },
  cloudSyncStatus: { channel: CHANNELS.cloudSyncStatus, arity: 0 },
  cloudSyncCommand: { channel: CHANNELS.cloudSyncCommand, arity: 1 },
  mobileAccessStatus: { channel: CHANNELS.mobileAccessStatus, arity: 0 },
  configureMobileAccess: { channel: CHANNELS.configureMobileAccess, arity: 1 },
  launchMobileWindow: { channel: CHANNELS.launchMobileWindow, arity: 1 },
  launchOnStartupStatus: { channel: CHANNELS.launchOnStartupStatus, arity: 0 },
  configureLaunchOnStartup: { channel: CHANNELS.configureLaunchOnStartup, arity: 1 },
  localAgentStatus: { channel: CHANNELS.localAgentStatus, arity: 0 },
  configureLocalAgent: { channel: CHANNELS.configureLocalAgent, arity: 1 },
  searchLocalModels: { channel: CHANNELS.searchLocalModels, arity: 1 },
  idleModeStatus: { channel: CHANNELS.idleModeStatus, arity: 0 },
  configureIdleMode: { channel: CHANNELS.configureIdleMode, arity: 1 },
  idleActivity: { channel: CHANNELS.idleActivity, arity: 0 },
  diagnosticLogs: { channel: 'diagnostics:read', arity: 0 },
  diagnosticLogAction: { channel: 'diagnostics:action', arity: 1 },
  diagnosticsInitial: { channel: 'diagnostics:initial', arity: 0 },
  setEquityQuoteVisibility: { channel: CHANNELS.equityQuoteVisibility, arity: 1 },
  browserControl: { channel: CHANNELS.browserControl, arity: 1 },
  browserViewport: { channel: CHANNELS.browserViewport, arity: 1 },
  agentsStatus: { channel: CHANNELS.agentsStatus, arity: 0 },
  notificationsStatus: { channel: CHANNELS.notificationsStatus, arity: 0 },
  notificationsCommand: { channel: CHANNELS.notificationsCommand, arity: 1 },
  agentsCommand: { channel: CHANNELS.agentsCommand, arity: 1 },
  agentsImage: { channel: CHANNELS.agentsImage, arity: 1 },
  mcpStatus: { channel: CHANNELS.mcpStatus, arity: 0 },
  configureMcp: { channel: CHANNELS.configureMcp, arity: 1 },
  testMcpConnection: { channel: CHANNELS.testMcpConnection, arity: 0 },
  cancelMcpCall: { channel: CHANNELS.cancelMcpCall, arity: 1 },
  screenshotReady: { channel: CHANNELS.screenshotReady, arity: 1 },
  verifyStoredData: { channel: CHANNELS.verifyStoredData, arity: 1 },
  youtubePlayer: { channel: CHANNELS.youtubePlayer, arity: 1 },
  maintenance: { channel: CHANNELS.maintenance, arity: 1 },
  openExternal: { channel: CHANNELS.openExternal, arity: 1 },
  saveText: { channel: CHANNELS.saveText, arity: 2 },
  exportArticlesPdf: { channel: CHANNELS.exportArticlesPdf, arity: 1 },
  writeClipboard: { channel: CHANNELS.writeClipboard, arity: 1 },
  windowControl: { channel: CHANNELS.windowControl, arity: 1 },
  openChartWindow: { channel: CHANNELS.openChartWindow, arity: 1 },
} as const satisfies Record<string, { channel: string; arity: 0 | 1 | 2 }>

/** Desktop IPC event subscriptions exposed on DesktopApi. */
export const EVENT_SUBSCRIPTIONS = {
  onAppUpdateChanged: { channel: CHANNELS.appUpdateChanged, withPayload: true },
  onOpenDiagnostics: { channel: 'diagnostics:open', withPayload: false },
  onEquityMarketChanged: { channel: CHANNELS.equityMarketChanged, withPayload: true },
  onLiveStatusChanged: { channel: CHANNELS.liveStatusChanged, withPayload: true },
  onNotificationClicked: { channel: CHANNELS.notificationClicked, withPayload: false },
  onScreenshotRequested: { channel: CHANNELS.screenshotRequested, withPayload: true },
  onSavedDataChanged: { channel: CHANNELS.savedDataChanged, withPayload: true },
  onYouTubePlayerAction: { channel: CHANNELS.youtubePlayerAction, withPayload: true },
  onPortfolioChanged: { channel: CHANNELS.portfolioChanged, withPayload: false },
  onIdleModeChanged: { channel: CHANNELS.idleModeChanged, withPayload: true },
  onLocalAgentChanged: { channel: CHANNELS.localAgentChanged, withPayload: false },
} as const satisfies Record<string, { channel: string; withPayload: boolean }>

type ShellInvokeName = keyof typeof SHELL_INVOKE_CHANNELS
type EventSubscriptionName = keyof typeof EVENT_SUBSCRIPTIONS

type _AssertShellChannelsOnDesktopApi = ShellInvokeName extends keyof DesktopApi ? true : never
const _assertShellChannelsOnDesktopApi: _AssertShellChannelsOnDesktopApi = true
void _assertShellChannelsOnDesktopApi

type _AssertShellArities = {
  [K in ShellInvokeName]: Parameters<ApiFn<K>>['length'] extends typeof SHELL_INVOKE_CHANNELS[K]['arity'] ? true : never
}[ShellInvokeName]
const _assertShellArities: _AssertShellArities = true
void _assertShellArities

type _AssertEventsOnDesktopApi = EventSubscriptionName extends keyof DesktopApi ? true : never
const _assertEventsOnDesktopApi: _AssertEventsOnDesktopApi = true
void _assertEventsOnDesktopApi

type ListenerHasPayload<K extends EventSubscriptionName> =
  Parameters<ApiFn<K>>[0] extends (...args: infer ListenerArgs) => unknown
    ? ListenerArgs extends [] ? false : true
    : never
type _AssertEventPayloads = {
  [K in EventSubscriptionName]: typeof EVENT_SUBSCRIPTIONS[K]['withPayload'] extends ListenerHasPayload<K> ? true : never
}[EventSubscriptionName]
const _assertEventPayloads: _AssertEventPayloads = true
void _assertEventPayloads
