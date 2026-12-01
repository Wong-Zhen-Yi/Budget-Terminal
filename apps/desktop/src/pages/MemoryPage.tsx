import { useEffect, useMemo, useState } from 'react'
import { api } from '@/api/client'
import { useMemoryPrices } from '@/api/memoryQueries'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { MemoryLineChart, type MemoryChartSeries } from '@/components/memory/MemoryLineChart'
import {
  MEMORY_CATEGORIES, MEMORY_LONG_RUN_URL, MEMORY_SPOT_URL, basketPerGb,
  type MemoryCategory, type MemoryHistoryPoint, type MemoryQuote,
} from '@shared/memory'
import './MemoryPage.css'

/** Five validated categorical slots; DRAM families draw solid, NAND families dashed. */
const SLOT = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b'] as const
const NAND_DASH = '6 4'
const STYLE: Record<MemoryCategory, { color: string; dash?: string }> = {
  dram: { color: SLOT[0] }, module: { color: SLOT[1] }, lpddr: { color: SLOT[2] }, gddr: { color: SLOT[3] },
  flash: { color: SLOT[4], dash: NAND_DASH }, wafer: { color: SLOT[0], dash: NAND_DASH }, card: { color: SLOT[1], dash: NAND_DASH },
  emmc: { color: SLOT[2], dash: NAND_DASH }, usb: { color: SLOT[3], dash: NAND_DASH },
}
const DEFAULT_VISIBLE: MemoryCategory[] = ['dram', 'module', 'gddr', 'flash', 'wafer', 'card']
const OVERLAY_COLOR = 'var(--color-text)'
const RANGES = [{ id: '1Y', years: 1 }, { id: '3Y', years: 3 }, { id: '5Y', years: 5 }, { id: 'All', years: Infinity }] as const
type RangeId = (typeof RANGES)[number]['id']
const DAY = 86_400_000

const unitPrice = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const wholeUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const monthYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const shortDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const yearOnly = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'UTC' })
const shortMonth = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })

function perGb(value: number): string {
  if (value >= 1_000) return wholeUsd.format(value)
  if (value >= 1) return unitPrice.format(value)
  return `$${value.toPrecision(3)}`
}

const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumSignificantDigits: 3 })

/** Short axis and long-run labels: $3.8T, $12K, $5, $0.03. */
function shortUsd(value: number): string {
  return value >= 1 ? compactUsd.format(value) : `$${Number(value.toPrecision(2))}`
}

function money(value: number): string {
  return value >= 1_000 ? wholeUsd.format(value) : unitPrice.format(value)
}

