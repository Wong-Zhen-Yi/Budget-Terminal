import { memo, type ReactNode } from 'react'

import type { NewsArticle, Quote } from '@shared/contract'
import { ageText, articleTickerSet, categoryLabel, newsDeskVisible, type NewsBriefing as Briefing, type NewsDesk } from '@shared/news'
import { quotePrice } from '@/lib/format'
import { NewsThumb } from './NewsThumb'

/**
 * The News page body, laid out as a briefing (`buildNewsBriefing`).
 *
 * The page reads top to bottom: the lead story and what else is leading, then holdings
 * news under each ticker, then the market by topic. Headlines are plain lines, not
 * cards, so the hierarchy comes from position and size rather than borders and badges.
 * Clicking a headline opens it in the story sheet; the page owns selection and the sheet.
 */

/** Recency as colour: green inside the hour, fading to dim after a day. */
function ageClass(publishedAt: number, now: number): string {
  if (!publishedAt) return 'text-text-dim'
  const hours = (now - publishedAt) / 3_600_000
  if (hours < 1) return 'text-up'
  if (hours < 6) return 'text-text'
  if (hours < 24) return 'text-text-muted'
  return 'text-text-dim'
}

function sourceLine(article: NewsArticle): string {
  const tickers = [...articleTickerSet(article)]
  return [article.source, tickers.join(', ')].filter(Boolean).join(' · ')
}

const Headline = memo(function Headline({
  article,
  selected,
  now,
  onRead,
}: {
  article: NewsArticle
  selected: boolean
  now: number
  onRead: (article: NewsArticle) => void
}) {
  return (
    <li data-article-id={article.id}>
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={() => onRead(article)}
        title={sourceLine(article)}
        className={`group -mx-2 flex w-[calc(100%+1rem)] items-baseline gap-3 border-l-2 px-2 py-1.5 text-left ${
          selected ? 'border-l-accent bg-surface-hover' : 'border-l-transparent hover:bg-surface-hover'
        }`}
      >
        <span className="min-w-0 flex-1 text-2xs leading-snug font-medium text-text group-hover:text-accent-hover">
          {article.title}
        </span>
        <span className={`num shrink-0 text-2xs ${ageClass(article.publishedAt, now)}`} title={article.time}>
          {ageText(article.publishedAt, now)}
        </span>
      </button>
    </li>
  )
})

