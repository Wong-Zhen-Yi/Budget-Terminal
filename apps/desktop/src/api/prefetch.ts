import { useCallback, useEffect, useRef, useState } from 'react'
import { hashKey, useIsRestoring, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { CARD_INTERVALS, MACRO_SYMBOLS, type AppSettings, type PortfolioPayload } from '@shared/contract'
import type { Envelope, NewsThumbnailPayload } from '@shared/contract'
import { startupPages } from '@shared/navigation'
import { startupPageOrder } from '@shared/startupLoading'
import { SP500_PARTS } from '@shared/sp500'
import { pickDiscoverySymbol } from '@shared/discovery'
import { normalizeBacktestPageSettings } from '@shared/backtest'
import { buildCardModels } from '@shared/cards'
import { calendarToday, earningsDateRange } from '@shared/calendar'
import { cryptoChartRequest } from '@shared/cryptoWorkspace'
import { DEFEATBETA_SECTIONS } from '@shared/defeatbetaTerminal'
import { portfolioMarketInputs } from '@shared/portfolioDependencies'
import { isMobileTerminal, mobileTelegram } from '@/mobile/client'
import { mobileTelegramKey } from '@/mobile/MobileShell'
import { useCalendarPage } from '@/stores/calendar'
import { useDataHealth } from '@/stores/dataHealth'
import { useFundamentalsStore } from '@/stores/fundamentals'
import { useInstitutionsPage } from '@/stores/institutions'
import { useIpoPage } from '@/stores/ipo'
import { useOptionsPage } from '@/stores/options'
import { warmAgentWorkspace } from './agentsQueries'
import { appUpdateQuery } from './appUpdateQueries'
import { browserKey, loadBrowser } from './browserQueries'
import { macroCalendarRequest } from './calendarQueries'
import { api } from './client'
import { isDesktopIdleNow, onDesktopWake } from './idleMode'
import { initialNewsImages, initialYouTubeVideos, newsQuoteTickers } from './initialContent'
import { institutionDossierSymbol } from './institutionQueries'
import { notificationsKey, loadNotifications } from './notificationsQueries'
import { markReloadQuery } from './pageProgress'
import { pageQueryKeys } from './pageQueryScope'
import { warmPolymarket } from './polymarketQueries'
import { loadPortfolioChart, portfolioChartTargets } from './portfolioCharts'
import { createProgressReporter } from './progressReporter'
import { usePortfolio } from './queries'
import { completeStartupRegistration, releaseStartupQueries } from './queryMemory'
import { queryFreshness } from './queryPersistence'
import { reads, type Read } from './reads'
import { FX_REFRESH_MS, PAGE_REFRESH_INTERVAL_MS } from './refreshRates'
import { errorMessage } from './snapshotHealth'
import { recordStartupSnapshot } from './startupHealth'
import { readStartupInputs, subscribeStartupInputs } from './startupInputs'
import { createStartupScheduler, type ReloadPages, type StartupTask } from './startupScheduler'
import { upDownTargetBatches } from './upDownTargets'
import { assertStartupReady, StartupLoadError, warmQuery, warmRead, warmReadSnapshot, warmStartupQuery, type StartupSnapshotObserver } from './warmQueue'

/**
 * Load every implemented page's automatic initial data when the app opens.
 *
 * Most tasks prepare a read from the shared catalogue (reads.ts), the same one the page
 * observes, so a warmed page mounts onto prepared data. Pages with manual local state also
 * read the startup snapshot when first opened.
 *
 * Every task starts together. After the first launch, observed page durations
 * order background provider requests from fastest to slowest. Provider
 * requests still pass through the shared rate gate in its background lane, so
 * parallel pages share one request budget and yield to foreground requests.
 *
 * One scheduler runs per renderer session and reconciles changed page inputs.
 */

interface WarmTask {
  tab: string
  label: string
  /** What the task asks for, when that can change: its read's key plus anything else it uses. */
  inputs?: unknown
  run: (client: QueryClient, backgroundOrder?: number, onSnapshot?: StartupSnapshotObserver) => Promise<unknown>
  refresh?: StartupTask['refresh']
  refreshIntervalMs?: number
}

interface PlannedWarmTask extends Omit<WarmTask, 'inputs'> {
  id: string
}

export interface WarmProgress {
  active: boolean
  done: number
  total: number
  label: string
  failed: number
  degraded: number
  retry?: (page?: string) => void
}

/** The four different holding sets the pages ask for, from one document. */
function holdingsOf(payload: PortfolioPayload | undefined): {
  active: string[]
  every: string[]
  editable: string[]
  main: string[]
  upDown: string[]
} {
  const portfolios = payload?.portfolios ?? []
  const active = portfolios.find((entry) => entry.id === payload?.activeId) ?? portfolios[0] ?? null
  const main =
    portfolios.find((entry) => entry.id === payload?.mainId) ??
    portfolios.find((entry) => !entry.readOnly) ??
    null
  // `_get_fetch_tickers`: News fetches for every portfolio, not just the active one.
  const every = [
    ...new Set(portfolios.flatMap((entry) => entry.tickers.map((ticker) => ticker.toUpperCase()))),
  ]
  // Personal Finance skips the Combined aggregate, which would double every silo.
  const editable = [
    ...new Set(portfolios.filter((entry) => !entry.readOnly).flatMap((entry) => entry.tickers)),
  ]
  const upDown = active?.tickers.filter((ticker) => {
    const holding = active.holdings[ticker]
    return holding && holding.shares > 0 && holding.includeInWeight
  }) ?? []
  return { active: active?.tickers ?? [], every, editable, main: main?.tickers ?? [], upDown }
}

/** One read to prepare for a page, under the key and lifetime that page observes. */
function warm<T>(tab: string, label: string, read: Read<T>, options: Pick<WarmTask, 'refresh' | 'refreshIntervalMs'> = {}): WarmTask {
  return { tab, label, ...options, inputs: read.queryKey,
    run: (client, backgroundOrder, onSnapshot) => warmRead(client, read, backgroundOrder, onSnapshot) }
}

/** Report a batch's worst failure: one that is not merely incomplete data, if there is one. */
function throwBatchFailure(outcomes: PromiseSettledResult<unknown>[]): void {
  const failure = outcomes.find(entry => entry.status === 'rejected' && !(entry.reason instanceof StartupLoadError && entry.reason.state === 'degraded'))
    ?? outcomes.find(entry => entry.status === 'rejected')
  if (failure?.status === 'rejected') throw failure.reason
}

export function buildTasks(
  payload: PortfolioPayload | undefined,
  settings: AppSettings | undefined,
  symbols: { stocks: string; fundamentals: string },
  calendar: { year: number; month: number; earningsYear: number; ipoYear: number },
): PlannedWarmTask[] {
  const { active, every, editable, main, upDown } = holdingsOf(payload)
  const inputs = readStartupInputs()
  const tasks: WarmTask[] = [
    warm('settings', 'Cloud connection status', reads.cloudSyncStatus(), { refresh: false }),
    warm('settings', 'Market provider configuration', reads.marketApiKeys(), { refresh: false }),
    warm('settings', 'Cache diagnostics', reads.cacheStatus(), { refresh: false }),
    warm('settings', 'Runtime diagnostics', reads.appMetrics(), { refresh: false }),
    warm('settings', 'Provider diagnostics', reads.apiUsage(), { refresh: false }),
    warm('settings', 'Launch on startup status', reads.launchOnStartup(), { refresh: false }),
    warm('settings', 'Local agent setup', reads.localAgent(), { refresh: false }),
    warm('settings', 'Idle mode status', reads.idleMode(), { refresh: false }),
    { tab: 'settings', label: 'Update status', refresh: false,
      run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, appUpdateQuery(client), onSnapshot) },
    warm('settings', 'MCP diagnostics', reads.mcpStatus(), { refresh: false }),
    { tab: 'browser', label: 'Browser Chromium session',
      run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, { queryKey: browserKey, queryFn: loadBrowser, staleTime: Infinity }, onSnapshot) },
    { tab: 'agents', label: 'Agents workspace',
      run: (client, backgroundOrder, onSnapshot) => warmAgentWorkspace(client, backgroundOrder, onSnapshot) },
    { tab: 'notifications', label: 'Notification inbox',
      run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, { queryKey: notificationsKey, queryFn: loadNotifications, staleTime: Infinity }, onSnapshot) },
    warm('articles', 'Articles library', reads.articles()),
  ]
  for (const symbol of inputs.scorecard) tasks.push(warm('scorecard', `Scorecard ${symbol}`, reads.scorecardCompany(symbol)))
  for (const section of DEFEATBETA_SECTIONS) tasks.push(warm('defeatbeta', `DefeatBeta ${section}`, reads.defeatbetaTerminal(inputs.defeatbeta, section)))

  const { dashboard } = inputs
  for (const { symbol, label } of MACRO_SYMBOLS) tasks.push(warm('dashboard', `${label} sparkline`, reads.chart(symbol, '1 Day')))
  if (dashboard.symbol) tasks.push(
    warm('dashboard', 'Dashboard chart', reads.chart(dashboard.symbol, dashboard.timeframe)),
    warm('dashboard', 'Dashboard options', reads.options(dashboard.symbol)),
  )

  const dashboardBook = payload?.portfolios.find((entry) => entry.id === (dashboard.portfolioId ?? payload.activeId))
    ?? payload?.portfolios[0]
  const dashboardTickers = dashboardBook?.tickers ?? []
  // The macro bar has quotes even when the saved holdings book is empty.
  if (!dashboardTickers.length) tasks.push(warm('dashboard', 'Macro quotes', reads.quotes([])))
  if (dashboardTickers.length && dashboardTickers.join(',') !== active.join(',')) tasks.push(
    warm('dashboard', 'Dashboard holdings', reads.quotes(dashboardTickers)),
    warm('dashboard', 'Dashboard targets', reads.targets(dashboardTickers)),
    warm('dashboard', 'Dashboard news', reads.news(dashboardTickers)),
  )

  // Dashboard and Portfolio share the quote call for the active book.
  if (active.length) tasks.push(
    warm('dashboard', 'Quotes', reads.quotes(active)),
    warm('dashboard', 'Targets', reads.targets(active)),
    warm('dashboard', 'Dashboard news', reads.news(active)),
    warm('portfolio', 'Portfolio fundamentals', reads.fundamentals(active)),
  )

  if (main.length) tasks.push(warm('backtest', 'Backtest quotes', reads.backtestQuotes(main)))

  // Warm Dip Finder's default month return even before its Portfolio subtab is opened.
  if (upDown.length) tasks.push(warm('portfolio', 'Portfolio Dip Finder', reads.returns(upDown, '1mo')))

  const selectedBook = payload?.portfolios.find((entry) => entry.id === payload.activeId)
    ?? payload?.portfolios[0]
  const optionPositions = (selectedBook?.options ?? []).filter((option) => option.ticker).map((option) => ({
    rowId: option.rowId, ticker: option.ticker, expiry: option.expiry,
    strike: option.strike, strategy: option.strategy,
  }))
  const financeOptionPositions = (payload?.portfolios ?? []).filter(entry => !entry.readOnly).flatMap(entry =>
    (entry.options ?? []).map(option => ({
      rowId: `${entry.id}:${option.rowId}`, ticker: option.ticker, expiry: option.expiry,
      strike: option.strike, strategy: option.strategy,
    })),
  )
  if (optionPositions.length) tasks.push(warm('portfolio', 'Portfolio options', reads.optionQuotes(optionPositions)))
  if (financeOptionPositions.length) tasks.push(warm('personal-finance', 'Personal Finance option marks', reads.optionQuotes(financeOptionPositions)))

  tasks.push(warm('cards', 'Cards', reads.cards()), {
    // Card performance uses the same model signature as the page's interval queries.
    tab: 'cards', label: 'Card performance',
    inputs: payload && portfolioMarketInputs(payload),
    run: async (client, backgroundOrder, onSnapshot) => {
      const cards = await warmRead(client, reads.cards(), backgroundOrder, onSnapshot)
      const models = buildCardModels(cards.data, payload?.portfolios ?? [])
      if (!models.length) return
      throwBatchFailure(await Promise.allSettled(CARD_INTERVALS.map(interval => warmRead(client, reads.cardsPerformance({
        interval,
        cards: models.map(({ id, symbols, weighting, weights, shares, cashBalance }) => ({
          id, symbols, weighting, weights, shares, cashBalance,
        })),
      }), backgroundOrder, onSnapshot))))
    },
  })

  tasks.push(
    warm('personal-finance', 'Personal Finance', reads.personalFinance()),
    warm('personal-finance', 'FX rate', reads.fx(), { refreshIntervalMs: FX_REFRESH_MS }),
  )
  if (editable.length) tasks.push(warm('personal-finance', 'Brokerage quotes', reads.quotes(editable)))

  tasks.push(
    warm('global', 'Global markets', reads.globalMarkets()),
    warm('pre-market', 'Pre-Market', reads.preMarket()),
  )

  const upDownRead = reads.upDown({ source: inputs.upDown.source, interval: inputs.upDown.interval,
    symbols: inputs.upDown.source === 'portfolio' ? upDown : inputs.upDown.customSymbols })
  tasks.push({
    tab: 'up-down', label: 'Up/Down', inputs: upDownRead.queryKey,
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmReadSnapshot(client, upDownRead, backgroundOrder, onSnapshot)
      throwBatchFailure(await Promise.allSettled(upDownTargetBatches(result.data.rows).map(tickers =>
        warmRead(client, reads.upDownTargets(tickers), backgroundOrder, onSnapshot))))
      assertStartupReady(result)
      return result
    },
  })

  // The Earnings sub-tab opens on the whole current year.
  const { startDate, endDate, rangeKey } = earningsDateRange('year', calendar.earningsYear, calendarToday('local'))
  tasks.push(
    warm('calendar', 'Calendar month', reads.calendarMonth({ tickers: main, year: calendar.year, month: calendar.month })),
    { tab: 'polymarket', label: 'Polymarket public data',
      run: (client, backgroundOrder, onSnapshot) => warmPolymarket(client, onSnapshot, backgroundOrder) },
    warm('politics', 'Politics', reads.politicsPage(1)),
    warm('calendar', 'Earnings calendar', reads.earningsCalendar({ startDate, endDate, rangeKey })),
    warm('money', 'Money', reads.money()),
    // The slowest load in the app cold — five government hosts, about 45s — and the one
    // with the most to gain: its six-hour disk cache means most warm-ups are nearly free.
    warm('economic', 'Economic', reads.economic()),
    // Share the economic query while tracking Macro readiness independently, even when hidden.
    warm('macro', 'Macro', reads.economic()),
    warm('macro', 'US release schedule', reads.calendarMonth(macroCalendarRequest())),
    // Two feeds, two keys, exactly as the page asks for them: a failed upcoming scrape must
    // not evict the completed rows.
    warm('ipo', 'Upcoming IPOs', reads.ipoUpcoming()),
    warm('ipo', 'Completed IPOs', reads.ipoCompleted(calendar.ipoYear)),
    {
      // The empty quarter is the latest one, which is what the page opens on. The dossier
      // follows the saved symbol, else the quarter's most-traded stock, exactly as the page does.
      tab: 'institutions', label: 'Institutions',
      run: async (client, backgroundOrder, onSnapshot) => {
        const activity = await warmRead(client, reads.institutionActivity(''), backgroundOrder, onSnapshot)
        const symbol = institutionDossierSymbol(useInstitutionsPage.getState().symbol, activity.data)
        if (symbol) await warmRead(client, reads.institutionTickerActivity(symbol), backgroundOrder, onSnapshot)
      },
    },
  )

  if (symbols.stocks) tasks.push(warm('stocks', `Stocks ${symbols.stocks}`, reads.stocks(symbols.stocks)))
  if (symbols.fundamentals) tasks.push(warm('fundamentals', `Fundamentals ${symbols.fundamentals}`, reads.fundamentalsPage(symbols.fundamentals)))
  else tasks.push({ tab: 'fundamentals', label: 'Fundamentals selection screen', refresh: false, run: async () => undefined })

  const newsRead = reads.newsPage(every)
  tasks.push(
    // The EIA weekly grid and the OPEC archive are long-cached in main and the dated futures
    // strip is thirteen paced requests, so warming this page is what keeps a first visit from
    // paying for all of it at once.
    warm('oil', 'Oil fundamentals', reads.oil()),
    warm('memory', 'Memory prices per GB', reads.memoryPrices()),
    warm('news-lite', 'News', newsRead),
  )
  if (every.length) tasks.push({
    tab: 'news', label: 'News', inputs: [newsRead.queryKey, inputs.news],
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmReadSnapshot(client, newsRead, backgroundOrder, onSnapshot)
      const tickers = newsQuoteTickers(result.data.articles)
      const { showImages, filter, sort } = inputs.news
      const images: Array<Promise<Envelope<NewsThumbnailPayload>>> = []
      // Quote badges are optional article metadata. Warm them and report their
      // coverage in Settings independently of the article feed.
      const quotes = tickers.length
        ? warmReadSnapshot(client, reads.quotes(tickers), backgroundOrder, onSnapshot).catch(() => undefined) : undefined
      if (showImages) for (const url of initialNewsImages(result.data.articles, filter, sort)) {
        // Prepare optional images without letting a publisher denial overwrite
        // article-feed readiness. Image envelopes retain their own diagnostics.
        const assetObserver = Object.assign(() => {}, { owner: onSnapshot?.owner, force: onSnapshot?.force, reloaded: onSnapshot?.reloaded })
        images.push(warmReadSnapshot(client, reads.newsThumbnail(url), backgroundOrder, assetObserver))
      }
      const [, imageOutcomes] = await Promise.all([quotes, Promise.allSettled(images)])
      const imageErrors = imageOutcomes.flatMap(outcome => outcome.status === 'rejected'
        ? ['Image request could not complete.'] : outcome.value.errors.map(error => error.reason))
      useDataHealth.getState().record('news', [{ label: 'News images', loading: false, freshnessMs: 30 * 60_000,
        envelope: { data: null, errors: [...new Set(imageErrors)].map(reason => ({ source: 'news image', operation: 'thumbnail', reason })),
          meta: { source: 'news images', fetchedAt: Date.now(), freshness: imageErrors.length ? 'partial' : 'fresh',
            ...(imageErrors.length ? { failureReason: `${imageErrors.length} image issue(s); article feeds are tracked separately.` } : {}) } },
      }])
      assertStartupReady(result)
      return result
    },
  })

  tasks.push(
    warm('forex', 'Forex quotes', reads.forexQuotes()),
    warm('forex', 'Forex history', reads.forexHistory('EUR/USD', '1M')),
    warm('forex', 'Forex news', reads.forexNews('EUR/USD')),
    warm('crypto', 'Crypto perpetual chart', reads.chartsHistory(cryptoChartRequest(inputs.crypto.symbol, inputs.crypto.interval))),
    // Warm every Crypto stage, including Hyperliquid, before the page is visited.
    // The versioned key ensures old snapshots cannot skip the newly added stage.
    warm('crypto', 'Crypto', reads.crypto()),
  )

  // Warm the directory and the default/restored fund even before the ETF page is visited.
  // Basket quoting remains a user-triggered analysis, not initial page data.
  const etfTicker = inputs.etf || 'SPY'
  tasks.push(
    warm('etf', 'ETF fund directory', reads.etfAum()),
    warm('etf', `ETF ${etfTicker} holdings`, reads.etfHoldings(etfTicker)),
    warm('googl', 'GOOGL company dashboard', reads.googl()),
    warm('nvda', 'NVDA demand and earnings', reads.nvda()),
    warm('anthropic', 'Anthropic public research & update checks', reads.anthropic()),
    warm('amzn', 'AMZN company dashboard', reads.amzn()),
    warm('mu', 'MU company dashboard', reads.mu()),
    warm('avgo', 'AVGO company dashboard', reads.avgo()),
    warm('semiconductors', 'Semiconductor supply chain', reads.semiconductors()),
    warm('homebuilders', 'Homebuilding stocks', reads.homebuilders()),
    warm('vst', 'VST company dashboard', reads.vst()),
    warm('sofi', 'SOFI company dashboard', reads.sofi()),
    warm('hims', 'HIMS company dashboard', reads.hims()),
    warm('hood', 'HOOD company dashboard', reads.hood()),
    warm('pltr', 'PLTR market, chart and news', reads.stocks('PLTR'), { refreshIntervalMs: 60 * 60_000 }),
    warm('pltr', 'PLTR financials and filings', reads.fundamentalsPage('PLTR')),
    // One CoinGecko call, two SEC calls behind their own disk cache and three Yahoo quotes.
    warm('bmnr', 'BMNR treasury', reads.bmnr()),
    // Public WGC and USGS documents are long-cached in main; the two Yahoo proxy quotes
    // are the only fast-moving part of this fundamentals page.
    warm('gold', 'Gold fundamentals', reads.gold()),
  )

  // The same holdings set the News lane uses — the page unions every portfolio's tickers.
  const youtubeRead = reads.youtube(every)
  if (every.length) tasks.push({
    tab: 'youtube', label: 'YouTube', inputs: [youtubeRead.queryKey, settings?.youtubePage],
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmReadSnapshot(client, youtubeRead, backgroundOrder, onSnapshot)
      const images = await Promise.allSettled(initialYouTubeVideos(result.data.items, settings?.youtubePage)
        .map(video => warmRead(client, reads.youtubeThumbnail(video), backgroundOrder, onSnapshot)))
      assertStartupReady(result)
      const failures = images.filter(image => image.status === 'rejected')
      if (failures.length) throw new StartupLoadError(
        failures.length + ' video thumbnail(s) could not load: ' + errorMessage(failures[0].reason), 'degraded',
      )
      return result
    },
  })

  tasks.push(
    // The default index only. Warming the other two would triple the cost for maps nobody
    // has asked to see, and the per-index cache makes switching to one free on the second
    // visit anyway.
    warm('heatmap', 'Heatmap', reads.heatmap('SPY')),
    // A costly twelve-page screen plus a hundred daily charts, sharing the Yahoo gate.
    warm('trading-volumes', 'Trading Volumes', reads.tradingVolumes()),
  )

  // Lite reports readiness for the dashboard reads it shares. The global holdings
  // chart warm-up below already prepares the other holding tickers for both layouts.
  tasks.push(...tasks.filter(task => task.tab === 'dashboard').map(task => ({ ...task, tab: 'dashboard-lite' })))

  const { charts } = inputs
  for (const target of portfolioChartTargets(payload, {
    timeframe: dashboard.timeframe, interval: charts.interval, range: charts.range, multiInterval: charts.multiInterval,
  })) tasks.push({
    tab: target.tab, label: target.label, inputs: target.queryKey,
    refresh: 'until-ready', // PortfolioChartsStatus owns healthy chart refreshes.
    run: async (client, backgroundOrder, onSnapshot) => {
      // The always-mounted holding observers own retention, so removing a
      // holding or changing views can release these queries normally.
      const result = await warmQuery(client, {
        queryKey: target.queryKey, queryFn: () => loadPortfolioChart(target, backgroundOrder),
        staleTime: queryFreshness(target.queryKey),
      }, 1_800_000)
      onSnapshot?.(target.queryKey, result)
      assertStartupReady(result)
      return result
    },
  })
  tasks.push(warm('charts', 'Charts', reads.chartsHistory(charts)))

  const { valuation, projections, options } = inputs
  if (valuation.ticker) tasks.push(warm('valuation', 'Valuation', reads.valuation(valuation.ticker, valuation.customPeers)))
  if (projections.symbol) tasks.push(warm('projections', 'Projections', reads.projections(projections.symbol, projections.timeframe)))
  if (options.loaded && options.symbol) tasks.push(
    warm('options', 'Options expirations', reads.optionsExpirations(options.symbol)),
    warm('options', 'Options chain', reads.optionsChain(options.symbol, options.expiry)),
  )
  else tasks.push({ tab: 'options', label: 'Options selection screen', refresh: false, run: async () => undefined })

  tasks.push(
    warm('bitcoin', 'Bitcoin', reads.bitcoin()),
    warm('eth', 'Ethereum market and network', reads.eth()),
    warm('algos', 'Algos', reads.algos(inputs.algos)),
    warm('quant', 'Quant', reads.quantLatest()),
    warm('technical-screen', 'Technical Indicators', reads.technicalScan()),
    ...SP500_PARTS.map(part => warm(part === 'incorporation' ? 'sp500-map' : 'sp500', `S&P500 ${part}`, reads.sp500(part))),
    warm('sp500', 'S&P500 breadth status', reads.sp500Breadth()),
    {
      tab: 'market-cap', label: 'Market Cap',
      run: async (client, backgroundOrder, onSnapshot) => {
        const result = await warmRead(client, reads.marketCap('all'), backgroundOrder, onSnapshot)
        const tickers = result.data.rows.map((row) => row.ticker)
        if (tickers.length) await warmRead(client, reads.marketCapSales(tickers), backgroundOrder, onSnapshot)
      },
    },
    warm('price', 'Price', reads.priceScreen({ minimumPrice: 100, maximumPrice: 200 })),
    {
      tab: 'stock-discovery', label: 'Discovery',
      run: async (client, backgroundOrder, onSnapshot) => {
        const universe = await warmRead(client, reads.discoveryUniverse(), backgroundOrder, onSnapshot)
        const symbol = pickDiscoverySymbol(universe.data.symbols, [])
        if (!symbol) throw new Error('The stock directory is empty.')
        await warmRead(client, reads.discoveryStartup(symbol), backgroundOrder, onSnapshot)
      },
    },
  )

  const { rows, compareSymbol, interval, range } = normalizeBacktestPageSettings(settings?.backtestPage)
  if (rows.some((row) => row.symbol && row.weight > 0)) {
    tasks.push(warm('backtest', 'Backtest', reads.backtest({ rows, compareSymbol, interval, range })))
  }

  // Dashboard 2 uses the warmed portfolio holdings and quotes, plus the shared Agents task.
  const dashboard2Labels = new Set(['Quotes', 'Dashboard holdings'])
  tasks.push(...tasks.filter((task) => task.tab === 'agents' ||
    (task.tab === 'dashboard' && dashboard2Labels.has(task.label)))
    .map((task) => ({ ...task, tab: 'dashboard-2' })))
  const plan = typeof document !== 'undefined' && isMobileTerminal() ? tasks.flatMap((task): WarmTask[] => {
    if (task.tab === 'settings' || task.tab === 'browser') return []
    if (task.label === 'Agents workspace') return [{ tab: task.tab, label: 'Telegram availability', refresh: false,
      run: (client) => client.fetchQuery({ queryKey: mobileTelegramKey, queryFn: () => mobileTelegram(), staleTime: 60_000 }),
    }]
    return [task]
  }) : tasks
  // A task keeps its identity, and its in-flight work, while what it asks for is unchanged.
  const occurrences = new Map<string, number>()
  return plan.map(({ inputs: requested, ...task }) => {
    const identity = JSON.stringify([task.tab, requested ?? task.label])
    const occurrence = occurrences.get(identity) ?? 0
    occurrences.set(identity, occurrence + 1)
    return { ...task,
      refresh: task.tab === 'backtest' ? false : task.refresh,
      refreshIntervalMs: task.refreshIntervalMs ?? PAGE_REFRESH_INTERVAL_MS[task.tab],
      id: occurrence ? `${identity}#${occurrence}` : identity,
    }
  })
}

