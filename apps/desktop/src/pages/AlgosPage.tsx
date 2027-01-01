import { useEffect, useMemo, useState } from 'react'

import { ALGO_IDS, ALGO_RANGES, type AlgoId, type AlgoRange } from '@shared/contract'
import { ALGOS, windowAlgos, type AlgoWindowStrategy } from '@shared/algos'
import { TickerInput } from '@/components/ui/TickerInput'
import { useAlgos } from '@/api/algosQueries'
import { LineChart, type LineSeries } from '@/components/charts/LineChart'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { useAlgosPage, type AlgoSort } from '@/stores/algos'
import '@/styles/algos.css'

const MAX_POINTS = 480
/** Algos take these in `ALGO_IDS` order, so adding one at the end recolours nothing. */
const ALGO_COLORS = [
  'var(--color-up)', 'var(--color-accent)', 'var(--color-warn)', 'var(--color-text)',
  '#9d7ce0', '#55c2d9', '#d96fa7', '#8bc34a',
]

const BENCHMARK: AlgoId = 'hold'
const RULE_IDS: readonly AlgoId[] = ALGO_IDS.filter((id) => id !== BENCHMARK)

function algoColor(id: AlgoId): string {
  return id === BENCHMARK ? 'var(--color-text-muted)' : ALGO_COLORS[RULE_IDS.indexOf(id) % ALGO_COLORS.length]
}

const COLUMNS: Array<{ key: AlgoSort; label: string }> = [
  { key: 'returnPct', label: 'Return' },
  { key: 'sharpe', label: 'Sharpe' },
  { key: 'maxDrawdownPct', label: 'Max drawdown' },
  { key: 'winRatePct', label: 'Win days' },
  { key: 'trades', label: 'Trades' },
]

interface AlgoRow {
  id: AlgoId
  entry: AlgoWindowStrategy | undefined
  /** Return above or below buy and hold, in percentage points. */
  excess: number | null
}

function sortValue({ id, entry }: AlgoRow, sort: AlgoSort): number | string | null {
  if (sort === 'label') return ALGOS[id].label
  if (!entry) return null
  return sort === 'trades' ? entry.markers.length : entry.metrics[sort]
}

function sortRows(rows: readonly AlgoRow[], sort: AlgoSort, descending: boolean): AlgoRow[] {
  return [...rows].sort((left, right) => {
    const a = sortValue(left, sort)
    const b = sortValue(right, sort)
    if (a == null || b == null) return Number(a == null) - Number(b == null)
    const order = typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b)) : a - b
    return descending ? -order : order
  })
}

function money(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `$${value.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
}

function signedPercent(value: number | null, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`
}

function signedPoints(value: number | null): string {
  const text = signedPercent(value)
  return text === '—' ? text : text.replace('%', ' pts')
}

function plain(value: number | null, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return value.toFixed(digits)
}