function signed(value: number, digits = 1): string {
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}%`
}

const dateTime = (date: string) => Date.parse(`${date}T00:00:00Z`)
const label = (id: MemoryCategory) => MEMORY_CATEGORIES.find(category => category.id === id)!

interface CategoryReading {
  value?: number
  yearAgo?: number
  low?: { value: number; date: string }
  high?: { value: number; date: string }
}

function categoryReading(history: MemoryHistoryPoint[], current: number | undefined, pick: (point: MemoryHistoryPoint) => number | undefined): CategoryReading {
  const series = history.flatMap(point => { const value = pick(point); return value === undefined ? [] : [{ date: point.date, value }] })
  const value = current ?? series.at(-1)?.value
  if (!series.length || value === undefined) return { value }
  const latest = dateTime(series.at(-1)!.date)
  let yearAgo: { gap: number; value: number } | undefined
  for (const point of series) {
    const gap = Math.abs(dateTime(point.date) - (latest - 365 * DAY))
    if (gap <= 60 * DAY && (!yearAgo || gap < yearAgo.gap)) yearAgo = { gap, value: point.value }
  }
  const low = series.reduce((best, point) => point.value < best.value ? point : best)
  const high = series.reduce((best, point) => point.value > best.value ? point : best)
  return { value, yearAgo: yearAgo?.value, low, high }
}

function Tile({ title, reading, caption, format = perGb }: { title: string; reading: CategoryReading; caption: string; format?: (value: number) => string }) {
  const { value, yearAgo, low, high } = reading
  const change = value !== undefined && yearAgo ? 100 * (value / yearAgo - 1) : undefined
  const span = low && high && high.value > low.value ? Math.log(high.value / low.value) : undefined
  const position = span && value !== undefined ? Math.min(1, Math.max(0, Math.log(value / low!.value) / span)) : undefined
  return <article className="mem-tile">
    <h2>{title}</h2>
    <p className="mem-tile__value num">{value === undefined ? '—' : format(value)}</p>
    <p className="mem-tile__change">
      {change === undefined ? <span className="mem-dim">No reading a year earlier</span>
        : <><span className={`num ${change >= 0 ? 'mem-up' : 'mem-down'}`}>{signed(change)}</span> <span className="mem-dim">vs a year ago</span></>}
    </p>
    <div className="mem-range" aria-label={position === undefined ? 'Historical range unavailable'
      : `Position in recorded range: ${Math.round(position * 100)}% of the way from low to high (log scale)`}>
      <div className="mem-range__track">{position !== undefined && <span style={{ left: `${position * 100}%` }} />}</div>
      <div className="mem-range__ends">
        <span>{low ? `${format(low.value)} · ${shortMonth.format(dateTime(low.date))}` : '—'}</span>
        <span>{high ? `${format(high.value)} · ${shortMonth.format(dateTime(high.date))}` : '—'}</span>
      </div>
    </div>
    <p className="mem-tile__caption">{caption}</p>
  </article>
}

function SpotBoard({ quotes, overlays, onToggle }: { quotes: MemoryQuote[]; overlays: string[]; onToggle: (id: string) => void }) {
  const groups = MEMORY_CATEGORIES.map(category => ({ category, lines: quotes.filter(quote => quote.category === category.id) }))
    .filter(group => group.lines.length)
  if (!groups.length) return <p className="mem-empty">The public price boards could not be read.</p>
  return <div className="mem-board__scroll">
    <table className="mem-board__table">
      <thead><tr><th scope="col">Part</th><th scope="col">Unit</th><th scope="col">$/GB</th><th scope="col">Chg</th></tr></thead>
      {groups.map(({ category, lines }) => {
        const style = STYLE[category.id]
        const basket = basketPerGb(lines)
        const updated = Math.max(...lines.map(line => line.updatedAt))
        return <tbody key={category.id}>
          <tr className="mem-board__group">
            <th scope="rowgroup" colSpan={2}>
              <i className="mem-swatch" style={{ borderColor: style.color, borderStyle: style.dash ? 'dashed' : 'solid' }} />
              {category.label}<span className="mem-dim"> · {lines[0].cadence} · {shortDay.format(updated)}</span>
            </th>
            <td className="num">{basket === undefined ? '—' : perGb(basket)}</td><td />
          </tr>
          {lines.map(line => {
            const selected = overlays.includes(line.id)
            return <tr key={line.id} className={selected ? 'mem-board__row is-selected' : 'mem-board__row'}>
              <th scope="row">
                <button type="button" aria-pressed={selected} onClick={() => onToggle(line.id)}
                  title={selected ? 'Remove this part from the chart' : 'Draw this part on the chart'}>
                  {line.name}{line.ett && <span className="mem-ett" title="Effectively tested: lower-grade parts, excluded from category baskets">eTT</span>}
                </button>
              </th>
              <td className="num">{money(line.average)}</td>
              <td className="num">{perGb(line.perGb)}</td>
              <td className={`num ${line.changePct === undefined || line.changePct === 0 ? 'mem-dim' : line.changePct > 0 ? 'mem-up' : 'mem-down'}`}>
                {line.changePct === undefined ? '—' : signed(line.changePct, 2)}
              </td>
            </tr>
          })}
        </tbody>
      })}
    </table>
  </div>
}

export function MemoryPage({ onStatusChange }: { onStatusChange: (panels: PanelStatus[], sourcePath: string) => void }) {
  const { data, error, isFetching, isPending } = useMemoryPrices()
  const [range, setRange] = useState<RangeId>('5Y')
  const [mode, setMode] = useState<'price' | 'indexed'>('price')
  const [visible, setVisible] = useState<MemoryCategory[]>(DEFAULT_VISIBLE)
  const [overlays, setOverlays] = useState<string[]>([])
  const [linkError, setLinkError] = useState(false)
  useEffect(() => onStatusChange([{ label: 'Memory prices', envelope: data, error, loading: isFetching }], ''),
    [data, error, isFetching, onStatusChange])

  const payload = data?.data
  const quotes = useMemo(() => payload?.quotes ?? [], [payload])
  const history = useMemo(() => payload?.history ?? [], [payload])
  const longRun = useMemo(() => payload?.longRun ?? [], [payload])
  const archive = payload?.archive

  const live = (category: MemoryCategory) => basketPerGb(quotes.filter(quote => quote.category === category))
  const dram = categoryReading(history, live('dram'), point => point.categories.dram)
  const modules = categoryReading(history, live('module'), point => point.categories.module)
  const wafers = categoryReading(history, live('wafer'), point => point.categories.wafer)
  const cards = categoryReading(history, live('card'), point => point.categories.card)
  const ratioOf = (point: MemoryHistoryPoint) => point.categories.dram && point.categories.wafer ? point.categories.dram / point.categories.wafer : undefined
  const premium = categoryReading(history, dram.value && wafers.value ? dram.value / wafers.value : undefined, ratioOf)

  const present = useMemo(() => MEMORY_CATEGORIES.filter(category => history.some(point => point.categories[category.id] !== undefined)
    || quotes.some(quote => quote.category === category.id)), [history, quotes])

  const series = useMemo<MemoryChartSeries[]>(() => {
    const latest = history.length ? dateTime(history.at(-1)!.date) : 0
    const years = RANGES.find(option => option.id === range)!.years
    const from = Number.isFinite(years) ? latest - years * 365.25 * DAY : -Infinity
    const inRange = history.filter(point => dateTime(point.date) >= from)
    const build = (key: string, text: string, color: string, dash: string | undefined, pick: (point: MemoryHistoryPoint) => number | undefined) => {
      const points = inRange.flatMap(point => { const value = pick(point); return value === undefined ? [] : [[dateTime(point.date), value] as [number, number]] })
      const base = points[0]?.[1]
      return { key, label: text, color, dash, points: mode === 'indexed' && base ? points.map(([time, value]) => [time, 100 * value / base] as [number, number]) : points }
    }
    return [
      ...visible.filter(id => present.some(category => category.id === id))
        .map(id => build(id, label(id).short, STYLE[id].color, STYLE[id].dash, point => point.categories[id])),
      ...overlays.map(id => build(id, quotes.find(quote => quote.id === id)?.name.split(' ').slice(0, 2).join(' ') ?? id,
        OVERLAY_COLOR, '1 3', point => point.items[id])),
    ].filter(line => line.points.length)
  }, [history, range, mode, visible, overlays, present, quotes])

  const longRunSeries = useMemo<MemoryChartSeries[]>(() => ([
    ['dram', 'DRAM', STYLE.dram.color, undefined], ['flash', 'Flash', STYLE.flash.color, NAND_DASH],
    ['ssd', 'SSD', SLOT[2], undefined], ['hdd', 'Disk', SLOT[3], undefined],
  ] as const).map(([key, text, color, dash]) => ({
    key, label: text, color, dash,
    points: longRun.flatMap(point => point[key] === undefined ? [] : [[Date.UTC(point.year, 6, 1), point[key]!] as [number, number]]),
  })), [longRun])

  const toggle = (id: MemoryCategory) => setVisible(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])
  const toggleOverlay = (id: string) => setOverlays(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id].slice(-3))
  const open = async (url: string) => {
    setLinkError(false)
    try { await api.openExternal(url) } catch { setLinkError(true) }
  }
  const firstDate = history[0]?.date
  const coverage = archive?.running && archive.captures
    ? `Reading archive ${archive.examined}/${archive.captures} months`
    : firstDate ? `Monthly since ${monthYear.format(dateTime(firstDate))} · plus readings saved here` : 'History builds as the archive is read'
  const boardUpdated = quotes.length ? Math.max(...quotes.map(quote => quote.updatedAt)) : undefined

  return <div className="mem-page" data-memory-page><div className="mem-frame">
    <header className="mem-header">
      <div>
        <h1>Memory <span>/ price per gigabyte</span></h1>
        <p>Spot quotes from DRAMeXchange, each divided by the gigabytes it carries{boardUpdated ? ` · board updated ${shortDay.format(boardUpdated)}` : ''}.</p>
      </div>
      <div className="mem-sources">
        <button type="button" onClick={() => void open(MEMORY_SPOT_URL)}>DRAMeXchange ↗</button>
        <button type="button" onClick={() => void open(MEMORY_LONG_RUN_URL)}>Our World in Data ↗</button>
        {linkError && <span role="status">Could not open the source.</span>}
      </div>
    </header>

    <section className="mem-tiles" aria-label="Price per gigabyte by memory type">
      <Tile title="DRAM chips" reading={dram} caption="Graded DDR3–DDR5 chips, capacity-weighted" />
      <Tile title="DRAM modules" reading={modules} caption="UDIMM and RDIMM spot" />
      <Tile title="NAND wafers" reading={wafers} caption="TLC die-equivalent spot" />
      <Tile title="Memory cards" reading={cards} caption="MicroSD spot" />
      <Tile title="DRAM ÷ NAND" reading={premium} format={value => `${value >= 100 ? value.toFixed(0) : value.toFixed(1)}×`}
        caption="GB of NAND wafer one GB of DRAM buys" />
    </section>

    <section className="mem-history" aria-labelledby="mem-history-title">
      <div className="mem-panel-head">
        <h2 id="mem-history-title">All memory, $/GB over time</h2>
        <div className="mem-controls">
          <div className="mem-seg" role="group" aria-label="Chart scale">
            <button type="button" aria-pressed={mode === 'price'} onClick={() => setMode('price')}>$/GB · log</button>
            <button type="button" aria-pressed={mode === 'indexed'} onClick={() => setMode('indexed')}>Indexed = 100</button>
          </div>
          <div className="mem-seg" role="group" aria-label="Time range">
            {RANGES.map(option => <button key={option.id} type="button" aria-pressed={range === option.id} onClick={() => setRange(option.id)}>{option.id}</button>)}
          </div>
        </div>
      </div>
      <div className="mem-legend" role="group" aria-label="Memory types on the chart">
        {present.map(category => {
          const style = STYLE[category.id]
          return <button key={category.id} type="button" aria-pressed={visible.includes(category.id)} onClick={() => toggle(category.id)}>
            <i className="mem-swatch" style={{ borderColor: style.color, borderStyle: style.dash ? 'dashed' : 'solid' }} />{category.label}
          </button>
        })}
        <span className="mem-coverage" aria-live="polite">{coverage}</span>
      </div>
      <MemoryLineChart series={series} scale={mode === 'price' ? 'log' : 'linear'}
        format={mode === 'price' ? perGb : value => value.toFixed(0)} tickFormat={mode === 'price' ? shortUsd : value => value.toFixed(0)}
        formatDate={time => (series.length && series.some(line => line.points.length && line.points.at(-1)![0] - line.points[0][0] > 2 * 365 * DAY) ? monthYear : shortDay).format(time)}
        maxGapMs={120 * DAY} reference={mode === 'indexed' ? 100 : undefined}
        empty={isPending ? 'Loading memory prices…' : 'History appears here as archived boards are read.'}
        ariaLabel="Price per gigabyte by memory type over time. Use the arrow keys to step through dates." />
      <p className="mem-note">Lines are capacity-weighted baskets of graded parts (one of each listed part ÷ total GB). Dashed = NAND. Pick a part on the board to add its own line.</p>
    </section>

    <section className="mem-board" aria-labelledby="mem-board-title">
      <div className="mem-panel-head">
        <h2 id="mem-board-title">Spot board</h2>
        <span className="mem-dim">Session average · USD</span>
      </div>
      {isPending && !quotes.length ? <p className="mem-empty">Loading price boards…</p>
        : <SpotBoard quotes={quotes} overlays={overlays} onToggle={toggleOverlay} />}
    </section>

    <section className="mem-longrun" aria-labelledby="mem-longrun-title">
      <div className="mem-panel-head">
        <h2 id="mem-longrun-title">Since 1956 · constant 2020 $/GB</h2>
        <span className="mem-dim">Annual · McCallum via OWID</span>
      </div>
      <MemoryLineChart compact series={longRunSeries} scale="log" format={shortUsd} formatDate={time => yearOnly.format(time)}
        maxGapMs={12 * 365 * DAY} empty={isPending ? 'Loading…' : 'Long-run prices unavailable.'}
        ariaLabel="Inflation-adjusted price per gigabyte of DRAM, flash, SSD and disk since 1956, log scale." />
    </section>
  </div></div>
}