export function useWarmPages(settings: AppSettings | undefined, settingsSettled: boolean, activeTab: string, recent: string[], settingsError?: unknown): WarmProgress & { reload: ReloadPages } {
  const queryClient = useQueryClient()
  const isRestoring = useIsRestoring()
  const portfolioQuery = usePortfolio()
  const payload = portfolioQuery.data?.data
  const portfolioError = portfolioQuery.error ?? (portfolioQuery.data?.meta.freshness === 'failed'
    ? portfolioQuery.data.meta.failureReason || 'Holdings could not load' : undefined)
  const [progress, setProgress] = useState<WarmProgress>({
    active: false, done: 0, total: 0, label: '', failed: 0, degraded: 0,
  })
  const inputs = useRef({ activeTab, recent, settings, payload, settingsError, portfolioError })
  inputs.current = { activeTab, recent, settings, payload, settingsError, portfolioError }
  const reconcile = useRef<(() => void) | undefined>(undefined)
  const reload = useRef<ReloadPages | undefined>(undefined)
  const retry = useRef<((page?: string) => void) | undefined>(undefined)
  const prioritize = useRef<((page: string) => void) | undefined>(undefined)

  // A failed local read must not prevent unrelated pages from starting. Keep the
  // scheduler alive through later edits, retries and navigation changes.
  const readyRef = useRef(false)
  readyRef.current ||= !isRestoring && settingsSettled && !portfolioQuery.isPending
  const ready = readyRef.current

  useEffect(() => {
    if (!ready) return
    let scheduler: ReturnType<typeof createStartupScheduler> | undefined
    let reporter: ReturnType<typeof createProgressReporter> | undefined
    let reconcileTimer: ReturnType<typeof setTimeout> | undefined
    let initialBacktestTasks: PlannedWarmTask[] | undefined
    const unsubscribers: Array<() => void> = []
    const timer = setTimeout(() => {
      // Calendar's persisted timezone selects its civil date. Initialize it before
      // planning keys, so first mount cannot move to another month/year.
      const calendar = useCalendarPage.getState()
      calendar.initialize(calendarToday(calendar.timezone))
      useIpoPage.getState().setCompletedYear(new Date().getFullYear())
      const current = inputs.current
      const pageOrder = startupPageOrder(
        startupPages(current.activeTab, current.settings?.favoriteTabs ?? [], current.recent),
        useDataHealth.getState().startupLoads,
      )
      const pageRanks = new Map(pageOrder.map((page, index) => [page, index]))
      prioritize.current = page => {
        // Already-queued fan-outs keep their original rank. Change the gate's
        // preferred rank instead of restarting requests when navigation changes.
        void api.startupPriority(pageRanks.get(page) ?? null).catch(() => {})
      }
      prioritize.current(inputs.current.activeTab)
      const idlePages = new Set(['options', 'news', 'youtube', 'valuation', 'backtest', 'stocks', 'fundamentals', 'projections'])
      reporter = createProgressReporter(() => {
        const snapshot = scheduler!.snapshot()
        const pages = Object.fromEntries(pageOrder.map(page => [page, snapshot.pages[page] ?? {
          state: idlePages.has(page) ? 'idle' as const : 'ready' as const,
          reason: idlePages.has(page) ? 'Awaiting configured inputs' : 'Local or shared initial state',
        }]))
        for (const [page, awaitingSelection] of [
          ['fundamentals', !useFundamentalsStore.getState().symbol],
          ['options', !useOptionsPage.getState().loaded || !useOptionsPage.getState().symbol],
        ] as const) {
          if (awaitingSelection && pages[page]?.state === 'ready') {
            pages[page] = { ...pages[page], reason: 'Selection screen prepared; awaiting ticker selection' }
          }
        }
        pages.beta = { ...pages['trading-volumes'], reason: pages['trading-volumes']?.reason ?? 'Shares Trading Volumes startup data' }
        let localFailures = 0
        for (const [page, error] of [['settings', inputs.current.settingsError], ['portfolio', inputs.current.portfolioError]] as const) {
          if (!error) continue
          pages[page] = { state: 'failed', reason: errorMessage(error), refreshing: false }
          localFailures += 1
        }
        useDataHealth.getState().setStartup({ durationMs: snapshot.durationMs, planned: snapshot.total,
          timings: snapshot.timings, pageOrder, pages })
        setProgress({ active: snapshot.active, done: snapshot.done, total: snapshot.total,
          label: snapshot.label, failed: snapshot.failed + localFailures, degraded: snapshot.degraded })
        if (!snapshot.active) completeStartupRegistration(queryClient)
      })
      scheduler = createStartupScheduler({
        paused: isDesktopIdleNow,
        onChange: complete => {
          if (complete) reporter!.flush()
          else reporter!.schedule()
        },
        onSnapshot: recordStartupSnapshot,
        onRetired: owner => releaseStartupQueries(queryClient, owner),
        onPageSettled: (page, timings) => {
          useDataHealth.getState().recordStartupLoad(page,
            Math.max(...timings.map(entry => entry.durationMs)), timings.some(entry => entry.state !== 'ready'))
        },
      })
      retry.current = page => scheduler?.retry(page)
      unsubscribers.push(onDesktopWake(() => scheduler?.resume()))
      const update = () => {
        const latest = inputs.current
        const { stocks, fundamentals, calendar, ipoYear } = readStartupInputs()
        const planned = buildTasks(latest.payload, latest.settings, { stocks, fundamentals }, { ...calendar, ipoYear })
        // Prepare saved Backtest inputs once. Editing controls must wait for Run.
        initialBacktestTasks ??= planned.filter(task => task.tab === 'backtest')
        const tasks = [...planned.filter(task => task.tab !== 'backtest'), ...initialBacktestTasks]
          .sort((a, b) => (pageRanks.get(a.tab) ?? 0) - (pageRanks.get(b.tab) ?? 0))
        scheduler!.reconcile(tasks.map(task => ({ ...task,
          // Maintenance joins behind initial page loads so short-lived quotes
          // cannot repeatedly overtake pages still preparing their first data.
          run: (observe, maintenance) => task.run(queryClient,
            (pageRanks.get(task.tab) ?? 0) + (maintenance ? pageOrder.length : 0), observe),
        })))
      }
      reload.current = async (page, onProgress) => {
        update()
        await scheduler!.reload(page, async () => {
          const keys = pageQueryKeys(page)
          const reloaded = new Set<string>()
          await Promise.all(keys.map(async key => {
            // Join an existing shared read before requesting an explicit fresh answer.
            const query = queryClient.getQueryCache().find({ queryKey: key, exact: true })
            if (!query || query.isDisabled()) return
            try { await query.promise } catch { /* Retry the completed failure below. */ }
            markReloadQuery(key, true)
            try {
              await queryClient.refetchQueries({ queryKey: key, exact: true }, { cancelRefetch: false, throwOnError: true })
              reloaded.add(hashKey(key))
            } catch { /* The scheduler retries and publishes this panel's failure. */ }
            finally { markReloadQuery(key, false) }
          }))
          return reloaded
        }, onProgress)
      }
      // Coalesce multi-field edits (e.g. symbol + loaded + expiry), then reconcile
      // exact page input identities. Never cancel shared provider requests.
      const schedule = () => {
        reconcileTimer ??= setTimeout(() => {
          reconcileTimer = undefined
          update()
        }, 100)
      }
      reconcile.current = schedule
      unsubscribers.push(...subscribeStartupInputs(schedule))
      update()
      reporter.flush()
    }, 250)

    return () => {
      reconcile.current = undefined
      reload.current = undefined
      retry.current = undefined
      prioritize.current = undefined
      void api.startupPriority(null).catch(() => {})
      clearTimeout(timer)
      clearTimeout(reconcileTimer)
      for (const unsubscribe of unsubscribers) unsubscribe()
      scheduler?.stop()
      reporter?.cancel()
    }
  }, [ready, queryClient])

  const requestSettings = JSON.stringify([settings?.youtubePage])
  const requestPortfolio = payload ? portfolioMarketInputs(payload) : undefined
  useEffect(() => { reconcile.current?.() }, [requestSettings, requestPortfolio, settingsError, portfolioError])
  useEffect(() => { prioritize.current?.(activeTab) }, [activeTab])

  const reloadPages = useCallback<ReloadPages>((page, onProgress) => {
    if (!reload.current) return Promise.reject(new Error('Page loading is still initializing. Try Reload again shortly.'))
    return reload.current(page, onProgress)
  }, [])
  return { ...progress, reload: reloadPages, retry: page => retry.current?.(page) }
}
