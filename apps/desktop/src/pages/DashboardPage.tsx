import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { Envelope, OptionBucket } from '@shared/contract'
import { api } from '@/api/client'
import { useMacroCharts } from '@/api/dashboardQueries'
import { MACRO_SYMBOLS } from '@shared/contract'
import { useChart, useNews, useOptions, usePortfolio, useQuotes, useTargets } from '@/api/queries'
import { ChartPanel } from '@/components/dashboard/ChartPanel'
import { DashboardLite, DashboardLiteNews } from '@/components/dashboard/DashboardLite'
import { MacroBar } from '@/components/dashboard/MacroBar'
import { NewsPanel } from '@/components/dashboard/NewsPanel'
import { DashboardLiteOptions, OptionsPanel } from '@/components/dashboard/OptionsPanel'
import { PortfolioPanel } from '@/components/dashboard/PortfolioPanel'
import { PortfolioPiePanel } from '@/components/dashboard/PortfolioPiePanel'
import { PortfolioHeatmapPanel } from '@/components/dashboard/PortfolioHeatmapPanel'
import { TargetsPanel } from '@/components/dashboard/TargetsPanel'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { Button } from '@/components/ui/Button'
import { Panel } from '@/components/ui/Panel'
import { Splitter } from '@/components/ui/Splitter'
import { Exposure } from '@/components/portfolio/Exposure'
import { buildPositionRows } from '@shared/portfolioMath'
import { dashboardViews, useDashboard } from '@/stores/dashboard'
import { AgentsPage } from '@/lib/lazyPages'
import { isMobileTerminal } from '@/mobile/client'
import { MobileAgentsPage } from '@/mobile/MobileShell'
import '@/components/dashboard/ChartPanel.css'
import '@/styles/personalDashboard.css'

/** Show a panel's warning dot only when something actually went wrong. */
function warningOf(envelope: Envelope<unknown> | undefined): string | undefined {
  if (!envelope) return undefined
  const { freshness, failureReason } = envelope.meta
  if (freshness === 'fresh' || freshness === 'cached') return undefined
  return failureReason || freshness
}

