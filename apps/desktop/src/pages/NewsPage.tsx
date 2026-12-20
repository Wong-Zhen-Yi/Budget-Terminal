import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import type { NewsArticle } from '@shared/contract'
import { buildNewsExportText, parseSearchSymbols, splitNewsGroups } from '@shared/news'
import { api } from '@/api/client'
import {
  useNewsPage,
  useNewsPreview,
  useNewsTickerSearch,
} from '@/api/newsQueries'
import { usePortfolio, useQuotes } from '@/api/queries'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { useCardColumns, useProgressiveCount } from '@/components/news/hooks'
import { NewsHero } from '@/components/news/NewsHero'
import { NewsReader } from '@/components/news/NewsReader'
import { NewsSection } from '@/components/news/NewsSection'
import { NewsTickerSearchBar } from '@/components/news/NewsTickerSearchBar'
import { NewsToolbar, type Tone } from '@/components/news/NewsToolbar'
import { Splitter } from '@/components/ui/Splitter'
import { isTextEntry } from '@/lib/shortcuts'
import { isMobileTerminal } from '@/mobile/client'
import { useNewsPageStore } from '@/stores/news'
import { newsHero, newsQuoteTickers } from '@/api/initialContent'
// PROTOTYPE: readability variants, switchable with the floating bar. Not for main.
import { PrototypeSwitcher, usePrototypeVariant } from '@/components/ui/PrototypeSwitcher'
import { NewsBriefingPrototype } from '@/components/news/prototype/NewsBriefingPrototype'
import { NewsReaderPrototype } from '@/components/news/prototype/NewsReaderPrototype'
import { NewsTimelinePrototype } from '@/components/news/prototype/NewsTimelinePrototype'
import type { NewsVariantProps } from '@/components/news/prototype/shared'

const NEWS_VARIANTS = [
  { key: 'Current', name: 'Card grid' },
  { key: 'A', name: 'Timeline' },
  { key: 'B', name: 'Briefing' },
  { key: 'C', name: 'Reader' },
] as const
type NewsVariantKey = (typeof NEWS_VARIANTS)[number]['key']
const NEWS_VARIANT_KEYS = NEWS_VARIANTS.map((variant) => variant.key)

/**
 * The News page, ported from `NewsMixin` (`mixins/news.py`).
 *
 * Three lanes of articles as a reflowing card grid — Portfolio Spotlight from TickerTick
 * with Yahoo fallback, Market & Macro from TickerTick, Yahoo macro headlines and keyless
 * publisher RSS feeds — with a reader rail, a signal heuristic and an outside-portfolio
 * ticker search.
 *
 * Two departures from the reference, both deliberate and both noted where they happen: the
 * reader is a right rail rather than a strip above the cards (`NewsReader`), and the
 * highest-scoring recent story is promoted to a hero above the grid (`NewsHero`).
 */

/** Keeps both panes usable however far the divider is dragged. */
const MIN_GRID = 420
const MIN_READER = 300

