import { appUpdateQuery } from './appUpdateQueries'
import { warmPolymarket } from './polymarketQueries'
import { useCallback, useEffect, useRef, useState } from 'react'
import { hashKey, useIsRestoring, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { CARD_INTERVALS, MACRO_SYMBOLS, type AppSettings, type PortfolioPayload } from '@shared/contract'
import type { Envelope, NewsThumbnailPayload } from '@shared/contract'
import { startupPages } from '@shared/navigation'
import { startupPageOrder } from '@shared/startupLoading'
import { SP500_PARTS } from '@shared/sp500'
import { marketCapInTier } from '@shared/marketCap'
import { pickDiscoverySymbol } from '@shared/discovery'
import { normalizeBacktestPageSettings } from '@shared/backtest'
import { buildCardModels } from '@shared/cards'
import { useDataHealth } from '@/stores/dataHealth'
import { calendarToday, earningsDateRange } from '@shared/calendar'
import { useCalendarPage } from '@/stores/calendar'
import { useIpoPage } from '@/stores/ipo'
import { useInstitutionsPage } from '@/stores/institutions'
import { INSTITUTION_ACTIVITY_LIMIT, institutionDossierSymbol } from './institutionQueries'
import { useFundamentalsStore } from '@/stores/fundamentals'
import { useScorecard } from '@/stores/scorecard'
import { loadScorecardCompany } from './scorecardQueries'
import { useDefeatBetaTerminal } from '@/stores/defeatbeta'
import { DEFEATBETA_SECTIONS, TERMINAL_TTL } from '@shared/defeatbetaTerminal'
import { useStocksPage } from '@/stores/stocks'
import { useChartsStore } from '@/stores/charts'
import { useAlgosPage } from '@/stores/algos'
import { useCryptoWorkspace } from '@/stores/crypto'
import { cryptoChartRequest } from '@shared/cryptoWorkspace'
import { warmCryptoChart } from './cryptoQueries'
import { useOptionsPage } from '@/stores/options'
import { useProjectionsPage } from '@/stores/projections'
import { useValuationPage } from '@/stores/valuation'
import { useDashboard } from '@/stores/dashboard'
import { useEtfPage } from '@/stores/etf'
import { useUpDownPage } from '@/stores/upDown'
import { useNewsPageStore } from '@/stores/news'
import { api, queryKeys } from './client'
import { macroCalendarRequest } from './calendarQueries'
import { priceScreenKey } from './priceQueries'
import { backtestKey, backtestQuotesKey } from './backtestQueries'
import { FX_REFRESH_MS, PAGE_REFRESH_INTERVAL_MS } from './refreshRates'
import { cardsPerformanceKey } from './cardsQueries'
import { loadUpDownTargets, upDownTargetBatches, upDownTargetsKey } from './upDownTargetsQueries'
import { completeStartupRegistration, releaseStartupQueries } from './queryMemory'
import { queryFreshness } from './queryPersistence'
import { usePortfolio } from './queries'
import { assertStartupReady, StartupLoadError, warmQuery, warmStartupQuery, warmStartupSnapshot, type StartupSnapshotObserver } from './warmQueue'
import { recordStartupSnapshot } from './startupHealth'
import { loadPortfolioChart, portfolioChartTargets } from './portfolioCharts'
import { initialNewsImages, initialYouTubeVideos, newsQuoteTickers } from './initialContent'
import { warmAgentWorkspace } from './agentsQueries'
import { browserKey, loadBrowser } from './browserQueries'
import { notificationsKey, loadNotifications } from './notificationsQueries'
import { errorMessage } from './snapshotHealth'
import { createProgressReporter } from './progressReporter'
import { pageQueryKeys } from './pageQueryScope'
import { markReloadQuery } from './pageProgress'
import { createStartupScheduler, type ReloadPages, type StartupTask } from './startupScheduler'
import { idleQueryKey, isDesktopIdleNow, onDesktopWake } from './idleMode'
import { subscribeRequestInputs } from './requestInputs'
import { portfolioMarketInputs } from '@shared/portfolioDependencies'
import { isMobileTerminal, mobileTelegram } from '@/mobile/client'
import { mobileTelegramKey } from '@/mobile/MobileShell'

/**
 * Load every implemented page's automatic initial data when the app opens.
 *
 * Most tasks fill the React Query cache under the exact keys their page hooks use,
 * so a warmed page mounts onto prepared data. Pages with manual local state also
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
  run: (client: QueryClient, backgroundOrder?: number, onSnapshot?: StartupSnapshotObserver) => Promise<unknown>
  refresh?: StartupTask['refresh']
  refreshIntervalMs?: number
}

interface PlannedWarmTask extends WarmTask {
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

export function buildTasks(
  payload: PortfolioPayload | undefined,
  settings: AppSettings | undefined,
  symbols: { stocks: string; fundamentals: string },
  calendar: { year: number; month: number; earningsYear: number; ipoYear: number },
): PlannedWarmTask[] {
  const { active, every, editable, main, upDown } = holdingsOf(payload)
  const tasks: WarmTask[] = [{
    tab: 'settings', label: 'Cloud connection status', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: ['cloudSyncStatus'], queryFn: () => api.cloudSyncStatus(), staleTime: Infinity,
    }, onSnapshot),
  }, {
    tab: 'settings', label: 'Market provider configuration', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: ['marketApiKeys'], queryFn: () => api.marketApiKeys(), staleTime: Infinity,
    }, onSnapshot),
  }, {
    tab: 'settings', label: 'Cache diagnostics', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: ['cacheStatus'], queryFn: () => api.cacheStatus(), staleTime: Infinity,
    }, onSnapshot),
  }, {
    tab: 'settings', label: 'Runtime diagnostics', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: ['appMetrics'], queryFn: () => api.appMetrics(), staleTime: Infinity,
    }, onSnapshot),
  }, {
    tab: 'settings', label: 'Provider diagnostics', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: ['apiUsage'], queryFn: () => api.apiUsage(), staleTime: Infinity,
    }, onSnapshot),
  }, {
    tab: 'settings', label: 'Launch on startup status', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: ['launchOnStartup'], queryFn: () => api.launchOnStartupStatus(), staleTime: Infinity,
    }, onSnapshot),
  }, {
    tab: 'settings', label: 'Local agent setup', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: ['localAgentSetup'], queryFn: () => api.localAgentStatus(), staleTime: Infinity,
    }, onSnapshot),
  }, {
    tab: 'settings', label: 'Idle mode status', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: idleQueryKey, queryFn: () => api.idleModeStatus(), staleTime: Infinity,
    }, onSnapshot),
  }, {
    tab: 'settings', label: 'Update status', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, appUpdateQuery(client), onSnapshot),
  }, {
    tab: 'settings', label: 'MCP diagnostics', refresh: false,
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: ['mcpStatus'], queryFn: () => api.mcpStatus(), staleTime: Infinity,
    }, onSnapshot),
  }, {
    tab: 'browser', label: 'Browser Chromium session',
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, { queryKey: browserKey, queryFn: loadBrowser, staleTime: Infinity }, onSnapshot),
  }, {
    tab: 'agents', label: 'Agents workspace',
    run: (client, backgroundOrder, onSnapshot) => warmAgentWorkspace(client, backgroundOrder, onSnapshot),
  }, {
    tab: 'notifications', label: 'Notification inbox',
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, { queryKey: notificationsKey, queryFn: loadNotifications, staleTime: Infinity }, onSnapshot),
  }, {
    tab: 'articles', label: 'Articles library',
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, { queryKey: queryKeys.articles, queryFn: () => api.articles(), staleTime: Infinity }, onSnapshot),
  }]
  const terminalSymbol = useDefeatBetaTerminal.getState().symbol
  for (const symbol of useScorecard.getState().symbols) tasks.push({
    tab: 'scorecard', label: `Scorecard ${symbol}`,
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.fundamentalsPage(symbol),
      queryFn: () => loadScorecardCompany(symbol, { background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.fundamentalsPage(symbol)),
    }, onSnapshot),
  })
  for (const section of DEFEATBETA_SECTIONS) tasks.push({
    tab: 'defeatbeta', label: `DefeatBeta ${section}`,
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.defeatbetaTerminal(terminalSymbol, section),
      queryFn: () => api.defeatbetaTerminal({ symbol: terminalSymbol, section, background: true, backgroundOrder }),
      staleTime: TERMINAL_TTL,
    }, onSnapshot),
  })

  const dashboard = useDashboard.getState()
  for (const { symbol, label } of MACRO_SYMBOLS) {
    tasks.push({
      tab: 'dashboard', label: `${label} sparkline`,
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.chart(symbol, '1 Day'),
        queryFn: () => api.chart({ symbol, timeframe: '1 Day', background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.chart(symbol, '1 Day')),
      }, onSnapshot),
    })
  }
  if (dashboard.symbol) {
    tasks.push({
      tab: 'dashboard', label: 'Dashboard chart',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.chart(dashboard.symbol, dashboard.timeframe),
        queryFn: () => api.chart({ symbol: dashboard.symbol, timeframe: dashboard.timeframe, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.chart(dashboard.symbol, dashboard.timeframe)),
      }, onSnapshot),
    })
    tasks.push({
      tab: 'dashboard', label: 'Dashboard options',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.options(dashboard.symbol),
        queryFn: () => api.options({ symbol: dashboard.symbol, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.options(dashboard.symbol)),
      }, onSnapshot),
    })
  }

  const dashboardBook = payload?.portfolios.find((entry) => entry.id === (dashboard.portfolioId ?? payload.activeId))
    ?? payload?.portfolios[0]
  const dashboardTickers = dashboardBook?.tickers ?? []
  // The macro bar has quotes even when the saved holdings book is empty.
  if (!dashboardTickers.length) tasks.push({
    tab: 'dashboard', label: 'Macro quotes',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.quotes([]),
      queryFn: () => api.quotes({ holdings: [], background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.quotes([])),
    }, onSnapshot),
  })
  if (dashboardTickers.length && dashboardTickers.join(',') !== active.join(',')) {
    tasks.push({
      tab: 'dashboard', label: 'Dashboard holdings',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.quotes(dashboardTickers),
        queryFn: () => api.quotes({ holdings: dashboardTickers, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.quotes(dashboardTickers)),
      }, onSnapshot),
    }, {
      tab: 'dashboard', label: 'Dashboard targets',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.targets(dashboardTickers),
        queryFn: () => api.targets({ tickers: dashboardTickers, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.targets(dashboardTickers)),
      }, onSnapshot),
    }, {
      tab: 'dashboard', label: 'Dashboard news',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.news(dashboardTickers),
        queryFn: () => api.news({ tickers: dashboardTickers, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.news(dashboardTickers)),
      }, onSnapshot),
    })
  }

  // Dashboard and Portfolio share the quote call for the active book.
  if (active.length) {
    tasks.push({
      tab: 'dashboard',
      label: 'Quotes',
      run: (client, backgroundOrder, onSnapshot) =>
        warmStartupQuery(client, {
          queryKey: queryKeys.quotes(active),
          queryFn: () => api.quotes({ holdings: active, background: true, backgroundOrder }),
          staleTime: queryFreshness(queryKeys.quotes(active)),
        }, onSnapshot),
    })
    tasks.push({
      tab: 'dashboard',
      label: 'Targets',
      run: (client, backgroundOrder, onSnapshot) =>
        warmStartupQuery(client, {
          queryKey: queryKeys.targets(active),
          queryFn: () => api.targets({ tickers: active, background: true, backgroundOrder }),
          staleTime: queryFreshness(queryKeys.targets(active)),
        }, onSnapshot),
    })
    tasks.push({
      tab: 'dashboard',
      label: 'Dashboard news',
      run: (client, backgroundOrder, onSnapshot) =>
        warmStartupQuery(client, {
          queryKey: queryKeys.news(active),
          queryFn: () => api.news({ tickers: active, background: true, backgroundOrder }),
          staleTime: queryFreshness(queryKeys.news(active)),
        }, onSnapshot),
    })
    tasks.push({
      tab: 'portfolio',
      label: 'Portfolio fundamentals',
      run: (client, backgroundOrder, onSnapshot) =>
        warmStartupQuery(client, {
          queryKey: queryKeys.fundamentals(active),
          queryFn: () => api.fundamentals({ tickers: active, background: true, backgroundOrder }),
          staleTime: queryFreshness(queryKeys.fundamentals(active)),
        }, onSnapshot),
    })
  }

  if (main.length) {
    tasks.push({
      tab: 'backtest', label: 'Backtest quotes',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: backtestQuotesKey(main),
        queryFn: () => api.quotes({ holdings: main, background: true, backgroundOrder }),
        staleTime: queryFreshness(backtestQuotesKey(main)),
      }, onSnapshot),
    })
  }

  // Warm Dip Finder's default month return even before its Portfolio subtab is opened.
  if (upDown.length) tasks.push({
    tab: 'portfolio', label: 'Portfolio Dip Finder',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.returns(upDown, '1mo'),
      queryFn: () => api.returns({ tickers: upDown, window: '1mo', background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.returns(upDown, '1mo')),
    }, onSnapshot),
  })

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
  for (const { tab, label, positions } of [
    { tab: 'portfolio', label: 'Portfolio options', positions: optionPositions },
    { tab: 'personal-finance', label: 'Personal Finance option marks', positions: financeOptionPositions },
  ]) {
    if (!positions.length) continue
    const signature = positions
      .map((position) => `${position.rowId}:${position.ticker}:${position.expiry}:${position.strike}:${position.strategy}`)
      .join('|')
    tasks.push({
      tab, label,
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.optionQuotes(signature),
        queryFn: () => api.optionQuotes({ positions, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.optionQuotes(signature)),
      }, onSnapshot),
    })
  }

  // Card performance uses the same model signature as the page's interval queries.
  tasks.push({
    tab: 'cards',
    label: 'Cards',
    run: (client, _backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.cards,
        queryFn: () => api.cards(),
        staleTime: Infinity,
      }, onSnapshot),
  })
  tasks.push({
    tab: 'cards', label: 'Card performance',
    run: async (client, backgroundOrder, onSnapshot) => {
      const cards = await warmStartupQuery(client, {
        queryKey: queryKeys.cards,
        queryFn: () => api.cards(),
        staleTime: Infinity,
      }, onSnapshot)
      const models = buildCardModels(cards.data, payload?.portfolios ?? [])
      if (!models.length) return
      const outcomes = await Promise.allSettled(CARD_INTERVALS.map(async interval => {
        const request = {
          interval,
          cards: models.map(({ id, symbols, weighting, weights, shares, cashBalance }) => ({
            id, symbols, weighting, weights, shares, cashBalance,
          })),
        }
        await warmStartupQuery(client, {
          queryKey: cardsPerformanceKey(request),
          queryFn: () => api.cardsPerformance({ ...request, background: true, backgroundOrder }),
          staleTime: queryFreshness(cardsPerformanceKey(request)),
        }, onSnapshot)
      }))
      const failure = outcomes.find(entry => entry.status === 'rejected' && !(entry.reason instanceof StartupLoadError && entry.reason.state === 'degraded'))
        ?? outcomes.find(entry => entry.status === 'rejected')
      if (failure?.status === 'rejected') throw failure.reason
    },
  })

  tasks.push({
    tab: 'personal-finance',
    label: 'Personal Finance',
    run: (client, _backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.personalFinance,
        queryFn: () => api.personalFinance(),
        staleTime: Infinity,
      }, onSnapshot),
  })
  tasks.push({
    tab: 'personal-finance',
    label: 'FX rate',
    refreshIntervalMs: FX_REFRESH_MS,
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.fx,
        queryFn: () => api.fx({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.fx),
      }, onSnapshot),
  })
  if (editable.length) {
    tasks.push({
      tab: 'personal-finance',
      label: 'Brokerage quotes',
      run: (client, backgroundOrder, onSnapshot) =>
        warmStartupQuery(client, {
          queryKey: queryKeys.quotes(editable),
          queryFn: () => api.quotes({ holdings: editable, background: true, backgroundOrder }),
          staleTime: queryFreshness(queryKeys.quotes(editable)),
        }, onSnapshot),
    })
  }

  tasks.push({
    tab: 'global',
    label: 'Global markets',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.globalMarkets,
        queryFn: () => api.globalMarkets({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.globalMarkets),
      }, onSnapshot),
  })

  tasks.push({
    tab: 'pre-market',
    label: 'Pre-Market',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.preMarket,
        queryFn: () => api.preMarket({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.preMarket),
      }, onSnapshot),
  })

  const upDownPage = useUpDownPage.getState()
  const upDownSymbols = upDownPage.activeSource === 'portfolio' ? upDown
    : upDownPage.activeSource === 'custom' ? upDownPage.customSymbols : []
  tasks.push({
    tab: 'up-down', label: 'Up/Down',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupSnapshot(client, {
        queryKey: queryKeys.upDown(upDownPage.activeSource, upDownPage.interval, upDownSymbols),
        queryFn: () => api.upDown({
          source: upDownPage.activeSource, interval: upDownPage.interval,
          symbols: upDownSymbols, background: true, backgroundOrder,
        }),
        staleTime: queryFreshness(queryKeys.upDown(upDownPage.activeSource, upDownPage.interval, upDownSymbols)),
      }, onSnapshot)
      const outcomes = await Promise.allSettled(upDownTargetBatches(result.data.rows).map(tickers => {
        const queryKey = upDownTargetsKey(tickers)
        return warmStartupQuery(client, { queryKey, staleTime: queryFreshness(queryKey),
          queryFn: () => loadUpDownTargets({ tickers, background: true, backgroundOrder }) }, onSnapshot)
      }))
      const failure = outcomes.find(entry => entry.status === 'rejected' && !(entry.reason instanceof StartupLoadError && entry.reason.state === 'degraded'))
        ?? outcomes.find(entry => entry.status === 'rejected')
      if (failure?.status === 'rejected') throw failure.reason
      assertStartupReady(result)
      return result
    },
  })

  tasks.push({
    tab: 'calendar',
    label: 'Calendar month',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.calendarMonth(main, calendar.year, calendar.month),
        queryFn: () =>
          api.calendarMonth({
            tickers: main,
            year: calendar.year,
            month: calendar.month,
            background: true, backgroundOrder,
          }),
        staleTime: queryFreshness(queryKeys.calendarMonth(main, calendar.year, calendar.month)),
      }, onSnapshot),
  })

  tasks.push({ tab: 'polymarket', label: 'Polymarket public data',
    run: (client, backgroundOrder, onSnapshot) => warmPolymarket(client, onSnapshot, backgroundOrder),
  })
  tasks.push({
    tab: 'politics',
    label: 'Politics',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.politicsPage(1),
        queryFn: () => api.politicsPage({ page: 1, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.politicsPage(1)),
      }, onSnapshot),
  })
  // The Earnings sub-tab opens on the whole current year.
  const earnings = earningsDateRange('year', calendar.earningsYear, calendarToday('local'))
  tasks.push({
    tab: 'calendar',
    label: 'Earnings calendar',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.earningsCalendar(earnings.rangeKey),
        queryFn: () =>
          api.earningsCalendar({
            startDate: earnings.startDate,
            endDate: earnings.endDate,
            rangeKey: earnings.rangeKey,
            background: true, backgroundOrder,
          }),
        staleTime: queryFreshness(queryKeys.earningsCalendar(earnings.rangeKey)),
      }, onSnapshot),
  })

  // The slowest load in the app cold — five government hosts, about 45s — and the one
  // with the most to gain: its six-hour disk cache means most warm-ups are nearly free.
  tasks.push({
    tab: 'money',
    label: 'Money',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, { queryKey: queryKeys.money, queryFn: () => api.money({ background: true, backgroundOrder }), staleTime: queryFreshness(queryKeys.money) }, onSnapshot),
  })

  // The slowest load in the app cold — five government hosts, about 45s — and the one
  // with the most to gain: its six-hour disk cache means most warm-ups are nearly free.
  tasks.push({
    tab: 'economic',
    label: 'Economic',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.economic,
        queryFn: () => api.economic({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.economic),
      }, onSnapshot),
  })

  // Share the economic query while tracking Macro readiness independently, even when hidden.
  tasks.push({
    tab: 'macro',
    label: 'Macro',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.economic,
        queryFn: () => api.economic({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.economic),
      }, onSnapshot),
  })

  tasks.push({
    tab: 'macro',
    label: 'US release schedule',
    run: (client, backgroundOrder, onSnapshot) => {
      const request = macroCalendarRequest()
      const queryKey = queryKeys.calendarMonth(request.tickers, request.year, request.month)
      return warmStartupQuery(client, {
        queryKey,
        queryFn: () => api.calendarMonth({ ...request, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKey),
      }, onSnapshot)
    },
  })

  // Two feeds, two keys, exactly as the page asks for them: a failed upcoming scrape must
  // not evict the completed rows.
  tasks.push({
    tab: 'ipo',
    label: 'Upcoming IPOs',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.ipoUpcoming,
        queryFn: () => api.ipoUpcoming({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.ipoUpcoming),
      }, onSnapshot),
  })
  tasks.push({
    tab: 'ipo',
    label: 'Completed IPOs',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.ipoCompleted(calendar.ipoYear),
        queryFn: () => api.ipoCompleted({ year: calendar.ipoYear, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.ipoCompleted(calendar.ipoYear)),
      }, onSnapshot),
  })

  // The empty quarter is the latest one, which is what the page opens on. The dossier
  // follows the saved symbol, else the quarter's most-traded stock, exactly as the page does.
  tasks.push({
    tab: 'institutions',
    label: 'Institutions',
    run: async (client, backgroundOrder, onSnapshot) => {
      const activity = await warmStartupQuery(client, {
        queryKey: queryKeys.institutionActivity(''),
        queryFn: () => api.institutionActivity({ quarter: '', limit: INSTITUTION_ACTIVITY_LIMIT, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.institutionActivity('')),
      }, onSnapshot)
      const symbol = institutionDossierSymbol(useInstitutionsPage.getState().symbol, activity.data)
      if (symbol) await warmStartupQuery(client, {
        queryKey: queryKeys.institutionTickerActivity(symbol),
        queryFn: () => api.institutionTickerActivity({ symbol, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.institutionTickerActivity(symbol)),
      }, onSnapshot)
    },
  })

  if (symbols.stocks) {
    tasks.push({
      tab: 'stocks',
      label: `Stocks ${symbols.stocks}`,
      run: (client, backgroundOrder, onSnapshot) =>
        warmStartupQuery(client, {
          queryKey: queryKeys.stocks(symbols.stocks),
          queryFn: () => api.stocks({ symbol: symbols.stocks, background: true, backgroundOrder }),
          staleTime: queryFreshness(queryKeys.stocks(symbols.stocks)),
        }, onSnapshot),
    })
  }
  if (symbols.fundamentals) {
    tasks.push({
      tab: 'fundamentals',
      label: `Fundamentals ${symbols.fundamentals}`,
      run: (client, backgroundOrder, onSnapshot) =>
        warmStartupQuery(client, {
          queryKey: queryKeys.fundamentalsPage(symbols.fundamentals),
          queryFn: () => api.fundamentalsPage({ symbol: symbols.fundamentals, background: true, backgroundOrder }),
          staleTime: queryFreshness(queryKeys.fundamentalsPage(symbols.fundamentals)),
        }, onSnapshot),
    })
  } else {
    tasks.push({ tab: 'fundamentals', label: 'Fundamentals selection screen', refresh: false, run: async () => undefined })
  }

  // The EIA weekly grid and the OPEC archive are long-cached in main and the dated futures
  // strip is thirteen paced requests, so warming this page is what keeps a first visit from
  // paying for all of it at once.
  tasks.push({
    tab: 'oil',
    label: 'Oil fundamentals',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.oil,
        queryFn: () => api.oil({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.oil),
      }, onSnapshot),
  })
  tasks.push({
    tab: 'memory',
    label: 'Memory prices per GB',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.memoryPrices,
        queryFn: () => api.memoryPrices({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.memoryPrices),
      }, onSnapshot),
  })

  const newsKey = queryKeys.newsPage(every)
  const newsOptions = (backgroundOrder?: number) => ({
    queryKey: newsKey,
    queryFn: () => api.newsPage({ tickers: every, background: true, backgroundOrder }),
    staleTime: queryFreshness(newsKey),
  })
  tasks.push({
    tab: 'news-lite', label: 'News',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, newsOptions(backgroundOrder), onSnapshot),
  })
  if (every.length) {
    tasks.push({
      tab: 'news',
      label: 'News',
      run: async (client, backgroundOrder, onSnapshot) => {
        const result = await warmStartupSnapshot(client, newsOptions(backgroundOrder), onSnapshot)
        const tickers = newsQuoteTickers(result.data.articles)
        const preferences = useNewsPageStore.getState()
        const images: Array<Promise<Envelope<NewsThumbnailPayload>>> = []
        // Quote badges are optional article metadata. Warm them and report their
        // coverage in Settings independently of the article feed.
        const quotes = tickers.length ? warmStartupSnapshot(client, {
          queryKey: queryKeys.quotes(tickers),
          queryFn: () => api.quotes({ holdings: tickers, background: true, backgroundOrder }),
          staleTime: queryFreshness(queryKeys.quotes(tickers)),
        }, onSnapshot).catch(() => undefined) : undefined
        if (preferences.showImages) for (const url of initialNewsImages(result.data.articles, preferences.filter, preferences.sort)) {
          // Prepare optional images without letting a publisher denial overwrite
          // article-feed readiness. Image envelopes retain their own diagnostics.
          const assetObserver = Object.assign(() => {}, { owner: onSnapshot?.owner, force: onSnapshot?.force, reloaded: onSnapshot?.reloaded })
          images.push(warmStartupSnapshot(client, {
            queryKey: queryKeys.newsThumbnail(url),
            queryFn: () => api.newsThumbnail({ url }), staleTime: Infinity,
          }, assetObserver))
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
  }

  tasks.push({
    tab: 'forex',
    label: 'Forex quotes',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, { queryKey: queryKeys.forexQuotes, queryFn: () => api.forexQuotes({ background: true, backgroundOrder }), staleTime: queryFreshness(queryKeys.forexQuotes) }, onSnapshot),
  })
  tasks.push({
    tab: 'forex',
    label: 'Forex history',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, { queryKey: queryKeys.forexHistory('EUR/USD', '1M'), queryFn: () => api.forexHistory({ pair: 'EUR/USD', range: '1M', background: true, backgroundOrder }), staleTime: queryFreshness(queryKeys.forexHistory('EUR/USD', '1M')) }, onSnapshot),
  })
  tasks.push({
    tab: 'forex',
    label: 'Forex news',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, { queryKey: queryKeys.forexNews('EUR/USD'), queryFn: () => api.forexNews({ pair: 'EUR/USD', background: true, backgroundOrder }), staleTime: queryFreshness(queryKeys.forexNews('EUR/USD')) }, onSnapshot),
  })

  const cryptoWorkspace = useCryptoWorkspace.getState()
  tasks.push({
    tab: 'crypto', label: 'Crypto perpetual chart',
    run: (client, backgroundOrder, onSnapshot) => warmCryptoChart(client,
      cryptoChartRequest(cryptoWorkspace.symbol, cryptoWorkspace.interval), backgroundOrder, onSnapshot),
  })
  // Warm every Crypto stage, including Hyperliquid, before the page is visited.
  // The versioned key ensures old snapshots cannot skip the newly added stage.
  tasks.push({
    tab: 'crypto',
    label: 'Crypto',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.crypto,
        queryFn: () => api.crypto({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.crypto),
      }, onSnapshot),
  })

  // Warm the directory and the default/restored fund even before the ETF page is visited.
  // Basket quoting remains a user-triggered analysis, not initial page data.
  tasks.push({
    tab: 'etf',
    label: 'ETF fund directory',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.etfAum,
        queryFn: () => api.etfAum({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.etfAum),
      }, onSnapshot),
  })
  const etfTicker = useEtfPage.getState().ticker || 'SPY'
  if (etfTicker) {
    tasks.push({
      tab: 'etf', label: `ETF ${etfTicker} holdings`,
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.etfHoldings(etfTicker),
        queryFn: () => api.etfHoldings({ ticker: etfTicker, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.etfHoldings(etfTicker)),
      }, onSnapshot),
    })
  }

  tasks.push({
    tab: 'googl', label: 'GOOGL company dashboard',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupQuery(client, {
        queryKey: queryKeys.googl,
        queryFn: () => api.googl({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.googl),
      }, onSnapshot)
      if (result.meta.freshness === 'partial' || result.meta.freshness === 'stale') {
        throw new Error(result.meta.failureReason || 'GOOGL startup data is incomplete')
      }
      return result
    },
  })
  tasks.push({
    tab: 'nvda', label: 'NVDA demand and earnings',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupQuery(client, {
        queryKey: queryKeys.nvda,
        queryFn: () => api.nvda({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.nvda),
      }, onSnapshot)
      if (result.meta.freshness === 'partial' || result.meta.freshness === 'stale') {
        throw new Error(result.meta.failureReason || 'NVDA startup data is incomplete')
      }
      return result
    },
  })
  tasks.push({
    tab: 'anthropic', label: 'Anthropic public research & update checks',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.anthropic,
      queryFn: () => api.anthropic({ background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.anthropic),
    }, onSnapshot),
  })
  tasks.push({
    tab: 'amzn', label: 'AMZN company dashboard',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupQuery(client, {
        queryKey: queryKeys.amzn,
        queryFn: () => api.amzn({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.amzn),
      }, onSnapshot)
      if (result.meta.freshness === 'partial' || result.meta.freshness === 'stale') {
        throw new Error(result.meta.failureReason || 'AMZN startup data is incomplete')
      }
      return result
    },
  })
  tasks.push({
    tab: 'mu', label: 'MU company dashboard',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupQuery(client, {
        queryKey: queryKeys.mu,
        queryFn: () => api.mu({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.mu),
      }, onSnapshot)
      // Retain usable panels, while keeping incomplete startup visible in progress.
      if (result.meta.freshness === 'partial' || result.meta.freshness === 'stale') {
        throw new Error(result.meta.failureReason || 'MU startup data is incomplete')
      }
      return result
    },
  })
  tasks.push({
    tab: 'avgo', label: 'AVGO company dashboard',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupQuery(client, {
        queryKey: queryKeys.avgo,
        queryFn: () => api.avgo({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.avgo),
      }, onSnapshot)
      // Retain usable panels, while keeping incomplete startup visible in progress.
      if (result.meta.freshness === 'partial' || result.meta.freshness === 'stale') {
        throw new Error(result.meta.failureReason || 'AVGO startup data is incomplete')
      }
      return result
    },
  })
  tasks.push({
    tab: 'semiconductors', label: 'Semiconductor supply chain',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.semiconductors,
      queryFn: () => api.semiconductors({ background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.semiconductors),
    }, onSnapshot),
  })
  tasks.push({
    tab: 'homebuilders', label: 'Homebuilding stocks',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.homebuilders,
      queryFn: () => api.homebuilders({ background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.homebuilders),
    }, onSnapshot),
  })
  tasks.push({
    tab: 'vst', label: 'VST company dashboard',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupQuery(client, {
        queryKey: queryKeys.vst,
        queryFn: () => api.vst({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.vst),
      }, onSnapshot)
      // Retain usable panels, while keeping incomplete startup visible in progress.
      if (result.meta.freshness === 'partial' || result.meta.freshness === 'stale') {
        throw new Error(result.meta.failureReason || 'VST startup data is incomplete')
      }
      return result
    },
  })
  tasks.push({
    tab: 'sofi', label: 'SOFI company dashboard',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupQuery(client, {
        queryKey: queryKeys.sofi,
        queryFn: () => api.sofi({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.sofi),
      }, onSnapshot)
      // Keep usable panels cached, but report incomplete startup as a visible failure.
      if (result.meta.freshness === 'partial' || result.meta.freshness === 'stale') {
        throw new Error(result.meta.failureReason || 'SOFI startup data is incomplete')
      }
      return result
    },
  })
  tasks.push({
    tab: 'hims', label: 'HIMS company dashboard',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupQuery(client, {
        queryKey: queryKeys.hims,
        queryFn: () => api.hims({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.hims),
      }, onSnapshot)
      if (result.meta.freshness === 'partial' || result.meta.freshness === 'stale') {
        throw new Error(result.meta.failureReason || 'HIMS startup data is incomplete')
      }
      return result
    },
  })
  tasks.push({
    tab: 'hood', label: 'HOOD company dashboard',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.hood,
      queryFn: () => api.hood({ background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.hood),
    }, onSnapshot),
  })
  tasks.push({
    tab: 'pltr', label: 'PLTR market, chart and news',
    refreshIntervalMs: 60 * 60_000,
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.stocks('PLTR'),
      queryFn: () => api.stocks({ symbol: 'PLTR', background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.stocks('PLTR')),
    }, onSnapshot),
  }, {
    tab: 'pltr', label: 'PLTR financials and filings',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.fundamentalsPage('PLTR'),
      queryFn: () => api.fundamentalsPage({ symbol: 'PLTR', background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.fundamentalsPage('PLTR')),
    }, onSnapshot),
  })

  // One CoinGecko call, two SEC calls behind their own disk cache and three Yahoo quotes.
  tasks.push({
    tab: 'bmnr',
    label: 'BMNR treasury',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.bmnr,
        queryFn: () => api.bmnr({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.bmnr),
      }, onSnapshot),
  })

  // Public WGC and USGS documents are long-cached in main; the two Yahoo proxy quotes
  // are the only fast-moving part of this fundamentals page.
  tasks.push({
    tab: 'gold',
    label: 'Gold fundamentals',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.gold,
        queryFn: () => api.gold({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.gold),
      }, onSnapshot),
  })

  if (every.length) {
    // The same holdings set the News lane uses — the page unions every portfolio's tickers.
    tasks.push({
      tab: 'youtube',
      label: 'YouTube',
      run: async (client, backgroundOrder, onSnapshot) => {
        const result = await warmStartupSnapshot(client, {
          queryKey: queryKeys.youtube(every),
          queryFn: () => api.youtube({ tickers: every, background: true, backgroundOrder }),
          staleTime: queryFreshness(queryKeys.youtube(every)),
        }, onSnapshot)
        const images = await Promise.allSettled(initialYouTubeVideos(result.data.items, settings?.youtubePage).map(video => warmStartupQuery(client, {
          queryKey: queryKeys.youtubeThumbnail(video.videoId, video.thumbnailUrl),
          queryFn: () => api.youtubeThumbnail({ videoId: video.videoId, thumbnailUrl: video.thumbnailUrl }),
          staleTime: Infinity,
        }, onSnapshot)))
        assertStartupReady(result)
        const failures = images.filter(image => image.status === 'rejected')
        if (failures.length) throw new StartupLoadError(
          failures.length + ' video thumbnail(s) could not load: ' + errorMessage(failures[0].reason), 'degraded',
        )
        return result
      },
    })
  }

  // The default index only. Warming the other two would triple the cost for maps nobody
  // has asked to see, and the per-index cache makes switching to one free on the second
  // visit anyway.
  tasks.push({
    tab: 'heatmap',
    label: 'Heatmap',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.heatmap('SPY'),
        queryFn: () => api.heatmap({ etf: 'SPY', background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.heatmap('SPY')),
      }, onSnapshot),
  })

  // A costly twelve-page screen plus a hundred daily charts, sharing the Yahoo gate.
  tasks.push({
    tab: 'trading-volumes',
    label: 'Trading Volumes',
    run: (client, backgroundOrder, onSnapshot) =>
      warmStartupQuery(client, {
        queryKey: queryKeys.tradingVolumes,
        queryFn: () => api.tradingVolumes({ background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.tradingVolumes),
      }, onSnapshot),
  })

  // Lite reports readiness for the dashboard reads it shares. The global holdings
  // chart warm-up below already prepares the other holding tickers for both layouts.
  tasks.push(...tasks.filter(task => task.tab === 'dashboard').map(task => ({ ...task, tab: 'dashboard-lite' })))

  const charts = useChartsStore.getState()
  for (const target of portfolioChartTargets(payload, {
    timeframe: dashboard.timeframe, interval: charts.interval, range: charts.range, multiInterval: charts.multiInterval,
  })) tasks.push({
    tab: target.tab, label: target.label,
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
  tasks.push({
    tab: 'charts', label: 'Charts',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.chartsHistory(charts.symbol, charts.interval, charts.range),
      queryFn: () => api.chartsHistory({ symbol: charts.symbol, interval: charts.interval, range: charts.range, background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.chartsHistory(charts.symbol, charts.interval, charts.range)),
    }, onSnapshot),
  })

  const valuation = useValuationPage.getState()
  if (valuation.ticker) {
    const peers = valuation.customPeersByTicker[valuation.ticker] ?? []
    tasks.push({
      tab: 'valuation', label: 'Valuation',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.valuation(valuation.ticker, peers),
        queryFn: () => api.valuation({ symbol: valuation.ticker, customPeers: peers, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.valuation(valuation.ticker, peers)),
      }, onSnapshot),
    })
  }

  const projections = useProjectionsPage.getState()
  if (projections.symbol) {
    tasks.push({
      tab: 'projections', label: 'Projections',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.projections(projections.symbol, projections.timeframe),
        queryFn: () => api.projections({ symbol: projections.symbol, timeframe: projections.timeframe, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.projections(projections.symbol, projections.timeframe)),
      }, onSnapshot),
    })
  }

  const options = useOptionsPage.getState()
  if (options.loaded && options.symbol) {
    tasks.push({
      tab: 'options', label: 'Options expirations',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.optionsExpirations(options.symbol),
        queryFn: () => api.optionsExpirations({ symbol: options.symbol, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.optionsExpirations(options.symbol)),
      }, onSnapshot),
    })
    tasks.push({
      tab: 'options', label: 'Options chain',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: queryKeys.optionsChain(options.symbol, options.expiry),
        queryFn: () => api.optionsChain({ symbol: options.symbol, expiry: options.expiry, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.optionsChain(options.symbol, options.expiry)),
      }, onSnapshot),
    })
  } else {
    tasks.push({ tab: 'options', label: 'Options selection screen', refresh: false, run: async () => undefined })
  }

  tasks.push({
    tab: 'bitcoin', label: 'Bitcoin',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.bitcoin,
      queryFn: () => api.bitcoin({ background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.bitcoin),
    }, onSnapshot),
  })
  tasks.push({
    tab: 'eth', label: 'Ethereum market and network',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.eth,
      queryFn: () => api.eth({ background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.eth),
    }, onSnapshot),
  })
  tasks.push({
    tab: 'algos', label: 'Algos',
    run: (client, backgroundOrder, onSnapshot) => {
      const symbol = useAlgosPage.getState().symbol || 'AAPL'
      return warmStartupQuery(client, {
        queryKey: queryKeys.algos(symbol),
        queryFn: () => api.algos({ symbol, background: true, backgroundOrder }),
        staleTime: queryFreshness(queryKeys.algos(symbol)),
      }, onSnapshot)
    },
  })
  tasks.push({
    tab: 'quant', label: 'Quant',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.quant,
      queryFn: () => api.quantScan({ latestOnly: true, background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.quant),
    }, onSnapshot),
  })
  tasks.push({
    tab: 'technical-screen', label: 'Technical Indicators',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: queryKeys.technicalScreen,
      queryFn: () => api.technicalScan({ background: true, backgroundOrder }),
      staleTime: queryFreshness(queryKeys.technicalScreen),
    }, onSnapshot),
  })

  for (const part of SP500_PARTS) {
    tasks.push({
      tab: part === 'incorporation' ? 'sp500-map' : 'sp500', label: `S&P500 ${part}`,
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: ['sp500', part],
        queryFn: () => api.sp500({ part, background: true, backgroundOrder }),
        staleTime: queryFreshness(['sp500', part]),
      }, onSnapshot),
    })
  }
  tasks.push({
    tab: 'sp500', label: 'S&P500 breadth status',
    run: (client, _backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: ['sp500Breadth'],
      queryFn: () => api.sp500Breadth({ action: 'status' }),
      staleTime: 30_000,
    }, onSnapshot),
  })

  tasks.push({
    tab: 'market-cap', label: 'Market Cap',
    run: async (client, backgroundOrder, onSnapshot) => {
      const result = await warmStartupQuery(client, {
        queryKey: queryKeys.marketCap('all'),
        queryFn: async () => {
          const page = await api.marketCap({ tier: 'all', background: true, backgroundOrder })
          if (page.data.rows.some((row) => !marketCapInTier(row.marketCap, 'all'))) {
            throw new Error('Market Cap returned rows outside the selected range.')
          }
          return page
        },
        staleTime: queryFreshness(queryKeys.marketCap('all')),
      }, onSnapshot)
      const symbols = result.data.rows.map((row) => row.ticker)
      if (symbols.length) await warmStartupQuery(client, {
        queryKey: ['marketCapSales', [...symbols].sort().join(',')],
        queryFn: () => api.marketCapSales({ symbols, background: true, backgroundOrder }),
        staleTime: queryFreshness(['marketCapSales', [...symbols].sort().join(',')]),
      }, onSnapshot)
    },
  })

  const priceRequest = { minimumPrice: 100, maximumPrice: 200 }
  tasks.push({
    tab: 'price', label: 'Price',
    run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
      queryKey: priceScreenKey(priceRequest),
      queryFn: () => api.priceScreen({ ...priceRequest, background: true, backgroundOrder }),
      staleTime: queryFreshness(priceScreenKey(priceRequest)),
    }, onSnapshot),
  })

  tasks.push({
    tab: 'stock-discovery', label: 'Discovery',
    run: async (client, backgroundOrder, onSnapshot) => {
      const universe = await warmStartupQuery(client, {
        queryKey: ['discoveryUniverse'],
        queryFn: () => api.discoveryUniverse(),
        staleTime: queryFreshness(['discoveryUniverse']),
      }, onSnapshot)
      const symbol = pickDiscoverySymbol(universe.data.symbols, [])
      if (!symbol) throw new Error('The stock directory is empty.')
      await warmStartupQuery(client, {
        queryKey: ['discoveryStartup'],
        queryFn: () => api.discovery({ symbol, background: true, backgroundOrder }),
        staleTime: queryFreshness(['discoveryStartup']),
      }, onSnapshot)
    },
  })

  const backtest = normalizeBacktestPageSettings(settings?.backtestPage)
  if (backtest.rows.some((row) => row.symbol && row.weight > 0)) {
    const request = {
      rows: backtest.rows,
      compareSymbol: backtest.compareSymbol,
      interval: backtest.interval,
      range: backtest.range,
    }
    tasks.push({
      tab: 'backtest', label: 'Backtest',
      run: (client, backgroundOrder, onSnapshot) => warmStartupQuery(client, {
        queryKey: backtestKey(request),
        queryFn: () => api.backtest({ ...request, background: true, backgroundOrder }),
        staleTime: queryFreshness(backtestKey(request)),
      }, onSnapshot),
    })
  }

  // Dashboard 2 uses the warmed portfolio holdings and quotes, plus the shared Agents task.
  const dashboard2Labels = new Set(['Quotes', 'Dashboard holdings'])
  tasks.push(...tasks.filter((task) => task.tab === 'agents' ||
    (task.tab === 'dashboard' && dashboard2Labels.has(task.label)))
    .map((task) => ({ ...task, tab: 'dashboard-2' })))
  // Only request inputs belong in these identities. Layout, privacy and navigation
  // edits must not restart loading, and unchanged pages retain their in-flight work.
  const holdingSymbols = [...new Set(payload?.portfolios.flatMap(book => book.tickers) ?? [])].sort()
  const news = useNewsPageStore.getState()
  const revisions: Record<string, unknown> = {
    dashboard: [dashboard.symbol, dashboard.timeframe, active, dashboardTickers, holdingSymbols],
    'dashboard-lite': [dashboard.symbol, dashboard.timeframe, active, dashboardTickers, holdingSymbols],
    'dashboard-2': [active, dashboardTickers],
    portfolio: [active, upDown, optionPositions],
    'personal-finance': [editable, financeOptionPositions],
    cards: payload ? portfolioMarketInputs(payload) : undefined,
    calendar: [main, calendar.year, calendar.month, calendar.earningsYear],
    ipo: calendar.ipoYear,
    backtest: [main, backtest],
    stocks: [symbols.stocks, holdingSymbols],
    fundamentals: symbols.fundamentals,
    scorecard: useScorecard.getState().symbols,
    defeatbeta: terminalSymbol,
    news: [every, news.showImages, news.filter, news.sort],
    'news-lite': every,
    youtube: [every, settings?.youtubePage],
    etf: etfTicker,
    'up-down': [upDownPage.activeSource, upDownPage.interval, upDownSymbols],
    charts: [charts.symbol, charts.interval, charts.range, charts.multiInterval, holdingSymbols],
    crypto: [cryptoWorkspace.symbol, cryptoWorkspace.interval],
    valuation: [valuation.ticker, valuation.customPeersByTicker[valuation.ticker]],
    projections: [projections.symbol, projections.timeframe],
    options: [options.loaded, options.symbol, options.expiry],
  }
  const counts = new Map<string, number>()
  const plan = typeof document !== 'undefined' && isMobileTerminal() ? tasks.flatMap((task): WarmTask[] => {
    if (task.tab === 'settings' || task.tab === 'browser') return []
    if (task.label === 'Agents workspace') return [{ tab: task.tab, label: 'Telegram availability', refresh: false,
      run: (client) => client.fetchQuery({ queryKey: mobileTelegramKey, queryFn: () => mobileTelegram(), staleTime: 60_000 }),
    }]
    return [task]
  }) : tasks
  return plan.map(task => {
    const index = counts.get(task.tab) ?? 0
    counts.set(task.tab, index + 1)
    return { ...task,
      refresh: task.tab === 'backtest' ? false : task.refresh,
      refreshIntervalMs: task.refreshIntervalMs ?? PAGE_REFRESH_INTERVAL_MS[task.tab],
      id: JSON.stringify([task.tab, index, revisions[task.tab]]),
    }
  })
}

export function subscribeStartupRequestInputs(schedule: () => void): Array<() => void> {
  return [
    subscribeRequestInputs(useStocksPage, s => s.symbol, schedule),
    subscribeRequestInputs(useFundamentalsStore, s => s.symbol, schedule),
    subscribeRequestInputs(useCalendarPage, s => [s.year, s.month, s.earningsYear], schedule),
    subscribeRequestInputs(useIpoPage, s => s.completedYear, schedule),
    subscribeRequestInputs(useScorecard, s => s.symbols, schedule),
    subscribeRequestInputs(useDefeatBetaTerminal, s => s.symbol, schedule),
    subscribeRequestInputs(useDashboard, s => [s.symbol, s.timeframe, s.portfolioId], schedule),
    subscribeRequestInputs(useEtfPage, s => s.ticker, schedule),
    subscribeRequestInputs(useUpDownPage, s => [s.activeSource, s.interval, s.activeSource === 'custom' ? s.customSymbols : []], schedule),
    subscribeRequestInputs(useNewsPageStore, s => [s.showImages, s.filter, s.sort], schedule),
    subscribeRequestInputs(useChartsStore, s => [s.symbol, s.interval, s.range, s.multiInterval], schedule),
    subscribeRequestInputs(useCryptoWorkspace, s => [s.symbol, s.interval], schedule),
    subscribeRequestInputs(useValuationPage, s => [s.ticker, s.customPeersByTicker[s.ticker]], schedule),
    subscribeRequestInputs(useProjectionsPage, s => [s.symbol, s.timeframe], schedule),
    subscribeRequestInputs(useOptionsPage, s => [s.loaded, s.symbol, s.expiry], schedule),
  ]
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
        const calendar = useCalendarPage.getState()
        const planned = buildTasks(latest.payload, latest.settings,
          { stocks: useStocksPage.getState().symbol, fundamentals: useFundamentalsStore.getState().symbol },
          { year: calendar.year, month: calendar.month, earningsYear: calendar.earningsYear,
            ipoYear: useIpoPage.getState().completedYear })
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
      unsubscribers.push(...subscribeStartupRequestInputs(schedule))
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
