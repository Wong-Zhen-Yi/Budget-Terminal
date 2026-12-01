import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

export interface MemoryChartSeries {
  key: string
  label: string
  color: string
  dash?: string
  /** [epoch ms, value] pairs, ascending. */
  points: Array<[number, number]>
}

interface Props {
  series: MemoryChartSeries[]
  scale: 'log' | 'linear'
  format: (value: number) => string
  /** Axis labels; defaults to `format`. Keep it short so ticks fit the gutter. */
  tickFormat?: (value: number) => string
  formatDate: (time: number) => string
  /** Break a line rather than bridge a gap longer than this. */
  maxGapMs: number
  empty: string
  ariaLabel: string
  /** Reference line (e.g. 100 for an indexed view). */
  reference?: number
  compact?: boolean
}

const LABEL_GAP = 13

function logTicks(min: number, max: number): number[] {
  const ticks: number[] = []
  for (let exponent = Math.floor(Math.log10(min)); exponent <= Math.ceil(Math.log10(max)); exponent++) {
    for (const step of [1, 2, 5]) {
      const value = step * 10 ** exponent
      if (value >= min * 0.999 && value <= max * 1.001) ticks.push(value)
    }
  }
  // Wide ranges keep only the decades so labels never crowd.
  if (ticks.length <= 7) return ticks
  const decades = ticks.filter(value => Math.abs(Math.log10(value) % 1) < 1e-9)
  const every = Math.ceil(decades.length / 6)
  return decades.filter(value => Math.round(Math.log10(value)) % every === 0)
}

function linearTicks(min: number, max: number, count = 5): number[] {
  const raw = (max - min) / count
  const magnitude = 10 ** Math.floor(Math.log10(raw || 1))
  const step = [1, 2, 2.5, 5, 10].map(value => value * magnitude).find(value => value >= raw) ?? raw
  const ticks: number[] = []
  for (let value = Math.ceil(min / step) * step; value <= max + step * 1e-6; value += step) ticks.push(Number(value.toPrecision(12)))
  return ticks
}

function timeTicks(start: number, end: number, width: number): number[] {
  const years = (end - start) / (365.25 * 86_400_000)
  const room = Math.max(2, Math.floor(width / 90))
  const first = new Date(start)
  if (years > 2) {
    const every = [1, 2, 5, 10, 20].find(step => years / step <= room) ?? 25
    const ticks: number[] = []
    for (let year = Math.ceil(first.getUTCFullYear() / every) * every; ; year += every) {
      const time = Date.UTC(year, 0, 1)
      if (time > end) break
      if (time >= start) ticks.push(time)
    }
    return ticks
  }
  const months = Math.max(1, Math.round(years * 12))
  const every = [1, 2, 3, 6].find(step => months / step <= room) ?? 12
  const ticks: number[] = []
  for (let index = 0; index < 400; index++) {
    const date = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + index, 1))
    const time = date.getTime()
    if (time > end) break
    if (time >= start && date.getUTCMonth() % every === 0) ticks.push(time)
  }
  return ticks
}