export function DashboardPage({
  onStatusChange,
  onNavigate,
  newsFocused = false,
  lite = false,
}: {
  onStatusChange: (panels: PanelStatus[], sourcePath: string) => void
  onNavigate?: (tabId: string, ticker?: string) => void
  /** Dashboard 2 places Agents in the center and the portfolio heatmap on the right. */
  newsFocused?: boolean
  lite?: boolean
}) {
  const [showAgentsAnyway, setShowAgentsAnyway] = useState(false)
  const {
    center, setCenter, swapCharts, toggleCharts,
    symbol,
    timeframe,
    indicators,
    autoFollow,
    portfolioId,
    leftWidth,
    optionsWidth,
    agentsWidth: heatmapWidth,
    setSymbol,
    setTimeframe,
    toggleIndicator,
    toggleAutoFollow,
    setPortfolioId,
    setLeftWidth,
    setOptionsWidth,
    setAgentsWidth: setHeatmapWidth,
  } = useDashboard()
  const [agentPanels, setAgentPanels] = useState<PanelStatus[]>([])
  const [heatmapPanels, setHeatmapPanels] = useState<PanelStatus[]>([])

  const layoutRef = useRef<HTMLDivElement>(null)

  const portfolioQuery = usePortfolio()
  const portfolios = portfolioQuery.data?.data.portfolios ?? []
  const selected = useMemo(() => {
    const wanted = portfolioId ?? portfolioQuery.data?.data.activeId
    return portfolios.find((entry) => entry.id === wanted) ?? portfolios[0] ?? null
  }, [portfolios, portfolioId, portfolioQuery.data])

  const holdings = useMemo(() => selected?.tickers ?? [], [selected])

  const quotesQuery = useQuotes(holdings, !newsFocused)
  const chartQuery = useChart(newsFocused ? '' : symbol, timeframe)
  const optionsQuery = useOptions(newsFocused ? '' : symbol)
  const targetsQuery = useTargets(newsFocused ? [] : holdings)
  const showNews = !newsFocused || (center === 'News' && !isMobileTerminal())
  const newsQuery = useNews(showNews ? holdings : [], !newsFocused)
  const macroCharts = useMacroCharts(!newsFocused)
  const macroChartStatus = useMemo(() => macroCharts.map((query, index) => ({
    label: `${MACRO_SYMBOLS[index].label} history`,
    envelope: query.data, error: query.error, enabled: query.isEnabled,
    loading: query.isFetching,
  })), [macroCharts])

  const buckets: OptionBucket[] = optionsQuery.data?.data.buckets ?? []

  // Report panel health upward so the status bar can show the worst of it.
  useEffect(() => {
    onStatusChange(
      [
        { label: 'Holdings', envelope: portfolioQuery.data, error: portfolioQuery.error, enabled: portfolioQuery.isEnabled, loading: portfolioQuery.isFetching },
        { label: 'Quotes', envelope: quotesQuery.data, error: quotesQuery.error, enabled: quotesQuery.isEnabled, loading: quotesQuery.isFetching },
        ...(!newsFocused ? [
          { label: 'Chart', envelope: chartQuery.data, error: chartQuery.error, enabled: chartQuery.isEnabled, loading: chartQuery.isFetching },
          { label: 'Options', envelope: optionsQuery.data, error: optionsQuery.error, enabled: optionsQuery.isEnabled, loading: optionsQuery.isFetching },
        ] : [...(center === 'Agents' ? agentPanels : []), ...heatmapPanels]),
        ...(!newsFocused ? [{ label: 'Targets', envelope: targetsQuery.data, error: targetsQuery.error, enabled: targetsQuery.isEnabled, loading: targetsQuery.isFetching }] : []),
        ...(showNews ? [{ label: 'News', envelope: newsQuery.data, error: newsQuery.error, enabled: newsQuery.isEnabled, loading: newsQuery.isFetching }] : []),
        ...(!newsFocused ? macroChartStatus : []),
      ],
      portfolioQuery.data?.data.sourcePath ?? '',
    )
  }, [
    onStatusChange,
    newsFocused,
    center, showNews,
    agentPanels,
    heatmapPanels,
    portfolioQuery.data,
    portfolioQuery.error,
    portfolioQuery.isFetching,
    quotesQuery.data,
    quotesQuery.error,
    quotesQuery.isFetching,
    chartQuery.data,
    chartQuery.error,
    chartQuery.isFetching,
    optionsQuery.data,
    optionsQuery.error,
    optionsQuery.isFetching,
    targetsQuery.data,
    targetsQuery.error,
    targetsQuery.isFetching,
    newsQuery.data,
    newsQuery.error,
    newsQuery.isFetching,
    macroChartStatus,
  ])

  const selectTicker = useCallback(
    (ticker: string) => {
      if (autoFollow) setSymbol(ticker)
    },
    [autoFollow, setSymbol],
  )

  const exportOptions = useCallback(async () => {
    if (!buckets.length) return
    const lines = [`Top options by volume - ${symbol}`, '']
    for (const bucket of buckets) {
      lines.push(`${bucket.label} (expiry ${bucket.expiration || 'n/a'})`)
      lines.push('Ticker,Type,Strike,Expiration,Price,Volume,OpenInterest')
      for (const row of bucket.rows) {
        lines.push(
          [
            row.ticker,
            row.type,
            row.strike.toFixed(1),
            row.expiration,
            row.lastPrice.toFixed(2),
            row.volume,
            row.openInterest,
          ].join(','),
        )
      }
      lines.push('')
    }
    await api.saveText(`${symbol}_top_options.csv`, lines.join('\n'))
  }, [buckets, symbol])

  const dragLeft = useCallback(
    (clientX: number) => {
      const bounds = layoutRef.current?.getBoundingClientRect()
      if (bounds) setLeftWidth(clientX - bounds.left)
    },
    [setLeftWidth],
  )

  const dragRight = useCallback(
    (clientX: number) => {
      const bounds = layoutRef.current?.getBoundingClientRect()
      if (!bounds) return
      if (newsFocused) setHeatmapWidth(bounds.right - clientX)
      else setOptionsWidth(bounds.right - clientX)
    },
    [newsFocused, setHeatmapWidth, setOptionsWidth],
  )

  const mobilePortfolio = newsFocused && isMobileTerminal()
  const selectPortfolioTicker = lite && !autoFollow ? undefined : selectTicker
  const holdingsPanel = (
    <PortfolioPanel
      // Sized to its rows (up to half the column) so a short book leaves its space to the panels below.
      className={mobilePortfolio ? 'dashboard-mobile-holdings' : lite ? undefined : 'min-h-24 max-h-[50%] flex-initial'}
      portfolios={portfolios}
      selected={selected}
      quotes={quotesQuery.data?.data.holdings ?? {}}
      loading={portfolioQuery.isLoading || quotesQuery.isLoading}
      warning={lite ? undefined : warningOf(portfolioQuery.data) ?? warningOf(quotesQuery.data)}
      activeTicker={lite ? symbol : undefined}
      onSelectPortfolio={setPortfolioId}
      onSelectTicker={selectPortfolioTicker}
    />
  )
  const targetsPanel = (
    <TargetsPanel
      className={lite ? 'dashboard-lite-targets' : 'min-h-24 flex-[2]'}
      targets={targetsQuery.data?.data.targets ?? []}
      loading={targetsQuery.isLoading}
      warning={lite ? undefined : warningOf(targetsQuery.data)}
      activeTicker={lite ? symbol : undefined}
      onSelectTicker={selectPortfolioTicker}
    />
  )
  const chartPanel = !newsFocused && (
    <ChartPanel
      className={lite ? 'dashboard-lite-chart' : undefined}
      symbol={symbol}
      timeframe={timeframe}
      indicators={indicators}
      payload={chartQuery.data?.data ?? null}
      loading={chartQuery.isLoading}
      failed={chartQuery.data?.meta.freshness === 'failed' || (chartQuery.isError && !chartQuery.data)}
      onLoadSymbol={setSymbol}
      onSetTimeframe={setTimeframe}
      onToggleIndicator={toggleIndicator}
      dashboardActions={lite ? undefined : {
        autoFollow,
        canExport: buckets.some(bucket => bucket.rows.length > 0),
        onToggleAutoFollow: toggleAutoFollow,
        onExportOptions: () => void exportOptions(),
      }}
    />
  )

  if (lite) return (
    <DashboardLite
      market={<MacroBar macro={quotesQuery.data?.data.macro ?? {}} loading={quotesQuery.isLoading} charts={macroCharts} lite />}
      chart={chartPanel}
      options={<DashboardLiteOptions symbol={symbol} buckets={buckets}
        loading={optionsQuery.isLoading} onExport={() => void exportOptions()} />}
      holdings={holdingsPanel}
      targets={targetsPanel}
      news={<DashboardLiteNews items={newsQuery.data?.data.items ?? []} loading={newsQuery.isLoading} />}
      autoFollow={autoFollow}
      onToggleAutoFollow={toggleAutoFollow}
    />
  )

  const portfolioView = {
    portfolio: selected,
    quotes: quotesQuery.data?.data.holdings ?? {},
    loading: portfolioQuery.isLoading || quotesQuery.isLoading,
    warning: portfolioQuery.error?.message ?? quotesQuery.error?.message ?? warningOf(portfolioQuery.data) ?? warningOf(quotesQuery.data),
  }
  const piePanel = <PortfolioPiePanel {...portfolioView} className={mobilePortfolio ? undefined : 'min-h-24 flex-[2]'} />
  const heatmapPanel = <PortfolioHeatmapPanel {...portfolioView} onStatusChange={setHeatmapPanels} />

  if (mobilePortfolio) return (
    <div className="dashboard-2-mobile grid grid-cols-[minmax(0,1fr)] gap-2 p-2">
      {holdingsPanel}
      {piePanel}
      {heatmapPanel}
      <MobileAgentsPage />
    </div>
  )

  const isEmptyProfile =
    !portfolioQuery.isLoading &&
    portfolios.length > 0 &&
    portfolios.every((entry) => !entry.tickers.length && !entry.options.length && entry.cashBalance <= 0)

  const startHerePanel = (
    <Panel title="Start here" className="min-h-0 flex-1">
      <div className="flex flex-1 flex-col justify-between gap-4 overflow-auto p-4 text-xs text-text">
        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-text">Welcome to Budget Terminal</h2>
          <p className="text-2xs leading-relaxed text-text-muted">
            Your records stay on this computer in local JSON files. Start by adding a holding or
            exploring live market tools — you can connect an AI agent later if you want one.
          </p>
        </div>

        <ol className="flex flex-col gap-2">
          <li className="flex items-center justify-between gap-3 border border-border bg-surface-raised px-3 py-2">
            <div>
              <p className="font-medium text-text">1. Add your first holding</p>
              <p className="text-2xs text-text-muted">Track shares, average cost, brokerage cash, and options.</p>
            </div>
            <Button variant="accent" onClick={() => onNavigate?.('portfolio')}>
              Open Portfolio
            </Button>
          </li>
          <li className="flex items-center justify-between gap-3 border border-border bg-surface-raised px-3 py-2">
            <div>
              <p className="font-medium text-text">2. Explore Charts &amp; Heatmap</p>
              <p className="text-2xs text-text-muted">Inspect live price charts, indicators, and index heatmaps.</p>
            </div>
            <Button onClick={() => onNavigate?.('charts')}>Open Charts</Button>
          </li>
          <li className="flex items-center justify-between gap-3 border border-border bg-surface-raised px-3 py-2">
            <div>
              <p className="font-medium text-text">3. Track cash, debt &amp; goals</p>
              <p className="text-2xs text-text-muted">Combine brokerage portfolios with cash, recurring bills, and net-worth targets.</p>
            </div>
            <Button onClick={() => onNavigate?.('personal-finance')}>Personal Finance</Button>
          </li>
          <li className="flex items-center justify-between gap-3 border border-border bg-surface-raised px-3 py-2">
            <div>
              <p className="font-medium text-text">4. Optional: AI Agents or Backup Restore</p>
              <p className="text-2xs text-text-muted">Connect Claude Code, Codex, Grok, or a local model, or restore a backup in Settings.</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button onClick={() => { setCenter('Agents'); setShowAgentsAnyway(true) }}>Agents</Button>
              <Button onClick={() => onNavigate?.('settings')}>Settings</Button>
            </div>
          </li>
        </ol>

        <p className="text-2xs text-text-dim">
          Tip: Press <kbd className="rounded border border-border px-1 text-text-muted">Ctrl K</kbd> /{' '}
          <kbd className="rounded border border-border px-1 text-text-muted">⌘ K</kbd> to jump to any page, or{' '}
          <kbd className="rounded border border-border px-1 text-text-muted">F5</kbd> to reload market data.
        </p>
      </div>
    </Panel>
  )

  return (
    <div ref={layoutRef} className={`dashboard-layout flex min-h-0 flex-1 gap-1 p-1${newsFocused ? ' dashboard-news-layout' : ''}`}>
      {/* Dashboard 2 pairs holdings with their allocation pie; Dashboard keeps targets. */}
      <div
        className="dashboard-holdings flex min-h-0 shrink-0 flex-col gap-1"
        style={{ width: leftWidth }}
      >
        {holdingsPanel}
        {newsFocused ? (swapCharts ? heatmapPanel : piePanel) : targetsPanel}
        {!newsFocused ? (
          <NewsPanel
            className="min-h-24 flex-[3]"
            items={newsQuery.data?.data.items ?? []}
            loading={newsQuery.isLoading}
            warning={warningOf(newsQuery.data)}
          />
        ) : null}
      </div>

      <Splitter onDrag={dragLeft} />

      {/* Dashboard 2 keeps the heatmap and embedded Agents at full height (or Start Here on an empty profile). */}
      <div className="dashboard-market flex min-h-0 min-w-0 flex-1 flex-col gap-1">
        {!newsFocused ? <MacroBar macro={quotesQuery.data?.data.macro ?? {}} loading={quotesQuery.isLoading} charts={macroCharts} /> : null}

        <div className="dashboard-main flex min-h-0 min-w-0 flex-1 gap-1">
          <div className={`flex min-h-0 min-w-0 flex-1 flex-col gap-1 ${newsFocused ? 'dashboard-agents-column overflow-hidden border border-border' : 'dashboard-chart'}`} aria-label={newsFocused ? (isEmptyProfile && !showAgentsAnyway ? 'Start here' : 'Dashboard ' + center) : undefined}>
            {newsFocused ? (
              isEmptyProfile && !showAgentsAnyway ? startHerePanel : <>
                <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-surface p-1 text-2xs">
                  {dashboardViews.map(view => <button key={view} type="button" aria-pressed={center === view}
                    className="rounded px-2 py-1 hover:bg-surface-hover aria-pressed:bg-accent-dim"
                    onClick={() => setCenter(view)}>{view}</button>)}
                  <button type="button" className="ml-auto px-2 py-1 text-text-muted hover:text-text"
                    title="Change the chart below holdings" onClick={toggleCharts}>{swapCharts ? 'Show pie here' : 'Show heatmap here'}</button>
                </div>
                {center === 'Exposure' && <Exposure rows={selected ? buildPositionRows(selected, portfolioView.quotes, {}) : []} onNavigate={onNavigate} />}
                {center === 'News' && <NewsPanel className="min-h-0 flex-1" items={newsQuery.data?.data.items ?? []} loading={newsQuery.isLoading} />}
                {center === 'Agents' && <AgentsPage embedded onStatusChange={setAgentPanels} />}
              </>
            ) : chartPanel}
          </div>

          <Splitter onDrag={dragRight} />

          {newsFocused ? (
            <aside className="dashboard-heatmap-column flex min-h-0 min-w-0 shrink-0 flex-col" style={{ width: heatmapWidth }} aria-label={swapCharts ? 'Dashboard allocation' : 'Dashboard portfolio heatmap'}>
              {swapCharts ? piePanel : heatmapPanel}
            </aside>
          ) : (
            <div className="dashboard-options-column flex min-h-0 shrink-0 flex-col" style={{ width: optionsWidth }}>
              <OptionsPanel
                symbol={symbol}
                buckets={buckets}
                loading={optionsQuery.isFetching}
                warning={warningOf(optionsQuery.data)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
