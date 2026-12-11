import { useEffect, useMemo, useRef, useState } from 'react'
import { PrivateNumber, useNumberPrivacy } from '@/components/ui/NumberPrivacy'
import type { PortfolioCandle } from '@shared/analytics'

export interface LineSeries {
  /** `null` breaks the line rather than plotting a point, keeping the x alignment. */
  values: Array<number | null>
  color: string
  dashed?: boolean
  /** Draw thin and dim, so another series stands out. */
  faded?: boolean
  label: string
}

interface LineChartProps {
  /** Optional OHLC bars aligned with the line observations. */
  candles?: PortfolioCandle[]
  /** X labels, one per point; only a handful are drawn. */
  labels: string[]
  series: LineSeries[]
  format: (value: number) => string
  empty?: string
  /**
   * `zero` pins the baseline at zero and draws it, which is what a returns chart wants.
   * `auto` fits the data — a $550-$770 price series against a forced zero is a flat line
   * at the top of the frame.
   */
  baseline?: 'zero' | 'auto'
  /**
   * Fallback drawing size for the first paint, before the container has been measured.
   * The chart draws at true pixel size after that, so this no longer sets the look.
   */
  viewBox?: { width: number; height: number }
  /** Drop the value labels and x ticks for a chart too small to carry them. */
  axisLabels?: boolean
  /** Maximum number of x labels; fewer are drawn when space is limited. */
  ticks?: number
  /** Buy and sell marks, in the same index space as `series`. */
  markers?: Array<{ index: number; value: number; side: 'buy' | 'sell' }>
}

const WIDTH = 1000
const HEIGHT = 380
const PAD = { top: 16, right: 56, bottom: 26, left: 8 }
const BARE_PAD = { top: 8, right: 8, bottom: 8, left: 8 }

/**
 * An SVG line chart, for the Momentum Tracker and the Pre-Market page's macro panels.
 *
 * It measures its box and draws at real pixel size, the way `DotPlot` does. The fixed
 * viewBox it used before was stretched with `preserveAspectRatio="none"`, which is fine
 * for a path but scaled the axis text by the container's aspect ratio — squashed or
 * smeared differently in every panel.
 */
