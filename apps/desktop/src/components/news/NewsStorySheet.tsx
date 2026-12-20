import type { NewsArticle, NewsPreviewPayload } from '@shared/contract'
import { ageText, categoryLabel, signalText } from '@shared/news'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { NewsSummaryButton } from './NewsSummaryButton'
import { NewsTickerBadge } from './NewsTickerBadge'

/**
 * One story, read in a centred sheet over the briefing.
 *
 * The sheet keeps the measure near 68 characters and splits the extracted text into
 * paragraphs, which is most of what makes a scraped article readable. `j`/`k` on the page
 * keep working while it is open, so it pages through the briefing in on-screen order.
 */

export interface StoryPreviewState {
  preview: NewsPreviewPayload | undefined
  loading: boolean
  failed: boolean
}

/** What the reader is looking at, in words; never silent about a partial preview. */
export function previewLabel({ preview, loading, failed }: StoryPreviewState): string {
  if (loading) return 'Loading a readable preview…'
  if (failed || !preview?.text?.trim()) return 'Preview unavailable. Open the original article to read it.'
  if (preview.origin === 'fallback') return 'Summary only. This publisher renders its article in the browser; open the original for the full text.'
  if (preview.truncated) return 'Article preview, shortened. Open the original for the rest.'
  return 'Full extracted preview.'
}

function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n|\n/).map((part) => part.trim()).filter(Boolean)
}

/** The sheet's content without the dialog, so it can be rendered and checked on its own. */
export function NewsStoryBody({
  article,
  price,
  currency,
  now,
  ...state
}: StoryPreviewState & { article: NewsArticle; price?: number; currency?: string; now: number }) {
  const body = state.loading ? [] : paragraphs(state.preview?.text ?? '')
  const topics = signalText({ signals: article.signals.filter((tag) => tag !== 'ticker') })
  return (
    <article className="mx-auto flex max-w-[68ch] flex-col gap-3 px-1 py-2">
      <h2 className="text-2xl leading-tight font-semibold text-text select-text">{article.title}</h2>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-text-muted">
        <NewsTickerBadge ticker={article.ticker} price={price} currency={currency} category={article.category} />
        <span>{article.source || 'Unknown source'}</span>
        <span className="num" title={article.time}>{ageText(article.publishedAt, now)} ago</span>
        {topics ? <span className="text-text-dim">· {topics}</span> : null}
      </div>
      {body.length ? (
        <div className="flex flex-col gap-3 border-t border-border pt-3 text-xs leading-7 text-text select-text">
          {body.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        </div>
      ) : null}
      <p role="status" className="border-t border-border pt-2 text-2xs text-text-muted">{previewLabel(state)}</p>
    </article>
  )
}

export function NewsStorySheet({
  article,
  onOpen,
  onClose,
  ...rest
}: StoryPreviewState & {
  article: NewsArticle
  price?: number
  currency?: string
  now: number
  onOpen: (article: NewsArticle) => void
  onClose: () => void
}) {
  return (
    <Modal
      title={categoryLabel(article)}
      width="min(760px, 100%)"
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto hidden text-2xs text-text-dim sm:inline">j / k next story · Esc closes</span>
          <NewsSummaryButton article={article} preview={rest.preview} loading={rest.loading} onSend={onClose} />
          <Button variant="accent" disabled={!article.url} onClick={() => onOpen(article)} title="Opens in the system browser.">
            Read original ↗
          </Button>
        </>
      }
    >
      <NewsStoryBody article={article} {...rest} />
    </Modal>
  )
}
