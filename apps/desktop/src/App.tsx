import { PolymarketPage } from '@/pages/PolymarketPage'
import { ArticlesPage } from '@/pages/ArticlesPage'
import { NotificationsPage } from '@/pages/NotificationsPage'
import { useNotifications } from '@/api/notificationsQueries'
import { BrowserPage } from '@/pages/BrowserPage'
import { AgentsPage } from '@/pages/AgentsPage'
import { useAgents, useAgentCommand } from '@/api/agentsQueries'
import { Sp500Page } from '@/pages/Sp500Page'
import { Sp500MapPage } from '@/pages/Sp500MapPage'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { FOCUS_DASHBOARD_TAB_ID, SETTINGS_TAB_ID, TABS, VALUE_MASKED_TABS } from '@shared/contract'
import { adjacentPage, EMPTY_PAGE_HISTORY, favoriteShortcutPages, isLabPageEnabled, pagesInVisualOrder, pushPageHistory, resolveMainPage, stepPageHistory, workspaceFor } from '@shared/navigation'
import type { PageHistory } from '@shared/navigation'
import { useWarmPages } from '@/api/prefetch'
import type { ReloadProgress } from '@/api/startupScheduler'
import { useEquityMarketStream } from '@/api/equityStream'
import { useMcpScreenshot, useScreenshotReady } from '@/api/mcpScreenshot'
import { useFirstPageRender } from '@/api/firstRender'
import { useSettings, useSettingsMutation } from '@/api/settingsQueries'
import { useCloudSyncStatus } from '@/api/cloudSyncQueries'
import { AuthPopup } from '@/components/auth/AuthPopup'
import { PageCache } from '@/components/chrome/PageCache'
import { NumberPrivacy } from '@/components/ui/NumberPrivacy'
import { StatusBar, type PanelStatus } from '@/components/chrome/StatusBar'
import { PortfolioChartsStatus } from '@/components/chrome/PortfolioChartsStatus'
import { TabBar } from '@/components/chrome/TabBar'
import { TabPicker } from '@/components/chrome/TabPicker'
import { SymbolContextMenu } from '@/components/chrome/SymbolContextMenu'
import { WorkspaceHeader, WorkspaceSidebar } from '@/components/chrome/WorkspaceNavigation'
import { isTextEntry } from '@/lib/shortcuts'
import { useControllerNavigation } from '@/input/useControllerNavigation'
import { DashboardPage } from '@/pages/DashboardPage'
import { FocusDashboardPage } from '@/pages/FocusDashboardPage'
import { BacktestPage } from '@/pages/BacktestPage'
import { CardsPage } from '@/pages/CardsPage'
import { CalendarPage } from '@/pages/CalendarPage'
import { ChartsPage } from '@/pages/ChartsPage'
import { BitcoinPage } from '@/pages/BitcoinPage'
import { EthPage } from '@/pages/EthPage'
import { BmnrPage } from '@/pages/BmnrPage'
import { SofiPage } from '@/pages/SofiPage'
import { HoodPage } from '@/pages/HoodPage'
import { PltrPage } from '@/pages/PltrPage'
import { HimsPage } from '@/pages/HimsPage'
import { MuPage } from '@/pages/MuPage'
import { GooglPage } from '@/pages/GooglPage'
import { NvdaPage } from '@/pages/NvdaPage'
import { AnthropicPage } from '@/pages/AnthropicPage'
import { AmznPage } from '@/pages/AmznPage'
import { AvgoPage } from '@/pages/AvgoPage'
import { HomebuildersPage } from '@/pages/HomebuildersPage'
import { SemiconductorsPage } from '@/pages/SemiconductorsPage'
import { VstPage } from '@/pages/VstPage'
import { MoneyPage } from '@/pages/MoneyPage'
import { BondsPage } from '@/pages/BondsPage'
import { ForexPage } from '@/pages/ForexPage'
import { GoldPage } from '@/pages/GoldPage'
import { OilPage } from '@/pages/OilPage'
import { MemoryPage } from '@/pages/MemoryPage'
import { CryptoPage } from '@/pages/CryptoPage'
import { DictionaryPage } from '@/pages/DictionaryPage'
import { FundamentalsPage } from '@/pages/FundamentalsPage'
import { ScorecardPage } from '@/pages/ScorecardPage'
import { DefeatBetaPage } from '@/pages/DefeatBetaPage'
import { EtfPage } from '@/pages/EtfPage'
import { HeatmapPage } from '@/pages/HeatmapPage'
import { InstitutionsPage } from '@/pages/InstitutionsPage'
import { GlobalPage } from '@/pages/GlobalPage'
import { PersonalFinancePage } from '@/pages/PersonalFinancePage'
import { PortfolioPage } from '@/pages/PortfolioPage'
import { NewsPage } from '@/pages/NewsPage'
import { NewsLitePage } from '@/pages/NewsLitePage'
import { OptionsPage } from '@/pages/OptionsPage'
import { ProjectionsPage } from '@/pages/ProjectionsPage'
import { PreMarketPage } from '@/pages/PreMarketPage'
import { MarketCapPage } from '@/pages/MarketCapPage'
import { PricePage } from '@/pages/PricePage'
import { QuantPage } from '@/pages/QuantPage'
import { AlgosPage } from '@/pages/AlgosPage'
import { TechnicalScreenPage } from '@/pages/TechnicalScreenPage'
import { IpoPage } from '@/pages/IpoPage'
import { PoliticsPage } from '@/pages/PoliticsPage'
import { BetaPage } from '@/pages/BetaPage'
import { TradingVolumesPage } from '@/pages/TradingVolumesPage'
import { UpDownPage } from '@/pages/UpDownPage'
import { ValuationPage } from '@/pages/ValuationPage'
import { MacroPage } from '@/pages/MacroPage'
import { EconomicPage } from '@/pages/EconomicPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { StocksPage } from '@/pages/StocksPage'
import { StockDiscoveryPage } from '@/pages/StockDiscoveryPage'
import { YouTubePlayer } from '@/components/youtube/YouTubePlayer'
import { YouTubePage } from '@/pages/YouTubePage'
import { useDataHealth } from '@/stores/dataHealth'
import { useChartsStore } from '@/stores/charts'
import { useFundamentalsStore } from '@/stores/fundamentals'
import { useOptionsPage } from '@/stores/options'
import { useStocksPage } from '@/stores/stocks'
import { useValuationPage } from '@/stores/valuation'
import { useSettingsNavigation } from '@/stores/settingsNavigation'
import { useNavigation } from '@/stores/navigation'
import { useAuthPrompt } from '@/stores/authPrompt'
import { useObscureMode } from '@/stores/obscureMode'
import { isMobileTerminal } from '@/mobile/client'
import { MobileAgentsPage, MobileBrowserPage, MobileHeader } from '@/mobile/MobileShell'
import { MobileNavigation } from '@/mobile/MobileNavigation'
import { reloadedPage, standaloneWebApp, useBrowserHistory } from '@/mobile/useBrowserHistory'