export function LineChart({
  candles = [],
  labels,
  series,
  format,
  empty = 'No data',
  baseline = 'zero',
  viewBox,
  axisLabels = true,
  ticks = 8,
  markers = [],
}: LineChartProps) {
  const maskNumbers = useNumberPrivacy()
  const containerRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  // Drawing at true pixel size means knowing what that size is.
  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      const box = entry.contentRect
      setSize({ width: box.width, height: box.height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const width = size.width || viewBox?.width || WIDTH
  const height = size.height || viewBox?.height || HEIGHT
  const pad = axisLabels ? { ...PAD, right: candles.length ? 104 : PAD.right } : BARE_PAD

  const plot = useMemo(() => {
    const all = [...candles.flatMap((candle) => [candle.low, candle.high]), ...series
      .flatMap((entry) => entry.values)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))]
    if (!all.length) return null

    // A returns chart is meaningless without its zero line; a price chart is unreadable
    // with one.
    const margin = candles.length ? (Math.max(...all) - Math.min(...all) || Math.abs(all[0]) * 0.02 || 1) * 0.08 : 0
    const minimum = baseline === 'zero' ? Math.min(...all, 0) : Math.min(...all) - margin
    const maximum = baseline === 'zero' ? Math.max(...all, 0) : Math.max(...all) + margin
    const span = maximum - minimum || 1
    const innerWidth = width - pad.left - pad.right
    const innerHeight = height - pad.top - pad.bottom
    const count = Math.max(candles.length, ...series.map((entry) => entry.values.length))

    const x = (index: number) =>
      pad.left + (candles.length ? ((index + 0.5) / count) * innerWidth : count > 1 ? (index / (count - 1)) * innerWidth : innerWidth / 2)
    const y = (value: number) => pad.top + ((maximum - value) / span) * innerHeight

    const gridValues = [
      maximum,
      maximum - span / 4,
      maximum - span / 2,
      maximum - (span * 3) / 4,
      minimum,
    ]

    return {
      minimum,
      maximum,
      x,
      y,
      gridValues,
      zeroY: y(0),
      paths: series.map((entry) => ({
        ...entry,
        // A gap restarts the path with `M`, so the 125-day mean can begin 124 bars in
        // without dragging a line back to the origin.
        d: entry.values
          .map((value, index) =>
            typeof value === 'number' && Number.isFinite(value)
              ? `${index && typeof entry.values[index - 1] === 'number' ? 'L' : 'M'} ${x(index)} ${y(value)}`
              : '',
          )
          .filter(Boolean)
          .join(' '),
      })),
    }
  }, [series, candles, baseline, width, height, pad.left, pad.right, pad.top, pad.bottom])

  if (!plot) {
    return (
      <div
        ref={containerRef}
        className="flex min-h-0 flex-1 items-center justify-center text-2xs text-text-dim"
      >
        {empty}
      </div>
    )
  }

  // Budget for full labels, including the inward-facing endpoint labels. Using
  // evenly spaced indices keeps every tick on its observation and includes the
  // actual final date, rather than shifting an intermediate label to the left.
  const labelWidth = Math.max(0, ...labels.map((label) => label.length * 7))
  const availableWidth = Math.max(0, width - pad.left - pad.right)
  const tickCount = Math.min(labels.length, Math.max(1, Math.floor(ticks)),
    Math.max(1, Math.floor(availableWidth / (labelWidth * 1.5 + 12)) + 1))
  const tickIndices = Array.from({ length: tickCount }, (_, index) =>
    tickCount === 1 ? Math.floor((labels.length - 1) / 2) : Math.round(index * (labels.length - 1) / (tickCount - 1)))

  return (
    <div ref={containerRef} className="min-h-0 w-full flex-1 overflow-hidden">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
        {plot.gridValues.map((value) => (
          <g key={value}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={plot.y(value)}
              y2={plot.y(value)}
              stroke="var(--color-border)"
              strokeWidth={1}
            />
            {axisLabels ? (
              <text
                x={width - pad.right + 6}
                y={plot.y(value) + 4}
                fill="var(--color-text-muted)"
                fontSize={11}
              >
                <PrivateNumber>{format(value)}</PrivateNumber>
              </text>
            ) : null}
          </g>
        ))}

        {baseline === 'zero' ? (
          <line
            x1={pad.left}
            x2={width - pad.right}
            y1={plot.zeroY}
            y2={plot.zeroY}
            stroke="var(--color-border-strong)"
            strokeDasharray="4 4"
          />
        ) : null}

        {candles.map((candle, index) => {
          const color = candle.close >= candle.open ? '#25b991' : '#ed6572'
          const candleWidth = Math.max(1, Math.min(18, (width - pad.left - pad.right) / candles.length * 0.65))
          return (
            <g key={candle.startDate} data-candle="portfolio">
              <title>{maskNumbers ? `${candle.startDate} – ${candle.endDate}: ****` : `${candle.startDate} – ${candle.endDate}: Open ${format(candle.open)}, High ${format(candle.high)}, Low ${format(candle.low)}, Close ${format(candle.close)}`}</title>
              <line x1={plot.x(index)} x2={plot.x(index)} y1={plot.y(candle.high)} y2={plot.y(candle.low)} stroke={color} />
              <rect x={plot.x(index) - candleWidth / 2} y={Math.min(plot.y(candle.open), plot.y(candle.close))}
                width={candleWidth} height={Math.max(1, Math.abs(plot.y(candle.open) - plot.y(candle.close)))} fill={color} />
            </g>
          )
        })}

        {plot.paths.map((entry) => (
          <path
            key={entry.label}
            d={entry.d}
            fill="none"
            stroke={entry.color}
            strokeWidth={entry.faded ? 1.25 : 2}
            strokeOpacity={entry.faded ? 0.55 : undefined}
            strokeDasharray={entry.dashed ? '6 4' : undefined}
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {markers.map((marker) => {
          if (!Number.isFinite(marker.value) || marker.index < 0) return null
          const x = plot.x(marker.index)
          const y = plot.y(marker.value)
          const buy = marker.side === 'buy'
          const color = buy ? 'var(--color-up)' : 'var(--color-down)'
          const tip = buy ? y + 3 : y - 3
          const base = buy ? tip + 7 : tip - 7
          return (
            <polygon
              key={`${marker.side}-${marker.index}`}
              points={`${x},${tip} ${x - 4},${base} ${x + 4},${base}`}
              fill={color}
            >
              <title>{buy ? 'Buy' : 'Sell'}</title>
            </polygon>
          )
        })}

        {/* The first and last labels anchor inwards; centred, they hang off the frame. */}
        {axisLabels
          ? tickIndices.map((index) => (
              <text
                key={`${labels[index]}-${index}`}
                data-axis="x"
                x={plot.x(index)}
                y={height - 8}
                fill="var(--color-text-muted)"
                fontSize={11}
                textAnchor={
                  tickCount === 1 ? 'middle' : index === 0 ? 'start' : index === labels.length - 1 ? 'end' : 'middle'
                }
              >
                {labels[index]}
              </text>
            ))
          : null}
      </svg>
    </div>
  )
}
