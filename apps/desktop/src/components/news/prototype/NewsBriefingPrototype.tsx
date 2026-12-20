import { useEffect, useMemo, useState, type ReactNode } from 'react'

import type { NewsArticle } from '@shared/contract'
import { ageText, categoryLabel } from '@shared/news'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { quotePrice } from '@/lib/format'
import { NewsSummaryButton } from '../NewsSummaryButton'
import { NewsThumb } from '../NewsThumb'
import { ageClass } from '../NewsCard'
import { paragraphs, previewNote, sourceLine, tickersOf, topicWords, type NewsVariantProps } from './shared'

/**
 * PROTOTYPE variant B — Briefing.
 *
 * Answers "what matters today?". A front page: one lead story with its summary and the
 * next few strongest stories beside it, then holdings news gathered under each ticker,
 * then the market sorted into topic desks. Headlines are plain text lines, not cards, so
 * the hierarchy comes from position and size. A story opens in a centred reading sheet.
 */

const TOPIC_DESKS: ReadonlyArray<{ name: string; tags: readonly string[] }> = [
  { name: 'Macro & policy', tags: ['macro', 'regulatory'] },
  { name: 'Earnings & guidance', tags: ['earnings', 'guidance', 'beat/miss'] },
  { name: 'Analyst calls', tags: ['analyst'] },
  { name: 'Deals & capital', tags: ['m&a', 'capital raise', 'capital returns'] },
  { name: 'Moves & sectors', tags: ['market move', 'sector'] },
]
const OTHER_DESK = 'Other headlines'
const DESK_LIMIT = 6
const TICKER_LIMIT = 3

function deskOf(article: NewsArticle): string {
  return TOPIC_DESKS.find((desk) => desk.tags.some((tag) => article.signals.includes(tag)))?.name ?? OTHER_DESK
}

function Headline({ story, now, onRead, size = 'normal' }: { story: NewsArticle; now: number; onRead: (story: NewsArticle) => void; size?: 'normal' | 'large' }) {
  return (
    <li data-article-id={story.id}>
      <button type="button" onClick={() => onRead(story)} className="group flex w-full items-baseline gap-3 py-1.5 text-left">
        <span className={`min-w-0 flex-1 leading-snug text-text group-hover:text-accent-hover ${size === 'large' ? 'text-sm font-semibold' : 'text-2xs font-medium'}`}>
          {story.title}
        </span>
        <span className={`num shrink-0 text-2xs ${ageClass(story.publishedAt, now)}`}>{ageText(story.publishedAt, now)}</span>
      </button>
    </li>
  )
}