function toneClass(value: number | null | undefined): string | undefined {
  if (value == null || !Number.isFinite(value) || value === 0) return undefined
  return value > 0 ? 'algos-buy' : 'algos-sell'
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
    <TickerInput
      className="algos-symbol"
      aria-label="Symbol"
      value={draft}
      spellCheck={false}
      onValueChange={value => setDraft(value.toUpperCase())}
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
  const hidden = useAlgosPage((state) => state.hidden)
  const sort = useAlgosPage((state) => state.sort)
  const descending = useAlgosPage((state) => state.descending)
  const query = useAlgos(symbol)
  const payload = query.data?.data
  const view = useMemo(() => payload ? windowAlgos(payload, range) : null, [payload, range])
  const selected = view?.strategies.find((entry) => entry.id === strategy) ?? view?.strategies[0]
  const selectedId = selected?.id ?? strategy
  const rows = useMemo(() => {
    const benchmark = view?.strategies.find((entry) => entry.id === BENCHMARK)?.metrics.returnPct ?? null
    const all = ALGO_IDS.map((id): AlgoRow => {
      const entry = view?.strategies.find((candidate) => candidate.id === id)
      const result = entry?.metrics.returnPct ?? null
      return { id, entry, excess: id === BENCHMARK || result == null || benchmark == null ? null : result - benchmark }
    })
    return sortRows(all, sort, descending)
  }, [view, sort, descending])

  useEffect(() => {
    onStatusChange([{ label: 'Algos', envelope: query.data, error: query.error, loading: query.isFetching }], '')
  }, [onStatusChange, query.data, query.error, query.isFetching])

  const equity = useMemo(() => {
    if (!view) return null
    const indexes = keptIndexes(view.labels.length, [])
    const series: LineSeries[] = [
      ...view.strategies
        .filter((entry) => !hidden.includes(entry.id))
        // The selected algo is drawn last, on top of the rest.
        .sort((left, right) => Number(left.id === selectedId) - Number(right.id === selectedId))
        .map((entry) => ({
          label: entry.label,
          values: pick(entry.equity, indexes),
          color: algoColor(entry.id),
          dashed: entry.id === BENCHMARK,
          faded: entry.id !== selectedId && entry.id !== BENCHMARK,
        })),
    ]
    return { labels: pick(view.labels, indexes), series }
  }, [view, hidden, selectedId])

  const detail = useMemo(() => {
    if (!view || !selected) return null
    const indexes = keptIndexes(view.labels.length, selected.markers.map((marker) => marker.index))
    const placed = new Map(indexes.map((index, position) => [index, position]))
    const priceScale = ALGOS[selected.id].scale === 'price'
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
      </div>

      <div className="algos-charts">
        <section className="algos-chart" aria-label="Equity curves">
          <header>
            <h2>$10,000 equity</h2>
            <div className="algos-legend">
              {(equity?.series ?? []).filter((entry) => !entry.faded).map((entry) => (
                <span key={entry.label}><i style={{ background: entry.color }} />{entry.label}</span>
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
            <h2>{ALGOS[selectedId]?.label}</h2>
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
            format={(value) => ALGOS[selectedId].scale === 'own' ? plain(value, 2) : money(value)}
            baseline="auto"
            empty="No daily closes"
          />
        </section>
      </div>

      <Leaderboard rows={rows} selectedId={selectedId} />
    </section>
  )
}

function Leaderboard({ rows, selectedId }: { rows: AlgoRow[]; selectedId: AlgoId }) {
  const hidden = useAlgosPage((state) => state.hidden)
  const sort = useAlgosPage((state) => state.sort)
  const descending = useAlgosPage((state) => state.descending)
  const setStrategy = useAlgosPage((state) => state.setStrategy)
  const toggleHidden = useAlgosPage((state) => state.toggleHidden)
  const setAllHidden = useAlgosPage((state) => state.setAllHidden)
  const sortBy = useAlgosPage((state) => state.sortBy)
  const shown = ALGO_IDS.filter((id) => !hidden.includes(id)).length
  const ariaSort = (key: AlgoSort) => sort !== key ? 'none' : descending ? 'descending' : 'ascending'
  const sortButton = (key: AlgoSort, label: string) => (
    <button type="button" onClick={() => sortBy(key)}>
      {label}
      <span aria-hidden="true">{sort === key ? (descending ? ' ▾' : ' ▴') : ''}</span>
    </button>
  )

  return (
    <div className="algos-leaderboard">
      <table>
        <thead>
          <tr>
            <th className="algos-name" aria-sort={ariaSort('label')}>
              <div>
                <input
                  type="checkbox"
                  aria-label="Show every algo on the equity chart"
                  checked={shown === ALGO_IDS.length}
                  ref={(element) => { if (element) element.indeterminate = shown > 0 && shown < ALGO_IDS.length }}
                  onChange={() => setAllHidden(shown === ALGO_IDS.length)}
                />
                {sortButton('label', 'Algo')}
              </div>
            </th>
            <th className="algos-signal">Signal</th>
            <th className="algos-rule">Rule</th>
            <th>$10,000 became</th>
            {COLUMNS.slice(0, 1).map((column) => (
              <th key={column.key} aria-sort={ariaSort(column.key)}>{sortButton(column.key, column.label)}</th>
            ))}
            <th>vs hold</th>
            {COLUMNS.slice(1).map((column) => (
              <th key={column.key} aria-sort={ariaSort(column.key)}>{sortButton(column.key, column.label)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, entry, excess }) => {
            const { label, rule } = ALGOS[id]
            const metrics = entry?.metrics
            const stance = entry?.stance ?? 'flat'
            return (
              <tr
                key={id}
                data-algo={id}
                data-selected={id === selectedId || undefined}
                onClick={() => setStrategy(id)}
              >
                <td className="algos-name">
                  <div>
                    <input
                      type="checkbox"
                      aria-label={`Show ${label} on the equity chart`}
                      checked={!hidden.includes(id)}
                      style={{ accentColor: algoColor(id) }}
                      onClick={(event) => event.stopPropagation()}
                      onChange={() => toggleHidden(id)}
                    />
                    <i style={{ background: algoColor(id) }} />
                    <button type="button" aria-pressed={id === selectedId}>{label}</button>
                  </div>
                </td>
                <td className={`algos-signal algos-stance algos-${stance}`}>{entry ? stanceLabel(stance) : '—'}</td>
                <td className="algos-rule" title={rule}>{rule}</td>
                <td>{money(metrics?.finalValue ?? null)}</td>
                <td className={toneClass(metrics?.returnPct)}>{signedPercent(metrics?.returnPct ?? null)}</td>
                <td className={toneClass(excess)}>{id === BENCHMARK ? '—' : signedPoints(excess)}</td>
                <td>{plain(metrics?.sharpe ?? null)}</td>
                <td>{signedPercent(metrics?.maxDrawdownPct ?? null)}</td>
                <td>{metrics?.winRatePct == null ? '—' : `${metrics.winRatePct.toFixed(0)}%`}</td>
                <td>{entry ? entry.markers.length : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
