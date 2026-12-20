/**
 * PROTOTYPE — shared props and small helpers for the News readability variants.
 *
 * Question being answered: "What layout makes the News page easier to read?"
 * Three structurally different variants plus the current page, switchable with the
 * floating bar (`[` / `]`) on the existing News tab:
 *
 *   Current   the card grid as it ships today
 *   A         Timeline: one chronological column grouped by time, inline expand
 *   B         Briefing: front-page hierarchy, holdings by ticker, market by topic
 *   C         Reader: section nav, headline list and a large reading pane
 *
 * Throwaway code: no tests, minimal error handling. Fold the winner in properly.
 */
import type { NewsArticle, NewsPreviewPayload, Quote } from '@shared/contract'
import { articleTickerSet } from '@shared/news'

export interface NewsVariantProps {
  /** Portfolio Spotlight, filtered, newest first. */
  portfolio: NewsArticle[]
  /** Market & Macro, filtered and sorted by the toolbar sort. Includes the hero. */
  market: NewsArticle[]
  /** Ticker-search results, filtered. Empty when no search is active. */
  searched: NewsArticle[]
  searchTickers: string[]
  hero: NewsArticle | null
  holdings: string[]
  quotes?: Record<string, Quote>
  selected: NewsArticle | null
  onSelect: (article: NewsArticle) => void
  onOpen: (article: NewsArticle) => void
  preview: NewsPreviewPayload | undefined
  previewLoading: boolean
  previewFailed: boolean
  showImages: boolean
  loading: boolean
  query: string
  onQuery: (query: string) => void
  now: number
  /** Called with the on-screen order so j/k on the page walks the variant's layout. */
  reportOrder: (order: NewsArticle[]) => void
}

/** Every visible story once, newest first. */
export function allStories(props: Pick<NewsVariantProps, 'portfolio' | 'market' | 'searched'>): NewsArticle[] {
  const seen = new Set<string>()
  const out: NewsArticle[] = []
  for (const article of [...props.searched, ...props.portfolio, ...props.market]) {
    if (seen.has(article.id)) continue
    seen.add(article.id)
    out.push(article)
  }
  return out.sort((a, b) => b.publishedAt - a.publishedAt)
}

export function tickersOf(article: NewsArticle): string[] {
  return [...articleTickerSet(article)]
}

/** The words a reader needs about where a story came from, in one line. */
export function sourceLine(article: NewsArticle): string {
  const tickers = tickersOf(article)
  return [article.source, tickers.length ? tickers.join(', ') : ''].filter(Boolean).join(' · ')
}

/** Capitalised tag words without the internal `ticker` tag. */
export function topicWords(article: NewsArticle): string[] {
  return article.signals
    .filter((tag) => tag !== 'ticker')
    .map((tag) => tag.replace(/\b\w/g, (c) => c.toUpperCase()))
}

export function previewNote(props: Pick<NewsVariantProps, 'preview' | 'previewLoading' | 'previewFailed'>): string {
  if (props.previewLoading) return 'Loading a readable preview…'
  if (props.previewFailed || !props.preview?.text?.trim()) return 'No preview for this story. Open the original to read it.'
  if (props.preview.origin === 'fallback') return 'Publisher summary only. Open the original for the full story.'
  if (props.preview.truncated) return 'Preview shortened. Open the original for the rest.'
  return ''
}

/** Splits extracted text into paragraphs so long previews read as prose, not a wall. */
export function paragraphs(text: string | undefined): string[] {
  if (!text) return []
  const blocks = text.split(/\n\s*\n|\n/).map((part) => part.trim()).filter(Boolean)
  return blocks.length ? blocks : [text.trim()]
}

export function isPortfolioStory(article: NewsArticle, holdings: ReadonlySet<string>): boolean {
  return article.category === 'portfolio' || tickersOf(article).some((ticker) => holdings.has(ticker))
}