export function MemoryLineChart({ series, scale, format, tickFormat = format, formatDate, maxGapMs, empty, ariaLabel, reference, compact = false }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 640, height: 280 })
  const [hover, setHover] = useState<number>()

  useEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width > 0 && height > 0) setSize({ width, height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const model = useMemo(() => {
    const drawn = series.map(line => ({ ...line, points: line.points.filter(([, value]) => Number.isFinite(value) && (scale === 'linear' || value > 0)) }))
      .filter(line => line.points.length)
    const values = drawn.flatMap(line => line.points.map(([, value]) => value))
    const times = [...new Set(drawn.flatMap(line => line.points.map(([time]) => time)))].sort((a, b) => a - b)
    if (!values.length || !times.length) return undefined
    let low = Math.min(...values, reference ?? Infinity)
    let high = Math.max(...values, reference ?? -Infinity)
    if (scale === 'log') {
      if (high / low < 4) { const mid = Math.sqrt(high * low); low = mid / 2; high = mid * 2 }
      low /= 1.15; high *= 1.15
    } else {
      const span = high - low || Math.abs(high) || 1
      low -= span * 0.08; high += span * 0.08
    }
    const lookup = drawn.map(line => new Map(line.points))
    return { drawn, times, low, high, lookup }
  }, [series, scale, reference])

  const pad = { top: 12, right: compact ? 64 : 92, bottom: 24, left: compact ? 44 : 52 }
  const plotWidth = Math.max(40, size.width - pad.left - pad.right)
  const plotHeight = Math.max(40, size.height - pad.top - pad.bottom)

  if (!model) return <div ref={box} className="mem-chart mem-chart--empty"><p>{empty}</p></div>

  const { drawn, times, low, high, lookup } = model
  const start = times[0]
  const end = times.length > 1 ? times.at(-1)! : start + 86_400_000
  const x = (time: number) => pad.left + (end === start ? plotWidth / 2 : (time - start) / (end - start) * plotWidth)
  const y = scale === 'log'
    ? (value: number) => pad.top + (1 - (Math.log(value) - Math.log(low)) / (Math.log(high) - Math.log(low))) * plotHeight
    : (value: number) => pad.top + (1 - (value - low) / (high - low)) * plotHeight
  const yTicks = scale === 'log' ? logTicks(low, high) : linearTicks(low, high)
  const xTicks = timeTicks(start, end, plotWidth)

  const paths = drawn.map(line => {
    let d = ''
    let previous: number | undefined
    for (const [time, value] of line.points) {
      d += `${previous === undefined || time - previous > maxGapMs ? 'M' : 'L'}${x(time).toFixed(1)},${y(value).toFixed(1)}`
      previous = time
    }
    return d
  })

  // End-of-line labels, pushed apart so neighbours never overlap.
  const labels = drawn.map((line, index) => ({ index, y: y(line.points.at(-1)![1]) })).sort((a, b) => a.y - b.y)
  for (let index = 1; index < labels.length; index++) labels[index].y = Math.max(labels[index].y, labels[index - 1].y + LABEL_GAP)
  const overflow = (labels.at(-1)?.y ?? 0) - (pad.top + plotHeight)
  if (overflow > 0) labels.forEach(label => { label.y -= overflow })
  for (let index = labels.length - 2; index >= 0; index--) labels[index].y = Math.min(labels[index].y, labels[index + 1].y - LABEL_GAP)

  const hovered = hover === undefined ? undefined : times[Math.min(hover, times.length - 1)]
  const readings = hovered === undefined ? [] : drawn
    .map((line, index) => ({ line, value: lookup[index].get(hovered) }))
    .filter((entry): entry is { line: typeof drawn[number]; value: number } => entry.value !== undefined)
    .sort((a, b) => b.value - a.value)

  function nearest(clientX: number, element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    const time = start + ((clientX - rect.left - pad.left) / plotWidth) * (end - start)
    let best = 0
    for (let index = 1; index < times.length; index++) if (Math.abs(times[index] - time) < Math.abs(times[best] - time)) best = index
    return best
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const step = event.shiftKey ? 12 : 1
      setHover(current => Math.max(0, Math.min(times.length - 1, (current ?? times.length - 1) + (event.key === 'ArrowLeft' ? -step : step))))
    } else if (event.key === 'Home') setHover(0)
    else if (event.key === 'End') setHover(times.length - 1)
    else if (event.key === 'Escape') setHover(undefined)
  }

  const tipLeft = hovered === undefined ? 0 : x(hovered)
  const flip = tipLeft > size.width * 0.6

  return <div ref={box} className={`mem-chart${compact ? ' mem-chart--compact' : ''}`} tabIndex={0} role="group" aria-label={ariaLabel}
    onKeyDown={onKeyDown} onBlur={() => setHover(undefined)}
    onPointerMove={(event: PointerEvent<HTMLDivElement>) => setHover(nearest(event.clientX, event.currentTarget))}
    onPointerLeave={() => setHover(undefined)}>
    <svg width={size.width} height={size.height} aria-hidden="true">
      {yTicks.map(tick => <g key={tick} className="mem-chart__grid">
        <line x1={pad.left} x2={pad.left + plotWidth} y1={y(tick)} y2={y(tick)} />
        <text x={pad.left - 6} y={y(tick)} dy="0.32em" textAnchor="end">{tickFormat(tick)}</text>
      </g>)}
      {xTicks.map(tick => <text key={tick} className="mem-chart__axis" x={x(tick)} y={pad.top + plotHeight + 16} textAnchor="middle">
        {formatDate(tick)}
      </text>)}
      {reference !== undefined && reference >= low && reference <= high
        && <line className="mem-chart__reference" x1={pad.left} x2={pad.left + plotWidth} y1={y(reference)} y2={y(reference)} />}
      {drawn.map((line, index) => <path key={line.key} d={paths[index]} className="mem-chart__line" stroke={line.color} strokeDasharray={line.dash} />)}
      {drawn.map(line => line.points.length === 1
        ? <circle key={`${line.key}-dot`} cx={x(line.points[0][0])} cy={y(line.points[0][1])} r={4} fill={line.color} className="mem-chart__dot" /> : null)}
      {labels.map(({ index, y: labelY }) => {
        const line = drawn[index]
        const last = line.points.at(-1)!
        return <g key={line.key} className="mem-chart__end">
          <line x1={x(last[0]) + 3} x2={pad.left + plotWidth + 6} y1={y(last[1])} y2={labelY} stroke={line.color} />
          <text x={pad.left + plotWidth + 9} y={labelY} dy="0.32em">{line.label}</text>
        </g>
      })}
      {hovered !== undefined && <g className="mem-chart__cursor">
        <line x1={x(hovered)} x2={x(hovered)} y1={pad.top} y2={pad.top + plotHeight} />
        {readings.map(({ line, value }) => <circle key={line.key} cx={x(hovered)} cy={y(value)} r={4} fill={line.color} />)}
      </g>}
    </svg>
    {hovered !== undefined && readings.length > 0 && <div className="mem-chart__tip" role="status"
      style={{ left: flip ? undefined : tipLeft + 12, right: flip ? size.width - tipLeft + 12 : undefined, top: pad.top }}>
      <strong>{formatDate(hovered)}</strong>
      {readings.map(({ line, value }) => <span key={line.key}>
        <i style={{ borderColor: line.color, borderStyle: line.dash ? 'dashed' : 'solid' }} />{line.label}<b className="num">{format(value)}</b>
      </span>)}
    </div>}
  </div>
}
