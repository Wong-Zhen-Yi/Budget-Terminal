import { useEffect, useMemo, useState } from 'react'

import { ALGO_IDS, ALGO_RANGES, type AlgoId, type AlgoRange } from '@shared/contract'
import { ALGO_LABELS, windowAlgos, type AlgoWindowStrategy } from '@shared/algos'
import { useAlgos } from '@/api/algosQueries'
import { LineChart, type LineSeries } from '@/components/charts/LineChart'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { useAlgosPage } from '@/stores/algos'
import '@/styles/algos.css'

const MAX_POINTS = 480
const SERIES_COLOR: Record<AlgoId, string> = {
  sma: 'var(--color-up)',
  ema: 'var(--color-accent)',
  macd: 'var(--color-warn)',
  bollinger: 'var(--color-text)',
}

function money(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `$${value.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
}

function signedPercent(value: number | null, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`
}

function plain(value: number | null, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return value.toFixed(digits)
}

function stanceLabel(stance: string): string {
  if (stance === 'buy') return 'Buy'
  if (stance === 'sell') return 'Sell'
  return 'Flat'
}

function keptIndexes(length: number, extras: readonly number[]): number[] {
  if (length <= MAX_POINTS) return Array.from({ length }, (_, index) => index)
  const step = Math.ceil(length / MAX_POINTS)
  const keep = new Set<number>([0, Math.max(0, length - 1)])
  for (let index = 0; index < length; index += step) keep.add(index)
  for (const index of extras) if (index >= 0 && index < length) keep.add(index)
  return [...keep].sort((left, right) => left - right)
}

function pick<T>(values: readonly T[], indexes: readonly number[]): T[] {
  return indexes.map((index) => values[index])
}