export function NewsPage({
  onStatusChange,
}: {
  onStatusChange: (panels: PanelStatus[], sourcePath: string) => void
}) {
  const mobile = isMobileTerminal()
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false)
  const controlsOpen = !mobile || mobileControlsOpen
  const controlsId = useId()
  const tickerSearchId = `${controlsId}-ticker-search`
  const portfolioQuery = usePortfolio()
  // Every saved portfolio's holdings, not just the active one — `_get_fetch_tickers`.
  const holdings = useMemo(() => {
    const seen = new Set<string>()
    for (const portfolio of portfolioQuery.data?.data.portfolios ?? []) {
      for (const ticker of portfolio.tickers) seen.add(ticker.toUpperCase())
    }
    return [...seen]
  }, [portfolioQuery.data])

  const query = useNewsPage(holdings)
  const hasHoldings = holdings.length > 0
  const fetching = hasHoldings && query.isFetching

  const filter = useNewsPageStore((state) => state.filter)
  const sort = useNewsPageStore((state) => state.sort)
  const showImages = useNewsPageStore((state) => state.showImages)
  const readerOpen = useNewsPageStore((state) => state.readerOpen)
  const readerWidth = useNewsPageStore((state) => state.readerWidth)
  const setFilter = useNewsPageStore((state) => state.setFilter)
  const setSort = useNewsPageStore((state) => state.setSort)
  const toggleImages = useNewsPageStore((state) => state.toggleImages)
  const setReaderOpen = useNewsPageStore((state) => state.setReaderOpen)
  const setReaderWidth = useNewsPageStore((state) => state.setReaderWidth)

  const [queryText, setQueryText] = useState('')
  const [exportScope, setExportScope] = useState<'filtered' | 'all'>('filtered')
  const contentRef = useRef<HTMLDivElement>(null)
  const [contentWidth, setContentWidth] = useState(0)
  useEffect(() => {
    const element = contentRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setContentWidth(entry?.contentRect.width ?? 0))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const [searchTickers, setSearchTickers] = useState<string[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [refreshing] = useState(false)
  const [notice, setNotice] = useState<{ text: string; tone: Tone } | null>(null)

  const gridRef = useRef<HTMLDivElement>(null)
  const filterRef = useRef<HTMLInputElement>(null)
  const focusFilterOnOpen = useRef(false)
  const columns = useCardColumns(gridRef)

  const searchQuery = useNewsTickerSearch(searchTickers)
  const payload = hasHoldings ? query.data?.data : undefined

  /**
   * One clock for every age badge on the page. The reference never updates its ages at all;
   * a minute tick costs one re-render and keeps `<1m` from sitting there for an hour.
   */
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  /* ------------------------------------------------------------- selection */

  const articles = useMemo(() => payload?.articles ?? [], [payload])
  const searchArticles = useMemo(
    () => searchQuery.data?.data.articles ?? [],
    [searchQuery.data],
  )

  const quoteTickers = useMemo(
    () => newsQuoteTickers([...articles, ...searchArticles]),
    [articles, searchArticles],
  )
  const quotesQuery = useQuotes(quoteTickers)
  const quotes = quotesQuery.data?.data.holdings

  const groups = useMemo(
    () => splitNewsGroups(articles, filter, queryText, sort),
    [articles, filter, queryText, sort],
  )
  const visibleSearch = useMemo(
    () =>
      queryText
        ? splitNewsGroups(searchArticles, 'all', queryText, 'newest').market
        : searchArticles,
    [searchArticles, queryText],
  )

  /** The flattened reading order, which is what the keyboard walks. */
  const ordered = useMemo(
    () => [...visibleSearch, ...groups.portfolio, ...groups.market],
    [visibleSearch, groups],
  )

  const selected = useMemo(
    () => ordered.find((article) => article.id === selectedId) ?? null,
    [ordered, selectedId],
  )
  const showReader = readerOpen && selected !== null
  const overlayReader = contentWidth < MIN_GRID + MIN_READER + 16
  const effectiveReaderWidth = Math.min(Math.max(readerWidth, MIN_READER), Math.max(MIN_READER, contentWidth - MIN_GRID - 16))

  // PROTOTYPE: every variant but Current reads the selected story inline, so it always wants a preview.
  const [variant, setVariant] = usePrototypeVariant<NewsVariantKey>('budget-terminal:news-prototype-variant', NEWS_VARIANT_KEYS)
  const [variantOrder, setVariantOrder] = useState<NewsArticle[] | null>(null)
  const navOrder = variant === 'Current' ? ordered : variantOrder ?? ordered
  const preview = useNewsPreview(variant === 'Current' ? (showReader ? selected : null) : selected)

  /**
   * The top story: highest score, recency breaking ties, but only from the last day —
   * several of the publisher feeds carry months-old items, and a hero is a claim about
   * right now. Hidden while a filter is active so it cannot contradict the list under it.
   */
  const hero = useMemo(() => {
    if (queryText || filter !== 'all') return null
    return newsHero(groups.market, now)
  }, [groups.market, queryText, filter, now])

  const heroId = hero?.id ?? ''
  const marketBody = useMemo(
    () => groups.market.filter((article) => article.id !== heroId),
    [groups.market, heroId],
  )

  const portfolioVisible = useProgressiveCount(groups.portfolio.length)
  const marketVisible = useProgressiveCount(marketBody.length)

  /* ---------------------------------------------------------------- status */

  useEffect(() => {
    const envelope = hasHoldings ? query.data : undefined
    const error = hasHoldings ? query.error : undefined
    onStatusChange(
      [
        { label: 'Portfolio News', envelope, error, enabled: hasHoldings, loading: fetching },
        { label: 'Market & Macro', envelope, error, enabled: hasHoldings, loading: fetching },
        { label: 'News Feeds', envelope, error, enabled: hasHoldings, loading: fetching },
      ],
      '',
    )
  }, [onStatusChange, hasHoldings, fetching, query.data, query.error])

  const counts = useMemo(() => {
    const portfolio = articles.filter((article) => article.category === 'portfolio').length
    return { all: articles.length, portfolio, market_macro: articles.length - portfolio }
  }, [articles])

  // Load and feed state belong in Settings. Only user-action results, the no-holdings hint and filter matches show here.
  const status = useMemo<{ text: string; tone: Tone }>(() => {
    if (notice) return notice
    if (!holdings.length) return { text: 'Add a holding to load portfolio news.', tone: 'warning' }
    if (!queryText.trim() || !payload) return { text: '', tone: 'muted' }
    const shown = visibleSearch.length + groups.portfolio.length + groups.market.length
    return { text: `${shown} of ${articles.length + searchArticles.length} match`, tone: 'muted' }
  }, [notice, holdings, queryText, payload, visibleSearch, groups, articles, searchArticles])

  const searchStatus = useMemo(() => {
    if (!searchTickers.length) {
      return 'Searches are temporary and do not change your portfolio.'
    }
    if (searchQuery.isFetching) return `Searching ${searchTickers.join(', ')}...`
    const data = searchQuery.data?.data
    if (!data) return `Searching ${searchTickers.join(', ')}...`
    const parts = [`Queried: ${data.queried.join(', ')}`, `${data.articles.length} article(s)`]
    if (data.empty.length) parts.push(`No articles: ${data.empty.join(', ')}`)
    if (data.failed.length) parts.push(`Failed: ${data.failed.join(', ')}`)
    return parts.join(' · ')
  }, [searchTickers, searchQuery.data, searchQuery.isFetching])

  /* --------------------------------------------------------------- actions */

  const openArticle = useCallback((article: NewsArticle) => {
    if (!article.url) {
      setNotice({ text: 'That article has no link to open.', tone: 'warning' })
      return
    }
    void api.openExternal(article.url)
  }, [])

  const selectArticle = useCallback(
    (article: NewsArticle) => {
      setNotice(null)
      setSelectedId(article.id)
      if (!readerOpen) setReaderOpen(true)
    },
    [readerOpen, setReaderOpen],
  )


  const onExport = useCallback(async () => {
    const filtered = exportScope === 'filtered'
    const portfolio = filtered ? groups.portfolio : articles.filter(article => article.category === 'portfolio')
    const market = filtered ? groups.market : articles.filter(article => article.category !== 'portfolio')
    const searched = filtered ? visibleSearch : searchArticles
    const total = portfolio.length + market.length + searched.length
    if (!total) {
      setNotice({ text: 'No News articles to export.', tone: 'warning' })
      return
    }
    try {
      await api.writeClipboard(buildNewsExportText({ portfolio, market, searched, searchedTickers: searchTickers }))
      setNotice({ text: `Copied ${total} ${filtered ? 'filtered' : 'loaded'} article(s) to clipboard.`, tone: 'positive' })
    } catch {
      setNotice({ text: 'Could not copy news to clipboard. Please try again.', tone: 'negative' })
    }
  }, [exportScope, groups, visibleSearch, articles, searchArticles, searchTickers])

  const onDrag = useCallback(
    (clientX: number) => {
      const width = (contentRef.current?.getBoundingClientRect().right ?? window.innerWidth) - clientX
      setReaderWidth(Math.min(Math.max(width, MIN_READER), Math.max(MIN_READER, contentWidth - MIN_GRID - 16)))
    },
    [setReaderWidth, contentWidth],
  )

  /* -------------------------------------------------------------- keyboard */

  useEffect(() => {
    if (!controlsOpen || !focusFilterOnOpen.current) return
    focusFilterOnOpen.current = false
    filterRef.current?.focus()
  }, [controlsOpen])

  /**
   * `j`/`k` and the arrows walk the reading order, Enter opens, `/` jumps to the filter.
   *
   * Every one of these is a bare key, so they all defer to `isTextEntry` — the app-wide
   * rule that a shortcut must not fire while something is being typed into. Left and Right
   * are never bound here: `App.tsx` steps the tab strip with them, as does the backtick the
   * tab picker owns. These stay off `SHORTCUTS` in `lib/shortcuts.ts` too, which is the
   * app-wide table the Settings page renders.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return
      if (isTextEntry(event.target)) return

      if (event.key === '/') {
        event.preventDefault()
        if (controlsOpen) {
          filterRef.current?.focus()
        } else {
          focusFilterOnOpen.current = true
          setMobileControlsOpen(true)
        }
        return
      }
      if (event.key === 'Enter') {
        if (selected) openArticle(selected)
        return
      }
      const step = event.key === 'j' || event.key === 'ArrowDown' ? 1 : event.key === 'k' || event.key === 'ArrowUp' ? -1 : 0
      if (!step || !navOrder.length) return

      event.preventDefault()
      const index = navOrder.findIndex((article) => article.id === selectedId)
      const next = navOrder[Math.min(Math.max(index + step, 0), navOrder.length - 1)]
      if (!next) return
      selectArticle(next)
      document
        .querySelector(`[data-article-id="${CSS.escape(next.id)}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [controlsOpen, navOrder, selectedId, selected, selectArticle, openArticle])

  /* ----------------------------------------------------------------- render */

  const busy = refreshing || fetching
  const loading = hasHoldings && query.isLoading

  const variantProps: NewsVariantProps = {
    portfolio: groups.portfolio,
    market: groups.market,
    searched: searchTickers.length ? visibleSearch : [],
    searchTickers,
    hero,
    holdings,
    quotes,
    selected,
    onSelect: selectArticle,
    onOpen: openArticle,
    preview: preview.data?.data,
    previewLoading: preview.isFetching,
    previewFailed: preview.isError || preview.data?.meta.freshness === 'failed',
    showImages,
    loading,
    query: queryText,
    onQuery: setQueryText,
    now,
    reportOrder: setVariantOrder,
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-2">
      <NewsToolbar
        ref={filterRef}
        controlsId={controlsId}
        controlsOpen={controlsOpen}
        mobileDisclosure={mobile ? {
          tickerSearchId,
          onToggle: () => setMobileControlsOpen(open => !open),
        } : undefined}
        counts={counts}
        filter={filter}
        onFilter={setFilter}
        query={queryText}
        onQuery={setQueryText}
        sort={sort}
        onSort={setSort}
        showImages={showImages}
        onToggleImages={toggleImages}
        readerOpen={showReader}
        readerAvailable={selected !== null}
        onToggleReader={() => setReaderOpen(!readerOpen)}

        exportScope={exportScope}
        onExportScope={setExportScope}
        onExport={() => void onExport()}
        busy={busy}
        status={status}
      />

      <div id={tickerSearchId} hidden={!controlsOpen} className={controlsOpen ? 'contents' : undefined}>
        <NewsTickerSearchBar
          onSearch={(raw) => {
            setNotice(null)
            setSearchTickers(parseSearchSymbols(raw))
          }}
          onClear={() => {
            setSearchTickers([])
            if (selected?.category === 'search') setSelectedId('')
          }}
          status={searchStatus}
          busy={searchQuery.isFetching}
          active={searchTickers.length > 0}
        />
      </div>

      <div ref={contentRef} className="relative flex min-h-0 flex-1 gap-2">
        {variant === 'A' ? <NewsTimelinePrototype {...variantProps} /> : null}
        {variant === 'B' ? <NewsBriefingPrototype {...variantProps} /> : null}
        {variant === 'C' ? <NewsReaderPrototype {...variantProps} /> : null}
        {/* The grid stays mounted (empty) so its column observer survives a switch back. */}
        <div
          ref={gridRef}
          hidden={variant !== 'Current'}
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto pr-1"
        >
          {variant !== 'Current' ? null : <>
          {hero ? (
            <NewsHero
              article={hero}
              price={quotes?.[hero.ticker.trim().toUpperCase()]?.price}
              currency={quotes?.[hero.ticker.trim().toUpperCase()]?.currency}
              selected={hero.id === selectedId}
              onSelect={selectArticle}
              onOpen={openArticle}
              showImages={showImages}
              now={now}
            />
          ) : null}

          {searchTickers.length ? (
            <NewsSection
              title="Ticker Search"
              subtitle={searchTickers.join(', ')}
              articles={visibleSearch}
              quotes={quotes}
              visible={visibleSearch.length}
              columns={columns}
              selectedId={selectedId}
              onSelect={selectArticle}
              onOpen={openArticle}
              showImages={showImages}
              empty={searchQuery.isFetching ? 'Searching...' : 'No articles for those tickers.'}
              now={now}
            />
          ) : null}

          <NewsSection
            title="Portfolio Spotlight"
            articles={groups.portfolio}
            quotes={quotes}
            visible={portfolioVisible}
            columns={columns}
            selectedId={selectedId}
            onSelect={selectArticle}
            onOpen={openArticle}
            showImages={showImages}
            empty={
              loading
                ? 'Loading portfolio news...'
                : holdings.length
                  ? 'No headlines associated with your holdings right now.'
                  : 'Add a holding to see its news here.'
            }
            now={now}
          />

          <NewsSection
            title="Market & Macro"
            articles={marketBody}
            quotes={quotes}
            visible={marketVisible}
            columns={columns}
            selectedId={selectedId}
            onSelect={selectArticle}
            onOpen={openArticle}
            showImages={showImages}
            empty={loading ? 'Loading market news...' : 'No market headlines matched.'}
            now={now}
          />
          </>}
        </div>

        {variant === 'Current' && showReader ? (
          <>
            {!overlayReader ? <Splitter onDrag={onDrag} /> : null}
            <div className={overlayReader ? 'absolute inset-0 z-10 flex min-h-0 flex-col bg-surface' : 'flex min-h-0 shrink-0 flex-col'} style={overlayReader ? undefined : { width: effectiveReaderWidth }}>
              <NewsReader
                article={selected}
                preview={preview.data?.data}
                failed={preview.isError || preview.data?.meta.freshness === 'failed'}
                loading={preview.isFetching}
                onOpen={openArticle}
                onClose={() => setReaderOpen(false)}
                now={now}
              />
            </div>
          </>
        ) : null}
      </div>
      <PrototypeSwitcher variants={NEWS_VARIANTS} current={variant} onChange={setVariant} />
    </div>
  )
}
