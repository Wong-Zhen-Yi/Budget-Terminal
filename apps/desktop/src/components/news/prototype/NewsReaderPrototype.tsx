import { useEffect, useMemo, useState } from 'react'

import type { NewsArticle } from '@shared/contract'
import { ageText, categoryLabel } from '@shared/news'
import { Button } from '@/components/ui/Button'
import { NewsSummaryButton } from '../NewsSummaryButton'
import { ageClass } from '../NewsCard'
import {
  allStories,
  isPortfolioStory,
  paragraphs,
  previewNote,
  tickersOf,
  topicWords,
  type NewsVariantProps,
} from './shared'

/**
 * PROTOTYPE variant C — Reader.
 *
 * Answers "let me actually read the stories". A mail-client shape: sections down the left
 * (holdings by ticker, macro, market, topics), a compact headline list in the middle, and
 * a large reading pane that always shows a story. Reading is the primary surface; the
 * list is only for choosing what to read next.
 */

type Section =
  | { kind: 'all' }
  | { kind: 'holdings' }
  | { kind: 'ticker'; ticker: string }
  | { kind: 'macro' }
  | { kind: 'other' }
  | { kind: 'search' }
  | { kind: 'topic'; tag: string }

function sectionKey(section: Section): string {
  if (section.kind === 'ticker') return `ticker:${section.ticker}`
  if (section.kind === 'topic') return `topic:${section.tag}`
  return section.kind
}

function sectionTitle(section: Section): string {
  switch (section.kind) {
    case 'all': return 'Everything'
    case 'holdings': return 'Your holdings'
    case 'ticker': return section.ticker
    case 'macro': return 'Macro'
    case 'other': return 'Market'
    case 'search': return 'Ticker search'
    case 'topic': return section.tag.replace(/\b\w/g, (c) => c.toUpperCase())
  }
}

