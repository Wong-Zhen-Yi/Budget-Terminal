import type { NewsArticle, YouTubeVideo } from '@shared/contract'
import { articleTickerSet, splitNewsGroups, type NewsFilter, type NewsSort } from '@shared/news'
import { normalizeYouTubePageSettings, sortYouTubeVideos } from '@shared/youtube'

export function newsQuoteTickers(articles: readonly NewsArticle[]): string[] {
  return [...new Set(articles.flatMap(article => [...articleTickerSet(article)]))].sort()
}

export function newsHero(articles: NewsArticle[], now = Date.now()): NewsArticle | null {
  const recent = articles.filter((article) => now - article.publishedAt < 24 * 60 * 60_000)
  return [...recent].sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.publishedAt - a.publishedAt)[0] ?? null
}

/** The briefing pictures only its lead story, so that is the one image to warm. */
export function initialNewsImages(articles: NewsArticle[], filter: NewsFilter, sort: NewsSort): string[] {
  const groups = splitNewsGroups(articles, filter, '', sort)
  const lead = filter === 'all' ? newsHero(groups.market) : null
  return lead?.imageUrl ? [lead.imageUrl] : []
}

export function initialYouTubeVideo(items: readonly YouTubeVideo[], settings: unknown): YouTubeVideo | null {
  const selection = normalizeYouTubePageSettings(settings)
  return sortYouTubeVideos(items, selection.sortColumn, selection.sortDescending)[0] ?? null
}

/** The focus preview and feed both display images on the first visit. */
export function initialYouTubeVideos(items: readonly YouTubeVideo[], settings: unknown): YouTubeVideo[] {
  const selection = normalizeYouTubePageSettings(settings)
  const images = new Map<string, YouTubeVideo>()
  for (const item of sortYouTubeVideos(items, selection.sortColumn, selection.sortDescending)) {
    if (item.videoId || item.thumbnailUrl) images.set(JSON.stringify([item.videoId, item.thumbnailUrl]), item)
  }
  return [...images.values()]
}