const TAB_BY_ID = new Map(TABS.map((tab) => [tab.id, tab]))
const DEFAULT_TAB_ORDER = TABS.map((tab) => tab.id)

export function App() {
  const mobile = isMobileTerminal()
  const isMac = window.api.platform === 'darwin'
  const settingsQuery = useSettings()
  const settings = settingsQuery.data?.data
  const enabledLabs = settings?.enabledLabs
  // A phone browser reload keeps the page it showed.
  const [tabOverride, setActiveTab] = useState<string | undefined>(() => mobile ? reloadedPage() : undefined)
  const initialPage = resolveMainPage(settings?.mainPage, settings?.tabOrder ?? DEFAULT_TAB_ORDER, settings?.hiddenTabs ?? [], enabledLabs)
  const selectedTab = tabOverride && isLabPageEnabled(tabOverride, enabledLabs) ? tabOverride : initialPage
  useEffect(() => {
    if (!settingsQuery.isPending) setActiveTab(current => current && isLabPageEnabled(current, enabledLabs) ? current : initialPage)
  }, [enabledLabs, initialPage, settingsQuery.isPending])
  useEffect(() => {
    let disposed = false
    const open = () => {
      useSettingsNavigation.getState().openDiagnostics()
      setActiveTab('settings')
    }
    const unsubscribe = window.api.onOpenDiagnostics(open)
    void window.api.diagnosticsInitial().then(requested => { if (requested && !disposed) open() }).catch(() => undefined)
    return () => { disposed = true; unsubscribe() }
  }, [])
  const { command: screenshot, complete: completeScreenshot } = useMcpScreenshot()
  const screenshotPage = screenshot?.page && isLabPageEnabled(screenshot.page, enabledLabs) ? screenshot.page : null
  const activeTab = screenshotPage ?? selectedTab
  useEquityMarketStream(activeTab)
  const auth = useCloudSyncStatus(!mobile)
  const [authDismissed, setAuthDismissed] = useState(false)
  const hideAuthPrompt = useAuthPrompt((state) => state.hidden)
  const authStatus = auth.data?.data
  const authOpen = !mobile && !screenshotPage && !hideAuthPrompt && !authDismissed && auth.isFetchedAfterMount && !authStatus?.signedIn && !authStatus?.demo
  useEffect(() => {
    if (authStatus?.signedIn) setAuthDismissed(false)
  }, [authStatus?.signedIn])
  const recent = useNavigation((state) => state.recent)
  const visit = useNavigation((state) => state.visit)
  useEffect(() => {
    if (!settingsQuery.isPending || tabOverride) visit(selectedTab)
  }, [selectedTab, settingsQuery.isPending, tabOverride, visit])
  const [panels, setPanels] = useState<PanelStatus[]>([])
  const [sourcePath, setSourcePath] = useState('')
  const [reloadProgress, setReloadProgress] = useState<ReloadProgress | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const mobileNavigationOpen = mobile && pickerOpen && !screenshotPage
  const obscured = useObscureMode(state => state.enabled)
  const toggleObscure = useObscureMode(state => state.toggle)
  const [notice, setNotice] = useState('')
  const reloadInFlight = useRef(false)

  const mutateSettings = useSettingsMutation()
  const [savingFavorite, setSavingFavorite] = useState(false)
  const [savingSidebar, setSavingSidebar] = useState(false)
  const toggleSidebar = async () => {
    if (savingSidebar || !settings) return
    setSavingSidebar(true)
    try {
      const result = await mutateSettings({ type: 'setSidebarCollapsed', value: !settings.sidebarCollapsed })
      if (result.errors.length) setNotice(result.errors.map((error) => error.reason).join(' · '))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save sidebar preference.')
    } finally {
      setSavingSidebar(false)
    }
  }
  const favorites = settings?.favoriteTabs ?? []
  const toggleFavorite = useCallback(async () => {
    if (savingFavorite || !settings) return
    setSavingFavorite(true)
    try {
      const result = await mutateSettings({ type: 'setTabFavorite', id: activeTab, favorite: !favorites.includes(activeTab) })
      if (result.errors.length) setNotice(result.errors.map((error) => error.reason).join(' · '))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save favorite.')
    } finally {
      setSavingFavorite(false)
    }
  }, [savingFavorite, settings, mutateSettings, activeTab, favorites])
  const record = useDataHealth((state) => state.record)
  // Start every page's automatic initial load after local settings and holdings settle.
  const warm = useWarmPages(settings, !settingsQuery.isPending, selectedTab, recent,
    settingsQuery.error ?? (settingsQuery.data?.meta.freshness === 'failed' ? settingsQuery.data.meta.failureReason || 'Settings could not load' : undefined))
  const hideCurrent = obscured && (settings?.obscuredTabs ?? []).includes(activeTab)
  const blurCurrent = hideCurrent && !VALUE_MASKED_TABS.includes(activeTab)
  useScreenshotReady(screenshot, activeTab, hideCurrent, warm.active, completeScreenshot)
  // The desktop window stays hidden until the opening page has painted its content.
  useFirstPageRender(activeTab, !mobile && !settingsQuery.isPending)
  const setFundamentalsSymbol = useFundamentalsStore((state) => state.setSymbol)
  const setOptionsSymbol = useOptionsPage((state) => state.setSymbol)

  /** The tab strip: Settings' order, minus what Settings hides. */
  const visibleTabs = useMemo(() => {
    const order = settings?.tabOrder ?? DEFAULT_TAB_ORDER
    const hidden = new Set(settings?.hiddenTabs ?? [])
    return order.flatMap((id) => {
      const tab = TAB_BY_ID.get(id)
      return tab && isLabPageEnabled(id, settings?.enabledLabs) && (!hidden.has(id) || screenshotPage === id) ? [tab] : []
    })
  }, [settings, screenshotPage])

  // Hiding the page you are standing on has to move you somewhere that still exists.
  useEffect(() => {
    if (screenshotPage || visibleTabs.some((tab) => tab.id === activeTab)) return
    const fallback = visibleTabs.find((tab) => tab.implemented) ?? visibleTabs[0]
    if (fallback) setActiveTab(fallback.id)
  }, [visibleTabs, activeTab, screenshotPage])

  // A shell notice describes what just happened on the page it happened on; leaving it
  // up after a tab switch would mask that page's own health line.
  useEffect(() => setNotice(''), [activeTab])

  // The status callback is handed to every page, so it has to keep one identity; the
  // active tab it labels health records with is read through a ref instead of a closure.
  const activeTabRef = useRef(activeTab)
  activeTabRef.current = activeTab

  /**
   * One status callback per tab, cached so each page sees a stable identity — several
   * pages hold it in an effect's dependency list.
   *
   * The tab id is bound rather than read off `activeTabRef`, because a kept-alive page
   * reports are recorded under their own page. Only the active page can update the
   * footer; a hidden page must not overwrite the current page's status.
   */
  const statusHandlers = useRef(new Map<string, (next: PanelStatus[], path: string) => void>())
  const pageStatuses = useRef(new Map<string, { panels: PanelStatus[]; path: string }>())
  useEffect(() => {
    const saved = pageStatuses.current.get(activeTab)
    setPanels(saved?.panels ?? [])
    setSourcePath(saved?.path ?? '')
  }, [activeTab])
  // Read through a ref rather than closed over: the handlers are cached for the life of
  // the session, so a cached one would go on calling whichever `record` existed when it
  // was first created.
  const recordRef = useRef(record)
  recordRef.current = record
  const statusFor = useCallback((tabId: string) => {
    const cached = statusHandlers.current.get(tabId)
    if (cached) return cached
    const handler = (next: PanelStatus[], path: string) => {
      pageStatuses.current.set(tabId, { panels: next, path })
      recordRef.current(tabId, next)
      if (activeTabRef.current !== tabId) return
      setPanels(next)
      setSourcePath(path)
    }
    statusHandlers.current.set(tabId, handler)
    return handler
  }, [])

  const setChartsSymbol = useChartsStore((state) => state.setSymbol)
  const setStocksSymbol = useStocksPage((state) => state.setSymbol)

  /**
   * A page handing a symbol to another page. Stocks uses it for Fundamentals and Options;
   * the Heatmap's double-click uses the Charts branch, as `_p17_open_symbol_in_charts`
   * does — set the target page's symbol first, then switch, so it mounts already loading
   * the right ticker.
   */
  const handleStocksNavigate = useCallback((tabId: string, symbol?: string) => {
    if (!visibleTabs.some((tab) => tab.id === tabId)) {
      setNotice('This page is hidden. Show it in Settings to open it.')
      return
    }
    if (symbol) useNavigation.getState().setSymbol(symbol)
    if (tabId === 'stocks' && symbol) setStocksSymbol(symbol)
    if (tabId === 'fundamentals' && symbol) setFundamentalsSymbol(symbol)
    if (tabId === 'options' && symbol) {
      setOptionsSymbol(symbol)
      useOptionsPage.getState().setTab('chain')
      useOptionsPage.getState().setLoaded(true)
    }
    if (tabId === 'charts' && symbol) setChartsSymbol(symbol)
    if (tabId === 'valuation' && symbol) useValuationPage.getState().setTicker(symbol)
    setActiveTab(tabId)
  }, [setStocksSymbol, setFundamentalsSymbol, setOptionsSymbol, setChartsSymbol, visibleTabs])

  // Keep agent navigation active even when its page is not mounted.
  const agents = useAgents(true, !mobile)
  const notifications = useNotifications()
  const unreadNotifications = notifications.data?.data.notifications.filter(notification => !notification.read).length ?? 0
  useEffect(() => window.api.onNotificationClicked(() => handleStocksNavigate('notifications')), [handleStocksNavigate])
  const agentCommand = useAgentCommand()
  const handledNavigation = useRef('')
  useEffect(() => {
    const navigation = agents.data?.data.navigation
    if (!navigation || handledNavigation.current === navigation.id) return
    handledNavigation.current = navigation.id
    const available = visibleTabs.some(tab => tab.id === navigation.page)
    if (available) handleStocksNavigate(navigation.page, navigation.symbol)
    void agentCommand({ type: 'navigationResult', id: navigation.id,
      error: available ? undefined : 'This page is hidden. Show it in Settings to open it.' }).catch(error => setNotice(String(error)))
  }, [agents.data, visibleTabs, handleStocksNavigate, agentCommand])

  const reload = useCallback(async () => {
    if (reloadInFlight.current) return
    reloadInFlight.current = true
    setReloadProgress({ phase: 'mounted' })
    try {
      await warm.reload(activeTabRef.current, setReloadProgress)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      reloadInFlight.current = false
      setReloadProgress(null)
    }
  }, [warm.reload])

  const workspaceTabs = useMemo(() => pagesInVisualOrder(visibleTabs), [visibleTabs])

  /**
   * Back/forward history for this session. Every page change is recorded here, whatever
   * caused it (sidebar, picker, shortcuts, another page or an agent), except the steps
   * the history itself makes.
   */
  const [history, setHistory] = useState<PageHistory>(EMPTY_PAGE_HISTORY)
  const historyRef = useRef(history)
  historyRef.current = history
  const steppingHistory = useRef(false)
  const previousPage = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (settingsQuery.isPending) return
    const previous = previousPage.current
    previousPage.current = selectedTab
    if (steppingHistory.current) {
      steppingHistory.current = false
      return
    }
    if (previous && previous !== selectedTab) setHistory(current => pushPageHistory(current, previous))
  }, [selectedTab, settingsQuery.isPending])
  const pageAvailable = useCallback((id: string) => visibleTabs.some(tab => tab.id === id && tab.implemented), [visibleTabs])
  const stepHistory = useCallback((direction: -1 | 1) => {
    const step = stepPageHistory(historyRef.current, activeTabRef.current, direction, pageAvailable)
    if (!step) return
    steppingHistory.current = true
    setHistory(step.history)
    setActiveTab(step.page)
  }, [pageAvailable])
  // Phone browsers: Back steps through pages and closes Workspaces instead of leaving the app.
  const mobileCanGoBack = useBrowserHistory({
    enabled: mobile && !settingsQuery.isPending && !screenshotPage,
    page: activeTab, setPage: setActiveTab, sheetOpen: mobileNavigationOpen, setSheetOpen: setPickerOpen, available: pageAvailable,
  })
  const canGoBack = history.back.some(id => id !== activeTab && pageAvailable(id))
  const canGoForward = history.forward.some(id => id !== activeTab && pageAvailable(id))
  const favoriteShortcuts = useMemo(() => favoriteShortcutPages(favorites, visibleTabs), [favorites, visibleTabs])

  /** Step through visible pages, wrapping at both ends. */
  const stepTab = useCallback(
    (direction: -1 | 1) => {
      const next = adjacentPage(workspaceTabs, activeTabRef.current, direction)
      if (next) setActiveTab(next)
    },
    [workspaceTabs],
  )

  useControllerNavigation({
    enabled: !screenshotPage && !authOpen,
    stepPage: stepTab,
    togglePicker: () => setPickerOpen(open => !open),
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || authOpen) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPickerOpen((open) => !open)
        return
      }

      // Ctrl+Tab and Ctrl+PgUp/PgDn cycle regardless of what has focus, but not over the open picker.
      if (event.key === 'Tab' && event.ctrlKey && !event.altKey) {
        if (pickerOpen) return
        event.preventDefault()
        stepTab(event.shiftKey ? -1 : 1)
        return
      }
      if ((event.key === 'PageUp' || event.key === 'PageDown') && event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
        if (pickerOpen) return
        event.preventDefault()
        stepTab(event.key === 'PageUp' ? -1 : 1)
        return
      }

      // Back/forward: Alt+←/→ on Windows and Linux, ⌘[ / ⌘] on macOS (Option+arrows move by word there).
      const historyDirection = isMac
        ? event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && (event.key === '[' || event.key === ']') ? (event.key === '[' ? -1 : 1) : 0
        : event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') ? (event.key === 'ArrowLeft' ? -1 : 1) : 0
      if (historyDirection) {
        if (pickerOpen) return
        event.preventDefault()
        stepHistory(historyDirection)
        return
      }

      // Ctrl/⌘+1…9 open favorites in sidebar order.
      if ((isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) && !event.altKey && !event.shiftKey && /^[1-9]$/.test(event.key)) {
        const page = favoriteShortcuts[Number(event.key) - 1]
        if (!page) return
        event.preventDefault()
        setPickerOpen(false)
        setActiveTab(page)
        return
      }

      if (event.key === 'F5' || (isMac && event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'r')) {
        event.preventDefault()
        void reload()
        return
      }

      if (event.key === 'H' || event.key === 'h') {
        if ((event.ctrlKey || (isMac && event.metaKey)) && event.shiftKey) {
          event.preventDefault()
          toggleObscure()
        }
        return
      }

      if (event.key === 'Escape') {
        if (pickerOpen) {
          event.preventDefault()
          setPickerOpen(false)
        } else if (isTextEntry(event.target)) {
          // Leave the field without changing pages, as `_dismiss_main_window_text_input`
          // does. The input's own Escape handler has already reverted its draft.
          ;(event.target as HTMLElement).blur()
        }
        return
      }

      if (event.ctrlKey || event.altKey || event.metaKey) return

      if (event.key === '`') {
        event.preventDefault()
        // Typing into a field first exits it, then opens the picker.
        if (isTextEntry(event.target)) (event.target as HTMLElement).blur()
        setPickerOpen((open) => !open)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isMac, pickerOpen, reload, stepTab, stepHistory, favoriteShortcuts, toggleObscure, authOpen])

  // Mouse side buttons step through history, like a browser.
  useEffect(() => {
    if (mobile || screenshotPage || authOpen) return
    const onMouseUp = (event: MouseEvent) => {
      if (event.button !== 3 && event.button !== 4) return
      event.preventDefault()
      stepHistory(event.button === 3 ? -1 : 1)
    }
    window.addEventListener('mouseup', onMouseUp)
    return () => window.removeEventListener('mouseup', onMouseUp)
  }, [mobile, screenshotPage, authOpen, stepHistory])

  const visibleIds = useMemo(() => visibleTabs.map((tab) => tab.id), [visibleTabs])
  const renderCachedPage = useCallback((tabId: string) => renderPage({
    tabId,
    visibleTabs,
    active: tabId === activeTab && !hideCurrent && !pickerOpen,
    onStatusChange: statusFor(tabId),
    onNavigate: handleStocksNavigate,
    onSelectTab: setActiveTab,
    agentFavorite: favorites.includes('agents'),
    savingFavorite: savingFavorite || !settings,
    onToggleFavorite: toggleFavorite,
    obscuredPages: obscured ? settings?.obscuredTabs : undefined,
  }), [statusFor, handleStocksNavigate, activeTab, hideCurrent, pickerOpen, favorites, savingFavorite, settings, toggleFavorite, obscured, visibleTabs])

  return (
    <div className={`terminal-shell flex h-full flex-col bg-bg ${isMac ? 'platform-mac' : ''}`}>
      {mobile ? <MobileHeader label={TAB_BY_ID.get(activeTab)?.label ?? 'Budget Terminal'}
        navigationOpen={mobileNavigationOpen} onToggleNavigation={() => setPickerOpen(open => !open)}
        onReload={() => void reload()} reloadProgress={reloadProgress}
        onToggleObscure={toggleObscure} obscured={obscured}
        favorite={favorites.includes(activeTab)} savingFavorite={savingFavorite || !settings}
        onToggleFavorite={!settingsQuery.isPending && workspaceFor(activeTab) ? () => void toggleFavorite() : undefined}
        onBack={mobileCanGoBack && standaloneWebApp() ? () => window.history.back() : undefined} /> : <TabBar
        onOpenPicker={() => setPickerOpen(true)}
        canGoBack={canGoBack && !screenshotPage}
        canGoForward={canGoForward && !screenshotPage}
        onStepHistory={stepHistory}
        onReload={() => void reload()}
        reloadProgress={reloadProgress}
        clockCountry={settings?.clockCountry ?? 'US'}
        time12h={settings?.time12h ?? true}
        obscured={obscured}
        obscurePageCount={settings?.obscuredTabs.length}
        onToggleObscure={toggleObscure}
        demo={authStatus?.demo}
        agentChatAvailable={!screenshotPage && !pickerOpen && !(obscured && (settings?.obscuredTabs ?? []).includes('agents'))}
      />}

      {mobileNavigationOpen && <MobileNavigation tabs={workspaceTabs} activeTab={activeTab}
        onSelect={id => {
          setActiveTab(id)
          setPickerOpen(false)
        }} />}

      <div className={`terminal-workspace min-h-0 flex-1 ${mobileNavigationOpen ? 'hidden' : 'flex'}`}>
        {!mobile && <WorkspaceSidebar
          tabs={visibleTabs} activeTab={activeTab} onSelectTab={setActiveTab} favorites={favorites} recent={recent}
          favoriteShortcuts={favoriteShortcuts}
          collapsed={settings?.sidebarCollapsed ?? false} onToggleCollapsed={() => void toggleSidebar()}
          isMac={isMac}
          saving={savingSidebar || !settings}
          unreadNotifications={screenshotPage ? 0 : unreadNotifications}
        />}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!settingsQuery.isPending && (activeTab !== 'agents' || mobile) && <WorkspaceHeader tabs={visibleTabs} activeTab={activeTab} onSelectTab={setActiveTab}
            isMac={isMac} mobile={mobile}
            favorite={favorites.includes(activeTab)} onToggleFavorite={() => void toggleFavorite()}
            saving={savingFavorite || !settings} />}
          <div className="relative flex min-h-0 flex-1 flex-col">
            {/* Finance pages keep their controls usable and mask numbers in their own subtrees. */}
            <div data-terminal-content=""
              aria-hidden={blurCurrent}
              inert={blurCurrent}
              className={`flex min-h-0 flex-1 flex-col ${
                blurCurrent ? 'pointer-events-none blur-md select-none' : ''
              }`}
            >
              {(!settingsQuery.isPending || tabOverride || screenshotPage) && (
                <PageCache activeTab={activeTab} retainedTab={screenshotPage ? selectedTab : undefined} visibleIds={visibleIds} renderPage={renderCachedPage} />
              )}
            </div>

            {blurCurrent ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <p className="border border-border-strong bg-surface px-3 py-2 text-2xs text-text-muted">
                  {mobile ? 'This page is obscured. Tap the privacy button to reveal it.' : <>This page is obscured. Press {isMac ? '⌘⇧H' : 'Ctrl+Shift+H'} to reveal it.</>}
                </p>
              </div>
            ) : null}
          </div>

        </div>
      </div>

      {!mobile && <YouTubePlayer pageActive={activeTab === 'youtube'} onReturn={() => setActiveTab('youtube')}
        suppressed={Boolean(screenshotPage) || (obscured && (settings?.obscuredTabs ?? []).includes('youtube'))} />}

      {/* Keep chart observers mounted without a visible bottom strip. API usage is polled only where it is shown. */}
      {!mobile && <div hidden>
        <StatusBar
          portfolioCharts={<PortfolioChartsStatus enabled={!settingsQuery.isPending} />}
          panels={panels}
          sourcePath={sourcePath}
          notice={notice}
          warming={
            warm.active
              ? `Loading pages (${warm.done}/${warm.total} complete): ${warm.label}...${warm.failed ? ` · ${warm.failed} failed` : ''}${warm.degraded ? ` · ${warm.degraded} incomplete` : ''}`
              : warm.failed || warm.degraded ? `${warm.failed} startup load(s) failed · ${warm.degraded} incomplete. Open Settings for details.` : ''
          }
        />
      </div>}

      {!mobile && pickerOpen && !screenshotPage ? (
        <TabPicker
          tabs={visibleTabs.map((tab) => ({ ...tab }))}
          recent={recent}
          onSelect={(id) => {
            setPickerOpen(false)
            if (TAB_BY_ID.get(id)?.implemented) setActiveTab(id)
          }}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}
      {!mobile && <SymbolContextMenu visibleTabIds={visibleIds} onNavigate={handleStocksNavigate}
        enabled={!screenshotPage && !pickerOpen && !authOpen && !blurCurrent} />}
      {authOpen && <AuthPopup status={authStatus}
        statusError={auth.error ? 'Could not check your account. Please try again.' : auth.data?.meta.failureReason}
        onRetry={() => { void auth.refetch() }} onContinue={() => setAuthDismissed(true)}
        onDontShowAgain={() => useAuthPrompt.getState().setHidden(true)} />}
    </div>
  )
}

