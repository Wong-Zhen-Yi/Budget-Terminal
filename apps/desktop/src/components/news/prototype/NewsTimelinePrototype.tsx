import { useEffect, useMemo, useState } from 'react'

import type { NewsArticle } from '@shared/contract'
import { ageText, formatNewsClock } from '@shared/news'
import { Button } from '@/components/ui/Button'
import { NewsSummaryButton } from '../NewsSummaryButton'
import { ageClass } from '../NewsCard'
import {
  allStories,
  isPortfolioStory,
  paragraphs,
  previewNote,
  sourceLine,
  tickersOf,
  topicWords,
  type NewsVariantProps,
} from './shared'

/**
 * PROTOTYPE variant A — Timeline.
 *
 * Answers "what's new since I last looked?". One chronological column with a time gutter,
 * grouped under sticky time headings. One headline per row at reading size, one muted
 * source line beneath. Clicking a row opens the story in place, so the eye never leaves
 * the column. A side index of the tickers in the feed doubles as a one-click filter.
 */

const DAY = 86_400_000

function bucketOf(article: NewsArticle, now: number): string {
  if (!article.publishedAt) return 'Undated'
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  if (now - article.publishedAt < 3_600_000) return 'Last hour'
  if (article.publishedAt >= startOfToday) return 'Earlier today'
  if (article.publishedAt >= startOfToday - DAY) return 'Yesterday'
  if (article.publishedAt >= startOfToday - 6 * DAY) return 'This week'
  return 'Older'
}

