import { useLayoutEffect, useRef, useState } from 'react'

import type { PositionRow } from '@shared/portfolioMath'
import { PrivateNumber } from '@/components/ui/NumberPrivacy'
import { currency, percent, plainPercent } from '@/lib/format'

/** Heading, label block and bottom padding heights in rem; they match h-8, three h-5 lines and pb-2 below. */
const HEADING_REM = 2
const LABELS_REM = 3.75
const PADDING_REM = 0.5
/** Horizontal padding (px-2 on each side) and the narrowest column that still fits "+$12,345". */
const SIDE_PADDING_REM = 1
const COLUMN_REM = 4.75
/** With room for fewer columns than this the strip would be a heading and a sliver, so it hides. */
const MIN_COLUMNS = 2

/** Today's dollar move for a position, from its market value and the day's percent change. */
function dayMove(row: PositionRow): number | null {
  if (row.marketValue === null || row.changePercent === null || row.changePercent <= -100) return null
  return row.marketValue - row.marketValue / (1 + row.changePercent / 100)
}

/**
 * Fills the space under a short positions table with what changed today: one column per
 * holding, largest dollar movers on the left, each with a bar that rises for gains and
 * falls for losses from a shared zero line. Columns sit side by side so a short strip still
 * shows many tickers. A long table takes the height instead, and this strip disappears.
 */
export function DayContribution({ rows }: { rows: PositionRow[] }) {
  const host = useRef<HTMLDivElement>(null)
  // How many whole columns fit across, and whether the height leaves room for the labels.
  // Columns that do not fit are left out rather than squeezed.
  const [capacity, setCapacity] = useState(0)
  const [tallEnough, setTallEnough] = useState(false)
  useLayoutEffect(() => {
    const element = host.current
    if (!element) return
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      setCapacity(Math.max(0, Math.floor((element.clientWidth - SIDE_PADDING_REM * rem) / (COLUMN_REM * rem))))
      setTallEnough(element.clientHeight >= (HEADING_REM + LABELS_REM + PADDING_REM) * rem)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const movers = rows
    .map((row) => ({ row, move: dayMove(row) }))
    .filter((entry) => entry.row.shares > 0 && entry.move !== null)
    .sort((a, b) => Math.abs(b.move ?? 0) - Math.abs(a.move ?? 0))
  const total = movers.reduce((sum, entry) => sum + (entry.move ?? 0), 0)
  const visible = tallEnough && capacity >= MIN_COLUMNS
  const shown = movers.slice(0, capacity)
  const partial = shown.length < movers.length
  // The zero line sits where the tallest gain and deepest loss split the chart height, so a
  // day of only gains uses the whole height for upward bars instead of leaving half empty.
  const maxUp = Math.max(0, ...shown.map((entry) => entry.move ?? 0))
  const maxDown = Math.max(0, ...shown.map((entry) => -(entry.move ?? 0)))
  const span = maxUp + maxDown
  const zero = span ? (maxUp / span) * 100 : 100

  return (
    <div ref={host} data-day-contribution={visible && movers.length ? 'shown' : 'hidden'}
      className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border">
      {visible && movers.length ? <>
        <div className="flex h-8 shrink-0 items-center gap-3 px-2 text-2xs">
          <span className="font-semibold tracking-wide text-text uppercase">Today by position</span>
          <span className="truncate text-text-muted">
            {partial ? `Top ${shown.length} of ${movers.length} by dollar move` : 'Largest dollar moves first'}
          </span>
          <span className={`num ml-auto shrink-0 ${total >= 0 ? 'text-up' : 'text-down'}`} title="Net move across all positions today">
            <PrivateNumber>{`${total >= 0 ? '+' : '-'}${currency(Math.abs(total))}`}</PrivateNumber>
          </span>
        </div>
        <ul className="grid min-h-0 flex-1 px-2 pb-2"
          style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
          {shown.map(({ row, move }) => {
            const up = (move ?? 0) >= 0
            const height = span ? Math.max(2, (Math.abs(move ?? 0) / span) * 100) : 0
            const signed = `${up ? '+' : '-'}${currency(Math.abs(move ?? 0), 0)}`
            const weight = row.weight === null ? '--' : plainPercent(row.weight)
            return (
              <li key={row.ticker} className="flex min-h-0 min-w-0 flex-col text-2xs"
                title={`${row.ticker} · weight ${weight} · ${percent(row.changePercent)} today`}>
                <span className="relative min-h-0 flex-1" aria-hidden="true">
                  <span className="absolute inset-x-0 h-px bg-border-strong" style={{ top: `${zero}%` }} />
                  <span
                    className={`absolute left-1/2 w-3/5 max-w-7 -translate-x-1/2 ${up ? 'rounded-t-sm bg-up/70' : 'rounded-b-sm bg-down/70'}`}
                    style={up ? { bottom: `${100 - zero}%`, height: `${height}%` } : { top: `${zero}%`, height: `${height}%` }}
                  />
                </span>
                <span className="h-5 truncate text-center font-semibold text-text">{row.ticker}</span>
                <span className={`num h-5 truncate text-center ${up ? 'text-up' : 'text-down'}`}>
                  <PrivateNumber>{signed}</PrivateNumber>
                </span>
                <span className={`num h-5 truncate text-center ${up ? 'text-up' : 'text-down'}`}>{percent(row.changePercent)}</span>
              </li>
            )
          })}
        </ul>
      </> : null}
    </div>
  )
}