export function NewsReaderPrototype(props: NewsVariantProps) {
  const { portfolio, market, searched, holdings, selected, onSelect, onOpen, now } = props
  const holdingSet = useMemo(() => new Set(holdings), [holdings])
  const stories = useMemo(() => allStories({ portfolio, market, searched }), [portfolio, market, searched])
  const [section, setSection] = useState<Section>({ kind: 'all' })

  const inSection = useMemo(() => {
    const test = (story: NewsArticle): boolean => {
      switch (section.kind) {
        case 'all': return true
        case 'holdings': return isPortfolioStory(story, holdingSet)
        case 'ticker': return tickersOf(story).includes(section.ticker)
        case 'macro': return story.category === 'macro'
        case 'other': return story.category === 'other'
        case 'search': return story.category === 'search'
        case 'topic': return story.signals.includes(section.tag)
      }
    }
    return stories.filter(test)
  }, [stories, section, holdingSet])

  const nav = useMemo(() => {
    const tickerCounts = new Map<string, number>()
    const topicCounts = new Map<string, number>()
    for (const story of stories) {
      for (const ticker of tickersOf(story)) if (holdingSet.has(ticker)) tickerCounts.set(ticker, (tickerCounts.get(ticker) ?? 0) + 1)
      for (const tag of story.signals) if (tag !== 'ticker') topicCounts.set(tag, (topicCounts.get(tag) ?? 0) + 1)
    }
    return {
      holdings: stories.filter((story) => isPortfolioStory(story, holdingSet)).length,
      macro: stories.filter((story) => story.category === 'macro').length,
      other: stories.filter((story) => story.category === 'other').length,
      search: stories.filter((story) => story.category === 'search').length,
      tickers: [...tickerCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      topics: [...topicCounts].sort((a, b) => b[1] - a[1]),
    }
  }, [stories, holdingSet])

  const { reportOrder } = props
  useEffect(() => reportOrder(inSection), [reportOrder, inSection])

  // The reading pane is never empty: keep the selection inside the current section.
  useEffect(() => {
    if (!inSection.length) return
    if (!selected || !inSection.some((story) => story.id === selected.id)) onSelect(inSection[0]!)
  }, [inSection, selected, onSelect])

  const index = selected ? inSection.findIndex((story) => story.id === selected.id) : -1
  const step = (delta: number) => {
    const next = inSection[Math.min(Math.max(index + delta, 0), inSection.length - 1)]
    if (next) {
      onSelect(next)
      document.querySelector(`[data-article-id="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' })
    }
  }

  const navItem = (target: Section, label: string, count: number, tone = 'text-text', indent = false) => {
    const active = sectionKey(target) === sectionKey(section)
    return (
      <li key={sectionKey(target)}>
        <button
          type="button"
          aria-current={active ? 'true' : undefined}
          onClick={() => setSection(target)}
          className={`flex w-full items-center gap-2 py-1.5 pr-2 text-left text-2xs ${indent ? 'pl-5' : 'pl-2'} ${active ? 'bg-accent-dim text-text' : 'hover:bg-surface-hover'}`}
        >
          <span className={`min-w-0 truncate ${active ? 'text-text' : tone}`}>{label}</span>
          <span className="num ml-auto text-text-dim">{count}</span>
        </button>
      </li>
    )
  }

  const story = selected && inSection.some((item) => item.id === selected.id) ? selected : null

  return (
    <div className="@container flex min-h-0 flex-1 border border-border bg-surface">
      <nav aria-label="News sections" className="hidden w-52 shrink-0 flex-col gap-3 overflow-y-auto border-r border-border py-2 @4xl:flex">
        <ul>
          {navItem({ kind: 'all' }, 'Everything', stories.length)}
          {navItem({ kind: 'holdings' }, 'Your holdings', nav.holdings, 'text-up')}
          {nav.tickers.map(([ticker, count]) => navItem({ kind: 'ticker', ticker }, ticker, count, 'num text-text-muted', true))}
          {navItem({ kind: 'macro' }, 'Macro', nav.macro, 'text-warn')}
          {navItem({ kind: 'other' }, 'Market', nav.other)}
          {nav.search ? navItem({ kind: 'search' }, 'Ticker search', nav.search, 'text-accent-hover') : null}
        </ul>
        {nav.topics.length ? (
          <div>
            <h2 className="px-2 pb-1 text-2xs font-semibold tracking-wide text-text-dim uppercase">Topics</h2>
            <ul>{nav.topics.map(([tag, count]) => navItem({ kind: 'topic', tag }, tag.replace(/\b\w/g, (c) => c.toUpperCase()), count, 'text-text-muted'))}</ul>
          </div>
        ) : null}
      </nav>

      <section aria-label="Headlines" className="flex w-[22rem] shrink-0 flex-col border-r border-border @6xl:w-[26rem]">
        <header className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-surface-raised px-3">
          <h2 className="truncate text-2xs font-semibold tracking-wide text-text uppercase">{sectionTitle(section)}</h2>
          <span className="num ml-auto text-2xs text-text-dim">{inSection.length}</span>
        </header>
        <ol className="min-h-0 flex-1 overflow-y-auto">
          {!inSection.length ? <li className="p-4 text-2xs text-text-muted">{props.loading ? 'Loading…' : 'Nothing in this section.'}</li> : null}
          {inSection.map((item) => {
            const active = item.id === story?.id
            const mine = isPortfolioStory(item, holdingSet)
            return (
              <li key={item.id} data-article-id={item.id}>
                <button
                  type="button"
                  onClick={() => onSelect(item)}
                  onDoubleClick={() => onOpen(item)}
                  className={`flex w-full flex-col gap-1 border-b border-l-2 border-b-border/60 px-3 py-2.5 text-left ${active ? 'border-l-accent bg-surface-hover' : 'border-l-transparent hover:bg-surface-hover'}`}
                >
                  <span className={`line-clamp-2 text-2xs leading-snug ${active ? 'font-semibold text-text' : 'font-medium text-text'}`}>{item.title}</span>
                  <span className="flex min-w-0 items-center gap-2 text-2xs text-text-dim">
                    {mine ? <span className="size-1.5 shrink-0 rounded-full bg-up" aria-label="About a holding" /> : null}
                    <span className="truncate">{item.source}</span>
                    <span className={`num ml-auto shrink-0 ${ageClass(item.publishedAt, now)}`}>{ageText(item.publishedAt, now)}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </section>

      <article aria-label="Story" className="flex min-w-0 flex-1 flex-col">
        {story ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
              <div className="mx-auto flex max-w-[68ch] flex-col gap-3">
                <p className="text-2xs font-semibold tracking-wide text-accent-hover uppercase">
                  {categoryLabel(story)}
                  {tickersOf(story).length ? <span className="num font-normal text-text-muted"> · {tickersOf(story).join(', ')}</span> : null}
                </p>
                <h1 className="text-2xl leading-tight font-semibold text-text select-text">{story.title}</h1>
                <p className="text-2xs text-text-muted">
                  {story.source || 'Unknown source'} · {ageText(story.publishedAt, now)} ago · {story.time}
                  {topicWords(story).length ? <span className="text-text-dim"> · {topicWords(story).join(', ')}</span> : null}
                </p>
                <div className="flex flex-col gap-4 border-t border-border pt-4 text-xs leading-7 text-text select-text">
                  {props.previewLoading ? null : paragraphs(props.preview?.text || story.summary).map((paragraph, i) => <p key={i}>{paragraph}</p>)}
                </div>
                {previewNote(props) ? <p className="text-2xs text-text-muted">{previewNote(props)}</p> : null}
              </div>
            </div>
            <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-surface-raised px-4 py-2">
              <Button onClick={() => step(-1)} disabled={index <= 0} aria-label="Previous story">↑ Previous</Button>
              <Button onClick={() => step(1)} disabled={index < 0 || index >= inSection.length - 1} aria-label="Next story">Next ↓</Button>
              <span className="num text-2xs text-text-dim">{index + 1} of {inSection.length}</span>
              <span className="ml-auto" />
              <NewsSummaryButton article={story} preview={props.preview} loading={props.previewLoading} />
              <Button variant="accent" disabled={!story.url} onClick={() => onOpen(story)}>Read original ↗</Button>
            </footer>
          </>
        ) : (
          <p className="m-auto text-xs text-text-muted">{props.loading ? 'Loading stories…' : 'Choose a headline to read it here.'}</p>
        )}
      </article>
    </div>
  )
}