function gutterText(article: NewsArticle, now: number): string {
  if (!article.publishedAt) return '--'
  if (now - article.publishedAt < 2 * DAY) return formatNewsClock(article.publishedAt)
  return new Date(article.publishedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function NewsTimelinePrototype(props: NewsVariantProps) {
  const { selected, onSelect, onOpen, now, holdings, query, onQuery, portfolio, market, searched } = props
  const holdingSet = useMemo(() => new Set(holdings), [holdings])
  const stories = useMemo(() => allStories({ portfolio, market, searched }), [portfolio, market, searched])
  const [expandedId, setExpandedId] = useState('')
  const { reportOrder } = props
  useEffect(() => reportOrder(stories), [reportOrder, stories])

  // Keyboard selection (j/k on the page) opens the story it lands on.
  const selectedId = selected?.id ?? ''
  useEffect(() => {
    if (selectedId) setExpandedId(selectedId)
  }, [selectedId])

  const buckets = useMemo(() => {
    const out: Array<{ label: string; stories: NewsArticle[] }> = []
    for (const story of stories) {
      const label = bucketOf(story, now)
      const last = out[out.length - 1]
      if (last?.label === label) last.stories.push(story)
      else out.push({ label, stories: [story] })
    }
    return out
  }, [stories, now])

  const tickerIndex = useMemo(() => {
    const counts = new Map<string, number>()
    for (const story of stories) for (const ticker of tickersOf(story)) counts.set(ticker, (counts.get(ticker) ?? 0) + 1)
    return [...counts]
      .sort((a, b) => Number(holdingSet.has(b[0])) - Number(holdingSet.has(a[0])) || b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 24)
  }, [stories, holdingSet])

  const mix = useMemo(() => ({
    holdings: stories.filter((story) => isPortfolioStory(story, holdingSet)).length,
    lastHour: stories.filter((story) => story.publishedAt && now - story.publishedAt < 3_600_000).length,
    today: stories.filter((story) => story.publishedAt >= new Date(now).setHours(0, 0, 0, 0)).length,
  }), [stories, holdingSet, now])

  return (
    <div className="@container flex min-h-0 flex-1 gap-4">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto pr-1">
        {!stories.length ? (
          <p className="p-6 text-center text-xs text-text-muted">{props.loading ? 'Loading the news timeline…' : 'No stories match.'}</p>
        ) : null}
        {buckets.map((bucket) => (
          <section key={bucket.label} aria-label={bucket.label} className="pb-2">
            <h2 className="sticky top-0 z-[1] flex items-baseline gap-2 border-b border-border bg-bg/95 py-2 pl-[5.5rem] text-2xs font-semibold tracking-wide text-accent-hover uppercase backdrop-blur">
              {bucket.label}
              <span className="num font-normal text-text-dim">{bucket.stories.length}</span>
            </h2>
            <ol>
              {bucket.stories.map((story) => {
                const open = expandedId === story.id
                const mine = isPortfolioStory(story, holdingSet)
                return (
                  <li key={story.id} data-article-id={story.id} className={`border-b border-border/60 ${open ? 'bg-surface' : ''}`}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => {
                        onSelect(story)
                        setExpandedId(open ? '' : story.id)
                      }}
                      onDoubleClick={() => onOpen(story)}
                      className="grid w-full grid-cols-[4.5rem_minmax(0,1fr)] gap-4 px-2 py-3 text-left hover:bg-surface-hover"
                    >
                      <span className={`num pt-0.5 text-right text-2xs ${ageClass(story.publishedAt, now)}`} title={ageText(story.publishedAt, now) + ' ago'}>
                        {gutterText(story, now)}
                      </span>
                      <span className="min-w-0 max-w-[80ch]">
                        <span className={`block text-sm leading-snug ${open ? 'font-semibold text-text' : 'font-medium text-text'}`}>{story.title}</span>
                        <span className="mt-1 flex min-w-0 items-center gap-2 text-2xs text-text-muted">
                          {mine ? <span className="shrink-0 font-semibold text-up">● Your holding</span> : null}
                          <span className="truncate">{sourceLine(story)}</span>
                        </span>
                      </span>
                    </button>
                    {open ? <TimelineBody {...props} story={story} /> : null}
                  </li>
                )
              })}
            </ol>
          </section>
        ))}
      </div>

      <aside aria-label="Feed index" className="hidden w-72 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border pl-4 @3xl:flex">
        <section>
          <h2 className="pb-2 text-2xs font-semibold tracking-wide text-text-muted uppercase">At a glance</h2>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-2xs">
            <dt className="text-text-muted">Last hour</dt><dd className="num text-up">{mix.lastHour}</dd>
            <dt className="text-text-muted">Today</dt><dd className="num text-text">{mix.today}</dd>
            <dt className="text-text-muted">About your holdings</dt><dd className="num text-text">{mix.holdings}</dd>
            <dt className="text-text-muted">All stories</dt><dd className="num text-text">{stories.length}</dd>
          </dl>
        </section>
        <section>
          <h2 className="pb-2 text-2xs font-semibold tracking-wide text-text-muted uppercase">Tickers in the feed</h2>
          <ul className="flex flex-col">
            {tickerIndex.map(([ticker, count]) => {
              const active = query.trim().toUpperCase() === ticker
              return (
                <li key={ticker}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => onQuery(active ? '' : ticker)}
                    className={`flex w-full items-center gap-2 px-2 py-1 text-left text-2xs hover:bg-surface-hover ${active ? 'bg-accent-dim text-text' : 'text-text-muted'}`}
                  >
                    <span className={`num font-semibold ${holdingSet.has(ticker) ? 'text-up' : 'text-text'}`}>{ticker}</span>
                    <span className="num ml-auto text-text-dim">{count}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="pt-2 text-2xs text-text-dim">Green tickers are holdings. Click one to filter.</p>
        </section>
      </aside>
    </div>
  )
}

function TimelineBody(props: NewsVariantProps & { story: NewsArticle }) {
  const { story, onOpen } = props
  const isSelected = props.selected?.id === story.id
  const preview = isSelected ? props.preview : undefined
  const note = isSelected ? previewNote(props) : 'Loading a readable preview…'
  const body = paragraphs(preview?.text || story.summary).slice(0, 6)
  const topics = topicWords(story)
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-4 px-2 pb-4">
      <span />
      <div className="flex max-w-[80ch] flex-col gap-3">
        {topics.length ? <p className="text-2xs text-text-dim">{topics.join(' · ')}</p> : null}
        {body.length ? (
          <div className="flex flex-col gap-2.5 text-xs leading-7 text-text select-text">
            {body.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
          </div>
        ) : null}
        {note ? <p className="text-2xs text-text-muted">{note}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="accent" disabled={!story.url} onClick={() => onOpen(story)}>Read original ↗</Button>
          <NewsSummaryButton article={story} preview={preview} loading={isSelected && props.previewLoading} />
        </div>
      </div>
    </div>
  )
}