function Section({ title, count, aside, children }: { title: string; count?: number; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="flex items-baseline gap-2 text-xs font-semibold tracking-wide text-accent-hover uppercase">
        {title}
        {count !== undefined ? <span className="num text-2xs font-normal text-text-dim">{count}</span> : null}
        {aside ? <span className="truncate text-2xs font-normal tracking-normal text-text-dim normal-case">{aside}</span> : null}
      </h2>
      {children}
    </section>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="border border-border bg-surface p-4 text-center text-2xs text-text-muted">{children}</p>
}

export interface NewsBriefingProps {
  briefing: Briefing
  searched: NewsArticle[]
  searchTickers: string[]
  searchEmpty: string
  quotes?: Record<string, Quote>
  selectedId: string
  expanded: ReadonlySet<string>
  onToggleDesk: (key: string) => void
  onRead: (article: NewsArticle) => void
  showImages: boolean
  now: number
  /** Shown in place of a section that has nothing; null hides the section entirely. */
  holdingsEmpty: string | null
  marketEmpty: string | null
}

export function NewsBriefing(props: NewsBriefingProps) {
  const { briefing, selectedId, now, onRead, showImages, quotes } = props
  const { lead, alsoLeading } = briefing

  const desk = (item: NewsDesk, accent: string, header: ReactNode) => {
    const shown = newsDeskVisible(item, props.expanded)
    const hidden = item.articles.length - shown.length
    const expanded = props.expanded.has(item.key)
    return (
      <section key={item.key} aria-label={`${item.title} news`} className={`min-w-0 border-t-2 pt-2 ${accent}`}>
        {header}
        <ul className="divide-y divide-border/60">
          {shown.map((article) => (
            <Headline key={article.id} article={article} selected={article.id === selectedId} now={now} onRead={onRead} />
          ))}
        </ul>
        {hidden > 0 || expanded ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => props.onToggleDesk(item.key)}
            className="pt-1 text-2xs text-accent-hover hover:underline"
          >
            {expanded ? 'Show fewer' : `${hidden} more`}
          </button>
        ) : null}
      </section>
    )
  }

  return (
    <div className="@container -mx-2 flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-x-hidden overflow-y-auto pr-3 pb-4 pl-2">
      {lead ? (
        <section aria-label="Front page" className="grid shrink-0 gap-x-6 gap-y-4 border-b border-border pb-5 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <article data-article-id={lead.id} className="flex min-w-0 gap-4">
            {showImages && lead.imageUrl ? (
              <NewsThumb url={lead.imageUrl} ticker={lead.ticker} source={lead.source} enabled={showImages} className="hidden h-40 w-64 @3xl:block" />
            ) : null}
            <div className="flex min-w-0 flex-col gap-2">
              <p className="text-2xs font-semibold tracking-wide text-accent-hover uppercase">
                Top story{' '}
                <span className="font-normal tracking-normal text-text-dim normal-case">
                  · {categoryLabel(lead)} · {ageText(lead.publishedAt, now)} ago
                </span>
              </p>
              <button
                type="button"
                aria-current={lead.id === selectedId ? 'true' : undefined}
                onClick={() => onRead(lead)}
                className={`text-left text-2xl leading-tight font-semibold hover:text-accent-hover ${lead.id === selectedId ? 'text-accent-hover' : 'text-text'}`}
              >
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
                {alsoLeading.map((article) => (
                  <Headline key={article.id} article={article} selected={article.id === selectedId} now={now} onRead={onRead} />
                ))}
              </ul>
            </aside>
          ) : null}
        </section>
      ) : null}

      {props.searchTickers.length ? (
        <Section title="Ticker search" count={props.searched.length} aside={props.searchTickers.join(', ')}>
          {props.searched.length ? (
            <ul className="divide-y divide-border/60">
              {props.searched.map((article) => (
                <Headline key={article.id} article={article} selected={article.id === selectedId} now={now} onRead={onRead} />
              ))}
            </ul>
          ) : (
            <Empty>{props.searchEmpty}</Empty>
          )}
        </Section>
      ) : null}

      {briefing.holdings.length || props.holdingsEmpty ? (
        <Section title="Your holdings" count={briefing.holdings.reduce((sum, item) => sum + item.articles.length, 0)}>
          {briefing.holdings.length ? (
            <div className="grid gap-x-6 gap-y-5 [grid-template-columns:repeat(auto-fill,minmax(min(19rem,100%),1fr))]">
              {briefing.holdings.map((item) => {
                const quote = item.ticker ? quotes?.[item.ticker] : undefined
                return desk(
                  item,
                  'border-up/60',
                  <header
                    className="flex items-baseline gap-2"
                    title={item.ticker ? `Yahoo or TickerTick associates these stories with ${item.ticker}; a headline may concern another company.` : undefined}
                  >
                    <h3 className="num text-sm font-semibold text-text">{item.title}</h3>
                    {quote ? <span className="num text-2xs text-text-muted">{quotePrice(quote.price, quote.currency)}</span> : null}
                    <span className="ml-auto text-2xs text-text-dim">
                      <span className="num">{item.articles.length}</span> {item.articles.length === 1 ? 'story' : 'stories'}
                    </span>
                  </header>,
                )
              })}
            </div>
          ) : (
            <Empty>{props.holdingsEmpty}</Empty>
          )}
        </Section>
      ) : null}

      {briefing.topics.length || props.marketEmpty ? (
        <Section title="Market & macro by topic" count={briefing.topics.reduce((sum, item) => sum + item.articles.length, 0)}>
          {briefing.topics.length ? (
            <div className="grid gap-x-6 gap-y-5 [grid-template-columns:repeat(auto-fill,minmax(min(22rem,100%),1fr))]">
              {briefing.topics.map((item) =>
                desk(
                  item,
                  'border-border-strong',
                  <header className="flex items-baseline gap-2">
                    <h3 className="text-xs font-semibold text-text">{item.title}</h3>
                    <span className="num ml-auto text-2xs text-text-dim">{item.articles.length}</span>
                  </header>,
                ),
              )}
            </div>
          ) : (
            <Empty>{props.marketEmpty}</Empty>
          )}
        </Section>
      ) : null}
    </div>
  )
}
