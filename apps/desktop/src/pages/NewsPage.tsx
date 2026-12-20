import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import type { NewsArticle } from '@shared/contract'
import {
  buildNewsBriefing,
  buildNewsExportText,
  newsBriefingOrder,
  parseSearchSymbols,
  splitNewsGroups,
} from '@shared/news'
import { api } from '@/api/client'
import {
  useNewsPage,
  useNewsPreview,
  useNewsTickerSearch,
} from '@/api/newsQueries'
import { usePortfolio, useQuotes } from '@/api/queries'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { NewsBriefing } from '@/components/news/NewsBriefing'
import { NewsStorySheet } from '@/components/news/NewsStorySheet'
import { NewsTickerSearchBar } from '@/components/news/NewsTickerSearchBar'
import { NewsToolbar, type Tone } from '@/components/news/NewsToolbar'
import { isTextEntry } from '@/lib/shortcuts'
import { isMobileTerminal } from '@/mobile/client'
import { useNewsPageStore } from '@/stores/news'
import { newsHero, newsQuoteTickers } from '@/api/initialContent'

/**
 * The News page, ported from `NewsMixin` (`mixins/news.py`).
 *
 * The same lanes as the reference — Portfolio Spotlight from TickerTick with Yahoo
 * fallback, Market & Macro from TickerTick, Yahoo macro headlines and keyless publisher
 * RSS feeds — plus an outside-portfolio ticker search.
 *
 * Laid out as a briefing rather than the reference's card grid (`NewsBriefing`): the top
 * story with what else is leading, holdings news under each ticker, and the market sorted
 * into topic desks. A story opens in a centred reading sheet (`NewsStorySheet`) instead of
 * the reference's strip above the cards.
 */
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
  const setFilter = useNewsPageStore((state) => state.setFilter)
  const setSort = useNewsPageStore((state) => state.setSort)
  const toggleImages = useNewsPageStore((state) => state.toggleImages)

  const [queryText, setQueryText] = useState('')
  const [exportScope, setExportScope] = useState<'filtered' | 'all'>('filtered')
  const [searchTickers, setSearchTickers] = useState<string[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [reading, setReading] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [notice, setNotice] = useState<{ text: string; tone: Tone } | null>(null)

  const filterRef = useRef<HTMLInputElement>(null)
  const focusFilterOnOpen = useRef(false)

  const searchQuery = useNewsTickerSearch(searchTickers)
  const payload = hasHoldings ? query.data?.data : undefined

  /**
   * One clock for every age on the page. The reference never updates its ages at all; a
   * minute tick costs one re-render and keeps `<1m` from sitting there for an hour.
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
  const searched = searchTickers.length ? visibleSearch : []

  /**
   * The top story: highest score, recency breaking ties, but only from the last day —
   * several of the publisher feeds carry months-old items, and a lead is a claim about
   * right now. None while a filter is active, so it cannot contradict the desks under it.
   */
  const lead = useMemo(() => {
    if (queryText || filter !== 'all') return null
    return newsHero(groups.market, now)
  }, [groups.market, queryText, filter, now])

  const briefing = useMemo(
    () => buildNewsBriefing({ portfolio: groups.portfolio, market: groups.market, lead, holdings, now }),
    [groups, lead, holdings, now],
  )

  /** The on-screen reading order, which is what the keyboard walks. */
  const ordered = useMemo(
    () => newsBriefingOrder(briefing, searched, expanded),
    [briefing, searched, expanded],
  )

  const selected = useMemo(
    () => ordered.find((article) => article.id === selectedId) ?? null,
    [ordered, selectedId],
  )
  const sheetArticle = reading ? selected : null
  const preview = useNewsPreview(sheetArticle)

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

  const readArticle = useCallback((article: NewsArticle) => {
    setNotice(null)
    setSelectedId(article.id)
    setReading(true)
  }, [])

  const toggleDesk = useCallback((key: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const onExport = useCallback(async () => {
    const filtered = exportScope === 'filtered'
    const portfolio = filtered ? groups.portfolio : articles.filter(article => article.category === 'portfolio')
    const market = filtered ? groups.market : articles.filter(article => article.category !== 'portfolio')
    const exportSearched = filtered ? visibleSearch : searchArticles
    const total = portfolio.length + market.length + exportSearched.length
    if (!total) {
      setNotice({ text: 'No News articles to export.', tone: 'warning' })
      return
    }
    try {
      await api.writeClipboard(buildNewsExportText({ portfolio, market, searched: exportSearched, searchedTickers: searchTickers }))
      setNotice({ text: `Copied ${total} ${filtered ? 'filtered' : 'loaded'} article(s) to clipboard.`, tone: 'positive' })
    } catch {
      setNotice({ text: 'Could not copy news to clipboard. Please try again.', tone: 'negative' })
    }
  }, [exportScope, groups, visibleSearch, articles, searchArticles, searchTickers])

  /* -------------------------------------------------------------- keyboard */

  useEffect(() => {
    if (!controlsOpen || !focusFilterOnOpen.current) return
    focusFilterOnOpen.current = false
    filterRef.current?.focus()
  }, [controlsOpen])

  /**
   * `j`/`k` and the up and down arrows walk the on-screen order, Enter reads the selected
   * story, `/` jumps to the filter. With the sheet open, `j`/`k` page through stories in it.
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
        if (reading) return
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
        // A focused button handles its own Enter; this is for keyboard-selected stories.
        if (selected && !reading && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault()
          setReading(true)
        }
        return
      }
      const step = event.key === 'j' || event.key === 'ArrowDown' ? 1 : event.key === 'k' || event.key === 'ArrowUp' ? -1 : 0
      if (!step || !ordered.length) return

      event.preventDefault()
      const index = ordered.findIndex((article) => article.id === selectedId)
      const next = ordered[Math.min(Math.max(index + step, 0), ordered.length - 1)]
      if (!next) return
      setNotice(null)
      setSelectedId(next.id)
      document
        .querySelector(`[data-article-id="${CSS.escape(next.id)}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [controlsOpen, ordered, selectedId, selected, reading])

  /* ----------------------------------------------------------------- render */

  const loading = hasHoldings && query.isLoading
  const sheetTicker = sheetArticle?.ticker.split(',')[0]?.trim().toUpperCase() ?? ''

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
        exportScope={exportScope}
        onExportScope={setExportScope}
        onExport={() => void onExport()}
        busy={fetching}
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
            if (selected?.category === 'search') {
              setSelectedId('')
              setReading(false)
            }
          }}
          status={searchStatus}
          busy={searchQuery.isFetching}
          active={searchTickers.length > 0}
        />
      </div>

      <NewsBriefing
        briefing={briefing}
        searched={searched}
        searchTickers={searchTickers}
        searchEmpty={searchQuery.isFetching ? 'Searching...' : 'No articles for those tickers.'}
        quotes={quotes}
        selectedId={selectedId}
        expanded={expanded}
        onToggleDesk={toggleDesk}
        onRead={readArticle}
        showImages={showImages}
        now={now}
        holdingsEmpty={
          filter === 'market_macro'
            ? null
            : loading
              ? 'Loading portfolio news...'
              : holdings.length
                ? 'No headlines associated with your holdings right now.'
                : 'Add a holding to see its news here.'
        }
        marketEmpty={
          filter === 'portfolio' || lead
            ? null
            : loading
              ? 'Loading market news...'
              : 'No market headlines matched.'
        }
      />

      {sheetArticle ? (
        <NewsStorySheet
          article={sheetArticle}
          price={quotes?.[sheetTicker]?.price}
          currency={quotes?.[sheetTicker]?.currency}
          preview={preview.data?.data}
          loading={preview.isFetching}
          failed={preview.isError || preview.data?.meta.freshness === 'failed'}
          now={now}
          onOpen={openArticle}
          onClose={() => setReading(false)}
        />
      ) : null}
    </div>
  )
}
