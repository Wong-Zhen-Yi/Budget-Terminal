import type { NewsArticle } from '@shared/contract'
import { FRESHNESS } from '@shared/freshness'
import { reads } from './reads'
import { useRead } from './useRead'

/** Refresh the mounted News page on the same five-minute cadence as its source caches. */
export function useNewsPage(tickers: string[], enabled = tickers.length > 0) {
  return useRead(reads.newsPage(tickers), {
    enabled,
    refetchInterval: FRESHNESS.newsPage,
    refetchIntervalInBackground: false,
  })
}

/**
 * Outside-portfolio ticker news. Its own query, so running a search does not invalidate
 * the page payload and send all three lanes back to the network.
 */
export function useNewsTickerSearch(tickers: string[]) {
  return useRead(reads.newsTickerSearch(tickers), { enabled: tickers.length > 0, refetchInterval: false })
}

/**
 * The reader pane's body.
 *
 * The reference guards this with `_p34_preview_request_id` so a slow fetch cannot land on
 * a selection that has since changed. Nothing like that is needed here: the query key is
 * the article's url, so a late response lands in a cache entry nobody is reading.
 */
export function useNewsPreview(article: NewsArticle | null) {
  const { url = '', title = '', summary = '' } = article ?? {}
  return useRead(reads.newsPreview({ url, title, summary }), { enabled: Boolean(url), refetchInterval: false, retry: false })
}

/**
 * One card's thumbnail, as a `data:` URI from the main process — the renderer's CSP is
 * `img-src 'self' data:`, so a remote `<img src>` would be blocked silently.
 *
 * `enabled` is the card's own visibility gate. React Query dedupes by key, so twenty cards
 * sharing a publisher image cost one round trip between them.
 */
export function useNewsThumbnail(url: string, enabled: boolean) {
  return useRead(reads.newsThumbnail(url), { enabled: enabled && Boolean(url), refetchInterval: false, retry: false })
}