function SymbolField({ symbol, onCommit }: { symbol: string; onCommit: (symbol: string) => void }) {
  const [draft, setDraft] = useState(symbol)
  useEffect(() => setDraft(symbol), [symbol])
  const commitValue = (raw: string) => {
    const next = raw.trim().toUpperCase()
    if (!next) {
      setDraft(symbol)
      return
    }
    setDraft(next)
    if (next !== symbol) onCommit(next)
  }
  return (
    <input
      className="algos-symbol"
      aria-label="Symbol"
      value={draft}
      spellCheck={false}
      onChange={(event) => setDraft(event.target.value.toUpperCase())}
      onBlur={(event) => commitValue(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

export function AlgosPage({
  onStatusChange,
}: {
  onStatusChange: (panels: PanelStatus[], sourcePath: string) => void
}) {
  const symbol = useAlgosPage((state) => state.symbol)
  const range = useAlgosPage((state) => state.range)
  const strategy = useAlgosPage((state) => state.strategy)
  const setSymbol = useAlgosPage((state) => state.setSymbol)
  const setRange = useAlgosPage((state) => state.setRange)
  const setStrategy = useAlgosPage((state) => state.setStrategy)
  const query = useAlgos(symbol)
  const payload = query.data?.data
  const view = useMemo(() => payload ? windowAlgos(payload, range) : null, [payload, range])
  const selected = view?.strategies.find((entry) => entry.id === strategy) ?? view?.strategies[0]

  useEffect(() => {
    onStatusChange([{ label: 'Algos', envelope: query.data, error: query.error, loading: query.isFetching }], '')
  }, [onStatusChange, query.data, query.error, query.isFetching])

  const equity = useMemo(() => {
    if (!view) return null
    const indexes = keptIndexes(view.labels.length, [])
    const series: LineSeries[] = [
      { label: 'Buy & hold', values: pick(view.buyHold, indexes), color: 'var(--color-text-muted)', dashed: true },
      ...view.strategies.map((entry) => ({
        label: entry.label,
        values: pick(entry.equity, indexes),
        color: SERIES_COLOR[entry.id],
      })),
    ]
    return { labels: pick(view.labels, indexes), series }
  }, [view])

  const detail = useMemo(() => {
    if (!view || !selected) return null
    const indexes = keptIndexes(view.labels.length, selected.markers.map((marker) => marker.index))
    const placed = new Map(indexes.map((index, position) => [index, position]))
    const priceScale = selected.id !== 'macd'
    const series: LineSeries[] = priceScale
      ? [
          { label: 'Close', values: pick(view.closes, indexes), color: 'var(--color-text-muted)' },
          ...selected.overlays.map((overlay, overlayIndex) => ({
            label: overlay.name,
            values: pick(overlay.values, indexes),
            color: overlayIndex === 0 ? 'var(--color-accent)' : overlayIndex === 1 ? 'var(--color-warn)' : 'var(--color-up)',
            dashed: overlay.name === 'Upper' || overlay.name === 'Lower',
          })),
        ]
      : selected.overlays.map((overlay, overlayIndex) => ({
          label: overlay.name,
          values: pick(overlay.values, indexes),
          color: overlayIndex === 0 ? 'var(--color-warn)' : 'var(--color-accent)',
        }))
    const markers = selected.markers.flatMap((marker) => {
      const position = placed.get(marker.index)
      const source = priceScale ? view.closes : selected.overlays[0]?.values
      const value = source?.[marker.index]
      if (position == null || value == null || !Number.isFinite(value)) return []
      return [{ index: position, value, side: marker.side }]
    })
    return { labels: pick(view.labels, indexes), series, markers }
  }, [selected, view])

  return (
    <section className="algos-page">
      <div className="algos-toolbar">
        <SymbolField symbol={symbol} onCommit={setSymbol} />
        <div className="algos-ranges" role="group" aria-label="Range">
          {ALGO_RANGES.map((entry) => (
            <button key={entry} type="button" aria-pressed={entry === range} onClick={() => setRange(entry as AlgoRange)}>
              {entry}
            </button>
          ))}
        </div>
        <p className="algos-note">Sell earns the inverse of the next session. Flat earns nothing.</p>
        <p className="algos-reference">
          Buy & hold {money(view?.buyHoldMetrics.finalValue ?? null)}
          {' · '}
          {signedPercent(view?.buyHoldMetrics.returnPct ?? null)}
          {' · Sharpe '}
          {plain(view?.buyHoldMetrics.sharpe ?? null)}
        </p>
      </div>

      <div className="algos-scoreboard">
        {ALGO_IDS.map((id) => {
          const card = view?.strategies.find((entry) => entry.id === id)
          return (
            <ScoreCard
              key={id}
              card={card}
              label={ALGO_LABELS[id]}
              pressed={id === (selected?.id ?? strategy)}
              onSelect={() => setStrategy(id)}
            />
          )
        })}
      </div>

      <section className="algos-chart" aria-label="Equity curves">
        <header>
          <h2>$10,000 equity</h2>
          <div className="algos-legend">
            <span><i style={{ background: 'var(--color-text-muted)' }} />Buy & hold</span>
            {ALGO_IDS.map((id) => (
              <span key={id}><i style={{ background: SERIES_COLOR[id] }} />{ALGO_LABELS[id]}</span>
            ))}
          </div>
        </header>
        <LineChart
          labels={equity?.labels ?? []}
          series={equity?.series ?? []}
          format={(value) => money(value)}
          baseline="auto"
          empty="No daily closes"
        />
      </section>

      <section className="algos-chart" aria-label="Selected strategy">
        <header>
          <h2>{selected?.label ?? ALGO_LABELS[strategy]}</h2>
          <div className="algos-legend">
            {(detail?.series ?? []).map((entry) => (
              <span key={entry.label}><i style={{ background: entry.color }} />{entry.label}</span>
            ))}
          </div>
        </header>
        <LineChart
          labels={detail?.labels ?? []}
          series={detail?.series ?? []}
          markers={detail?.markers ?? []}
          format={(value) => selected?.id === 'macd' ? plain(value, 2) : money(value)}
          baseline="auto"
          empty="No daily closes"
        />
      </section>
    </section>
  )
}

function ScoreCard({
  card,
  label,
  pressed,
  onSelect,
}: {
  card: AlgoWindowStrategy | undefined
  label: string
  pressed: boolean
  onSelect: () => void
}) {
  const stance = card?.stance ?? 'flat'
  return (
    <button type="button" className="algos-card" aria-pressed={pressed} onClick={onSelect}>
      <strong>{label}</strong>
      <span className={`algos-stance algos-${stance}`}>{card ? stanceLabel(stance) : '—'}</span>
      <b>{money(card?.metrics.finalValue ?? null)}</b>
      <span>{signedPercent(card?.metrics.returnPct ?? null)}</span>
      <small>
        Sharpe {plain(card?.metrics.sharpe ?? null)}
        {' · DD '}
        {signedPercent(card?.metrics.maxDrawdownPct ?? null)}
        {' · Win '}
        {card?.metrics.winRatePct == null ? '—' : `${card.metrics.winRatePct.toFixed(0)}%`}
      </small>
    </button>
  )
}