export function NewsBriefingPrototype(props: NewsVariantProps) {
  const { portfolio, market, searched, searchTickers, hero, quotes, now, onSelect, onOpen, showImages } = props
  const [reading, setReading] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())

  const read = (story: NewsArticle) => {
    onSelect(story)
    setReading(true)
  }
  const toggle = (key: string) => setExpanded((current) => {
    const next = new Set(current)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  const lead = hero ?? market[0] ?? portfolio[0] ?? null
  const alsoLeading = useMemo(() => {
    const recent = market.filter((story) => story.id !== lead?.id && story.publishedAt && now - story.publishedAt < 2 * 86_400_000)
    return [...recent].sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.publishedAt - a.publishedAt).slice(0, 4)
  }, [market, lead, now])
  const frontIds = useMemo(() => new Set([lead?.id, ...alsoLeading.map((story) => story.id)]), [lead, alsoLeading])

  const byTicker = useMemo(() => {
    const groups = new Map<string, NewsArticle[]>()
    const add = (ticker: string, story: NewsArticle) => {
      const list = groups.get(ticker)
      if (list) list.push(story)
      else groups.set(ticker, [story])
    }
    for (const story of portfolio) add(tickersOf(story)[0] ?? 'Other', story)
    return [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
  }, [portfolio])

  const desks = useMemo(() => {
    const groups = new Map<string, NewsArticle[]>([...TOPIC_DESKS.map((desk) => [desk.name, []] as [string, NewsArticle[]]), [OTHER_DESK, []]])
    for (const story of market) if (!frontIds.has(story.id)) groups.get(deskOf(story))!.push(story)
    return [...groups].filter(([, stories]) => stories.length)
  }, [market, frontIds])

  // j/k walks the page top to bottom; with the sheet open it pages through stories.
  const { reportOrder } = props
  useEffect(() => {
    const seen = new Set<string>()
    const order = [
      ...(lead ? [lead] : []),
      ...alsoLeading,
      ...searched,
      ...byTicker.flatMap(([, stories]) => stories),
      ...desks.flatMap(([, stories]) => stories),
    ].filter((story) => !seen.has(story.id) && Boolean(seen.add(story.id)))
    reportOrder(order)
  }, [reportOrder, lead, alsoLeading, searched, byTicker, desks])

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto pr-1">
      <div className="flex flex-col gap-6 pb-16">
        {lead ? (
          <section aria-label="Front page" className="grid gap-6 border-b border-border pb-5 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <article data-article-id={lead.id} className="flex min-w-0 gap-4">
              {showImages && lead.imageUrl ? (
                <NewsThumb url={lead.imageUrl} ticker={lead.ticker} source={lead.source} enabled={showImages} className="hidden h-40 w-64 @3xl:block" />
              ) : null}
              <div className="flex min-w-0 flex-col gap-2">
                <p className="text-2xs font-semibold tracking-wide text-accent-hover uppercase">
                  Top story <span className="font-normal text-text-dim normal-case">· {categoryLabel(lead)} · {ageText(lead.publishedAt, now)} ago</span>
                </p>
                <button type="button" onClick={() => read(lead)} className="text-left text-2xl leading-tight font-semibold text-text hover:text-accent-hover">
                  {lead.title}
                </button>
                {lead.summary ? <p className="line-clamp-3 max-w-[70ch] text-xs leading-relaxed text-text-muted">{lead.summary}</p> : null}
                <p className="text-2xs text-text-dim">{sourceLine(lead)}</p>
              </div>
            </article>
            {alsoLeading.length ? (
              <aside aria-label="Also leading" className="min-w-0 @4xl:border-l @4xl:border-border @4xl:pl-5">
                <h2 className="pb-1 text-2xs font-semibold tracking-wide text-text-muted uppercase">Also leading</h2>
                <ul className="divide-y divide-border/60">
                  {alsoLeading.map((story) => <Headline key={story.id} story={story} now={now} onRead={read} />)}
                </ul>
              </aside>
            ) : null}
          </section>
        ) : (
          <p className="p-6 text-center text-xs text-text-muted">{props.loading ? 'Loading today’s briefing…' : 'No stories match.'}</p>
        )}

        {searchTickers.length ? (
          <DeskSection title={`Ticker search · ${searchTickers.join(', ')}`}>
            <ul className="divide-y divide-border/60">{searched.map((story) => <Headline key={story.id} story={story} now={now} onRead={read} />)}</ul>
          </DeskSection>
        ) : null}

        {byTicker.length ? (
          <DeskSection title="Your holdings" count={portfolio.length}>
            <div className="grid gap-x-6 gap-y-4 [grid-template-columns:repeat(auto-fill,minmax(19rem,1fr))]">
              {byTicker.map(([ticker, stories]) => {
                const quote = quotes?.[ticker]
                const open = expanded.has(`t:${ticker}`)
                return (
                  <section key={ticker} aria-label={`${ticker} news`} className="min-w-0 border-t-2 border-up/60 pt-2">
                    <header className="flex items-baseline gap-2">
                      <h3 className="num text-sm font-semibold text-text">{ticker}</h3>
                      {quote ? <span className="num text-2xs text-text-muted">{quotePrice(quote.price, quote.currency)}</span> : null}
                      <span className="num ml-auto text-2xs text-text-dim">{stories.length} {stories.length === 1 ? 'story' : 'stories'}</span>
                    </header>
                    <ul className="divide-y divide-border/60">
                      {(open ? stories : stories.slice(0, TICKER_LIMIT)).map((story) => <Headline key={story.id} story={story} now={now} onRead={read} />)}
                    </ul>
                    {stories.length > TICKER_LIMIT ? (
                      <button type="button" onClick={() => toggle(`t:${ticker}`)} className="pt-1 text-2xs text-accent-hover hover:underline">
                        {open ? 'Show fewer' : `${stories.length - TICKER_LIMIT} more`}
                      </button>
                    ) : null}
                  </section>
                )
              })}
            </div>
          </DeskSection>
        ) : null}

        {desks.length ? (
          <DeskSection title="Market & macro by topic">
            <div className="grid gap-x-6 gap-y-5 [grid-template-columns:repeat(auto-fill,minmax(22rem,1fr))]">
              {desks.map(([name, stories]) => {
                const open = expanded.has(`d:${name}`)
                return (
                  <section key={name} aria-label={name} className="min-w-0 border-t border-border-strong pt-2">
                    <header className="flex items-baseline gap-2">
                      <h3 className="text-xs font-semibold text-text">{name}</h3>
                      <span className="num ml-auto text-2xs text-text-dim">{stories.length}</span>
                    </header>
                    <ul className="divide-y divide-border/60">
                      {(open ? stories : stories.slice(0, DESK_LIMIT)).map((story) => <Headline key={story.id} story={story} now={now} onRead={read} />)}
                    </ul>
                    {stories.length > DESK_LIMIT ? (
                      <button type="button" onClick={() => toggle(`d:${name}`)} className="pt-1 text-2xs text-accent-hover hover:underline">
                        {open ? 'Show fewer' : `${stories.length - DESK_LIMIT} more`}
                      </button>
                    ) : null}
                  </section>
                )
              })}
            </div>
          </DeskSection>
        ) : null}
      </div>

      {reading && props.selected ? (
        <Modal
          title={categoryLabel(props.selected)}
          width="min(820px, 100%)"
          onClose={() => setReading(false)}
          footer={
            <>
              <span className="mr-auto text-2xs text-text-dim">j / k for the next story · Esc to close</span>
              <NewsSummaryButton article={props.selected} preview={props.preview} loading={props.previewLoading} />
              <Button variant="accent" disabled={!props.selected.url} onClick={() => onOpen(props.selected!)}>Read original ↗</Button>
            </>
          }
        >
          <ReadingSheet {...props} story={props.selected} />
        </Modal>
      ) : null}
    </div>
  )
}

function DeskSection({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="flex items-baseline gap-2 text-xs font-semibold tracking-wide text-accent-hover uppercase">
        {title}
        {count !== undefined ? <span className="num text-2xs font-normal text-text-dim">{count}</span> : null}
      </h2>
      {children}
    </section>
  )
}

function ReadingSheet(props: NewsVariantProps & { story: NewsArticle }) {
  const { story, now } = props
  const note = previewNote(props)
  const body = paragraphs(props.preview?.text || story.summary)
  const topics = topicWords(story)
  return (
    <article className="mx-auto flex max-w-[68ch] flex-col gap-3 px-2 py-3">
      <h2 className="text-2xl leading-tight font-semibold text-text select-text">{story.title}</h2>
      <p className="text-2xs text-text-muted">
        {sourceLine(story)} · {ageText(story.publishedAt, now)} ago{topics.length ? ` · ${topics.join(', ')}` : ''}
      </p>
      <div className="flex flex-col gap-3 border-t border-border pt-3 text-xs leading-7 text-text select-text">
        {props.previewLoading ? null : body.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      </div>
      {note ? <p className="text-2xs text-text-muted">{note}</p> : null}
    </article>
  )
}