/** Defensive fallback for an unknown page id. */
function PlaceholderPage({ tabId }: { tabId: string }) {
  const label = TABS.find((tab) => tab.id === tabId)?.label ?? tabId
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center">
      <p className="text-2xs text-text-dim">{label} is unavailable.</p>
    </div>
  )
}

/**
 * One page, by tab id. Lifted out of `App` so the keep-alive host can render the same
 * chain for a hidden page as for the one on screen.
 */
function renderPage({
  tabId,
  visibleTabs,
  active,
  onStatusChange,
  onNavigate,
  onSelectTab,
  agentFavorite,
  savingFavorite,
  onToggleFavorite,
  obscuredPages,
}: {
  tabId: string
  visibleTabs: typeof TABS
  active: boolean
  onStatusChange: (panels: PanelStatus[], sourcePath: string) => void
  onNavigate: (tabId: string, symbol?: string) => void
  onSelectTab: (tabId: string) => void
  agentFavorite: boolean
  savingFavorite: boolean
  onToggleFavorite: () => void
  obscuredPages?: readonly string[]
}) {
  const maskNumbers = obscuredPages?.includes(tabId) ?? false
  return (
    tabId === 'agents' ? (
      isMobileTerminal() ? <MobileAgentsPage /> : <AgentsPage onStatusChange={onStatusChange} favorite={agentFavorite} savingFavorite={savingFavorite} onToggleFavorite={onToggleFavorite} />
    ) : tabId === 'notifications' ? (
      <NotificationsPage onStatusChange={onStatusChange} />
    ) : tabId === 'browser' ? (
      isMobileTerminal() ? <MobileBrowserPage /> : <BrowserPage active={active} onStatusChange={onStatusChange} />
    ) : tabId === 'articles' ? (
      <ArticlesPage onStatusChange={onStatusChange} />
    ) : tabId === 'dashboard' || tabId === 'dashboard-2' || tabId === 'dashboard-lite' ? (
      <DashboardPage onStatusChange={onStatusChange} newsFocused={tabId === 'dashboard-2'} lite={tabId === 'dashboard-lite'} />
    ) : tabId === FOCUS_DASHBOARD_TAB_ID ? (
      <FocusDashboardPage tabs={visibleTabs} onSelectTab={onSelectTab} obscuredPages={obscuredPages} />
    ) : tabId === 'global' ? (
      <GlobalPage onStatusChange={onStatusChange} />
    ) : tabId === 'portfolio' ? (
      <NumberPrivacy value={maskNumbers}>
        <PortfolioPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
      </NumberPrivacy>
    ) : tabId === 'cards' ? (
      <CardsPage onStatusChange={onStatusChange} onNavigate={onSelectTab} />
    ) : tabId === 'personal-finance' ? (
      <NumberPrivacy value={maskNumbers}>
        <PersonalFinancePage onStatusChange={onStatusChange} />
      </NumberPrivacy>
    ) : tabId === 'pre-market' ? (
      <PreMarketPage onStatusChange={onStatusChange} />
    ) : tabId === 'up-down' ? (
      <UpDownPage onStatusChange={onStatusChange} />
    ) : tabId === 'trading-volumes' ? (
      <TradingVolumesPage onStatusChange={onStatusChange} />
    ) : tabId === 'beta' ? (
      <BetaPage onStatusChange={onStatusChange} />
    ) : tabId === 'market-cap' ? (
      <MarketCapPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'price' ? (
      <PricePage onStatusChange={onStatusChange} />
    ) : tabId === 'news' ? (
      <NewsPage onStatusChange={onStatusChange} />
    ) : tabId === 'news-lite' ? (
      <NewsLitePage onStatusChange={onStatusChange} />
    ) : tabId === 'calendar' ? (
      <CalendarPage onStatusChange={onStatusChange} />
    ) : tabId === 'heatmap' ? (
      <HeatmapPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'etf' ? (
      <EtfPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'forex' ? (
      <ForexPage onStatusChange={onStatusChange} />
    ) : tabId === 'crypto' ? (
      <CryptoPage onStatusChange={onStatusChange} />
    ) : tabId === 'bitcoin' ? (
      <BitcoinPage onStatusChange={onStatusChange} />
    ) : tabId === 'eth' ? (
      <EthPage onStatusChange={onStatusChange} />
    ) : tabId === 'bmnr' ? (
      <BmnrPage onStatusChange={onStatusChange} />
    ) : tabId === 'sofi' ? (
      <SofiPage onStatusChange={onStatusChange} />
    ) : tabId === 'vst' ? (
      <VstPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'avgo' ? (
      <AvgoPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'homebuilders' ? (
      <HomebuildersPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'semiconductors' ? (
      <SemiconductorsPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'mu' ? (
      <MuPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'googl' ? (
      <GooglPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'nvda' ? (
      <NvdaPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'anthropic' ? (
      <AnthropicPage onStatusChange={onStatusChange} />
    ) : tabId === 'amzn' ? (
      <AmznPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'hims' ? (
      <HimsPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'hood' ? (
      <HoodPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'pltr' ? (
      <PltrPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'sp500' ? (
      <Sp500Page onStatusChange={onStatusChange} />
    ) : tabId === 'sp500-map' ? (
      <Sp500MapPage onStatusChange={onStatusChange} />
    ) : tabId === 'gold' ? (
      <GoldPage onStatusChange={onStatusChange} />
    ) : tabId === 'oil' ? (
      <OilPage onStatusChange={onStatusChange} />
    ) : tabId === 'memory' ? (
      <MemoryPage onStatusChange={onStatusChange} />
    ) : tabId === 'dictionary' ? (
      <DictionaryPage onStatusChange={onStatusChange} />
    ) : tabId === 'money' ? (
      <MoneyPage onStatusChange={onStatusChange} />
    ) : tabId === 'bonds' ? (
      <BondsPage onStatusChange={onStatusChange} />
    ) : tabId === 'charts' ? (
      <ChartsPage onStatusChange={onStatusChange} />
    ) : tabId === 'stocks' ? (
      <StocksPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'stock-discovery' ? (
      <StockDiscoveryPage active={active} onStatusChange={onStatusChange} />
    ) : tabId === 'fundamentals' ? (
      <FundamentalsPage onStatusChange={onStatusChange} />
    ) : tabId === 'scorecard' ? (
      <ScorecardPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'defeatbeta' ? (
      <DefeatBetaPage active={active} onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'valuation' ? (
      <ValuationPage onStatusChange={onStatusChange} />
    ) : tabId === 'macro' ? (
      <MacroPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'economic' ? (
      <EconomicPage onStatusChange={onStatusChange} />
    ) : tabId === 'options' ? (
      <OptionsPage onStatusChange={onStatusChange} />
    ) : tabId === 'projections' ? (
      <ProjectionsPage onStatusChange={onStatusChange} />
    ) : tabId === 'ipo' ? (
      <IpoPage onStatusChange={onStatusChange} />
    ) : tabId === 'polymarket' ? (
      <PolymarketPage active={active} onStatusChange={onStatusChange} />
    ) : tabId === 'politics' ? (
      <PoliticsPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'backtest' ? (
      <BacktestPage onStatusChange={onStatusChange} />
    ) : tabId === 'algos' ? (
      <AlgosPage onStatusChange={onStatusChange} />
    ) : tabId === 'quant' ? (
      <QuantPage onStatusChange={onStatusChange} />
    ) : tabId === 'technical-screen' ? (
      <TechnicalScreenPage onStatusChange={onStatusChange} onNavigate={onNavigate} />
    ) : tabId === 'youtube' ? (
      <YouTubePage onStatusChange={onStatusChange} />
    ) : tabId === 'institutions' ? (
      <InstitutionsPage onStatusChange={onStatusChange} />
    ) : tabId === SETTINGS_TAB_ID ? (
      <SettingsPage active={active} onStatusChange={onStatusChange} />
    ) : (
      <PlaceholderPage tabId={tabId} />
    )
  )
}
