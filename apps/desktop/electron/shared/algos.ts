import type {
  AlgoBar,
  AlgoId,
  AlgoMarker,
  AlgoOverlay,
  AlgoRange,
  AlgoStance,
  AlgoStrategySeries,
  AlgosPayload,
} from './contract.js'

export const ALGO_INITIAL_CAPITAL = 10_000
const TRADING_DAYS = 252

export const ALGO_LABELS: Record<AlgoId, string> = {
  sma: 'SMA 20/50',
  ema: 'EMA 8/21',
  macd: 'MACD 12/26/9',
  bollinger: 'Bollinger 20/2',
}

/** pandas `ewm(span, adjust=False)`: the first close seeds the average. */
export function ema(values: readonly number[], span: number): number[] {
  const out = new Array<number>(values.length)
  if (!values.length) return out
  const alpha = 2 / (span + 1)
  out[0] = values[0]
  for (let i = 1; i < values.length; i += 1) {
    out[i] = alpha * values[i] + (1 - alpha) * out[i - 1]
  }
  return out
}

/** Null until `window` closes exist, then the simple mean. */
export function rollingMean(values: readonly number[], window: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null)
  if (window <= 0) return out
  let sum = 0
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i]
    if (i >= window) sum -= values[i - window]
    if (i >= window - 1) out[i] = sum / window
  }
  return out
}

/** pandas `rolling.std` default: sample standard deviation, divide by `n - 1`. */
export function rollingSampleStd(values: readonly number[], window: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null)
  if (window < 2) return out
  for (let i = window - 1; i < values.length; i += 1) {
    let sum = 0
    for (let j = i - window + 1; j <= i; j += 1) sum += values[j]
    const mean = sum / window
    let square = 0
    for (let j = i - window + 1; j <= i; j += 1) {
      const delta = values[j] - mean
      square += delta * delta
    }
    out[i] = Math.sqrt(square / (window - 1))
  }
  return out
}

export function stanceOf(signal: number | undefined): AlgoStance {
  if (signal === 1) return 'buy'
  if (signal === -1) return 'sell'
  return 'flat'
}

/** `1` when fast is strictly above slow, otherwise `-1`, including while either average is missing. */
export function crossoverSignal(fast: readonly (number | null)[], slow: readonly (number | null)[]): number[] {
  return fast.map((value, index) => {
    const other = slow[index]
    return value != null && other != null && value > other ? 1 : -1
  })
}

function markersFor(signal: readonly number[], holdFlat: boolean): AlgoMarker[] {
  const markers: AlgoMarker[] = []
  for (let i = 1; i < signal.length; i += 1) {
    const diff = signal[i] - signal[i - 1]
    if (diff === 2 || (holdFlat && diff === 1 && signal[i] === 1)) markers.push({ index: i, side: 'buy' })
    else if (diff === -2 || (holdFlat && diff === -1 && signal[i] === -1)) markers.push({ index: i, side: 'sell' })
  }
  return markers
}

export function smaStrategy(closes: readonly number[], shortWindow = 20, longWindow = 50): {
  short: Array<number | null>
  long: Array<number | null>
  signal: number[]
} {
  const short = rollingMean(closes, shortWindow)
  const long = rollingMean(closes, longWindow)
  return { short, long, signal: crossoverSignal(short, long) }
}

export function emaStrategy(closes: readonly number[], shortSpan = 8, longSpan = 21): {
  short: number[]
  long: number[]
  signal: number[]
} {
  const short = ema(closes, shortSpan)
  const long = ema(closes, longSpan)
  return { short, long, signal: crossoverSignal(short, long) }
}

export function macdStrategy(closes: readonly number[], fast = 12, slow = 26, signalSpan = 9): {
  line: number[]
  signalLine: number[]
  signal: number[]
} {
  const fastAverage = ema(closes, fast)
  const slowAverage = ema(closes, slow)
  const line = fastAverage.map((value, index) => value - slowAverage[index])
  const signalLine = ema(line, signalSpan)
  return { line, signalLine, signal: crossoverSignal(line, signalLine) }
}

export function bollingerStrategy(closes: readonly number[], window = 20, numStd = 2): {
  mid: Array<number | null>
  upper: Array<number | null>
  lower: Array<number | null>
  signal: number[]
} {
  const mid = rollingMean(closes, window)
  const deviation = rollingSampleStd(closes, window)
  const upper = mid.map((value, index) => value == null || deviation[index] == null ? null : value + deviation[index] * numStd)
  const lower = mid.map((value, index) => value == null || deviation[index] == null ? null : value - deviation[index] * numStd)
  const raw: Array<number | null> = closes.map((close, index) => {
    if (upper[index] == null || lower[index] == null) return null
    if (close < (lower[index] as number)) return 1
    if (close > (upper[index] as number)) return -1
    return null
  })
  let held = 0
  const signal = raw.map((value) => {
    if (value === 1 || value === -1) held = value
    return held
  })
  return { mid, upper, lower, signal }
}

function strategy(
  id: AlgoId,
  signal: number[],
  overlays: AlgoOverlay[],
  holdFlat = false,
): AlgoStrategySeries {
  return { id, label: ALGO_LABELS[id], signal, overlays, markers: markersFor(signal, holdFlat) }
}

export function runAlgos(bars: readonly AlgoBar[]): AlgosPayload {
  const closes = bars.map((bar) => bar.close)
  const sma = smaStrategy(closes)
  const emaResult = emaStrategy(closes)
  const macd = macdStrategy(closes)
  const bands = bollingerStrategy(closes)
  const strategies: AlgoStrategySeries[] = [
    strategy('sma', sma.signal, [
      { name: 'SMA 20', values: sma.short },
      { name: 'SMA 50', values: sma.long },
    ]),
    strategy('ema', emaResult.signal, [
      { name: 'EMA 8', values: emaResult.short },
      { name: 'EMA 21', values: emaResult.long },
    ]),
    strategy('macd', macd.signal, [
      { name: 'MACD', values: macd.line },
      { name: 'Signal', values: macd.signalLine },
    ]),
    strategy('bollinger', bands.signal, [
      { name: 'SMA 20', values: bands.mid },
      { name: 'Upper', values: bands.upper },
      { name: 'Lower', values: bands.lower },
    ], true),
  ]
  return {
    symbol: '',
    bars: bars.map((bar) => ({ time: bar.time, close: bar.close })),
    strategies,
    latest: {
      sma: stanceOf(sma.signal.at(-1)),
      ema: stanceOf(emaResult.signal.at(-1)),
      macd: stanceOf(macd.signal.at(-1)),
      bollinger: stanceOf(bands.signal.at(-1)),
    },
  }
}

export function emptyAlgosPayload(symbol = ''): AlgosPayload {
  const strategies = (['sma', 'ema', 'macd', 'bollinger'] as const).map((id) => strategy(id, [], [], id === 'bollinger'))
  return {
    symbol,
    bars: [],
    strategies,
    latest: { sma: 'flat', ema: 'flat', macd: 'flat', bollinger: 'flat' },
  }
}

export interface AlgoMetrics {
  finalValue: number | null
  returnPct: number | null
  sharpe: number | null
  /** Negative when the book fell from a peak. */
  maxDrawdownPct: number | null
  winRatePct: number | null
}

export interface AlgoWindowStrategy {
  id: AlgoId
  label: string
  stance: AlgoStance
  equity: number[]
  metrics: AlgoMetrics
  overlays: AlgoOverlay[]
  markers: AlgoMarker[]
}

export interface AlgoWindow {
  range: AlgoRange
  startIndex: number
  labels: string[]
  closes: number[]
  buyHold: number[]
  buyHoldMetrics: AlgoMetrics
  strategies: AlgoWindowStrategy[]
}

function sharpeRatio(returns: readonly number[]): number {
  if (returns.length < 2) return 0
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length
  let square = 0
  for (const value of returns) {
    const delta = value - mean
    square += delta * delta
  }
  const deviation = Math.sqrt(square / (returns.length - 1))
  if (deviation === 0) return 0
  return (mean / deviation) * Math.sqrt(TRADING_DAYS)
}

function score(equity: readonly number[], returns: readonly number[], active: readonly boolean[]): AlgoMetrics {
  if (!equity.length) {
    return { finalValue: null, returnPct: null, sharpe: null, maxDrawdownPct: null, winRatePct: null }
  }
  const finalValue = equity[equity.length - 1]
  let peak = equity[0]
  let maxDrawdown = 0
  for (const value of equity) {
    peak = Math.max(peak, value)
    maxDrawdown = Math.min(maxDrawdown, peak === 0 ? 0 : (value - peak) / peak)
  }
  const considered = returns.filter((_, index) => active[index])
  const wins = considered.filter((value) => value > 0).length
  return {
    finalValue,
    returnPct: ((finalValue - ALGO_INITIAL_CAPITAL) / ALGO_INITIAL_CAPITAL) * 100,
    sharpe: sharpeRatio(returns),
    maxDrawdownPct: maxDrawdown * 100,
    winRatePct: considered.length ? (wins / considered.length) * 100 : 0,
  }
}

function rangeStartSeconds(end: number, range: AlgoRange): number {
  if (range === 'Max') return Number.NEGATIVE_INFINITY
  const years = range === '1Y' ? 1 : range === '3Y' ? 3 : 5
  const date = new Date(end * 1000)
  return Math.floor(Date.UTC(date.getUTCFullYear() - years, date.getUTCMonth(), date.getUTCDate()) / 1000)
}

/**
 * Indicators stay on the full history. The window only cuts the equity curve.
 * The first session still uses the signal from the bar before the cut.
 */
export function windowAlgos(payload: AlgosPayload, range: AlgoRange): AlgoWindow {
  const startSeconds = payload.bars.length ? rangeStartSeconds(payload.bars[payload.bars.length - 1].time, range) : 0
  const startIndex = Math.max(0, payload.bars.findIndex((bar) => bar.time >= startSeconds))
  const slice = payload.bars.slice(startIndex)
  const labels = slice.map((bar) => new Date(bar.time * 1000).toISOString().slice(0, 10))
  const closes = slice.map((bar) => bar.close)
  const marketReturns: number[] = []
  const buyHold: number[] = []
  let marketEquity = ALGO_INITIAL_CAPITAL
  for (let offset = 0; offset < slice.length; offset += 1) {
    const index = startIndex + offset
    const previousClose = index === 0 ? 0 : payload.bars[index - 1].close
    const marketReturn = index === 0 || previousClose === 0 ? 0 : payload.bars[index].close / previousClose - 1
    marketReturns.push(marketReturn)
    marketEquity *= 1 + marketReturn
    buyHold.push(marketEquity)
  }
  const strategies = payload.strategies.map((entry) => {
    const strategyReturns: number[] = []
    const equity: number[] = []
    let value = ALGO_INITIAL_CAPITAL
    for (let offset = 0; offset < slice.length; offset += 1) {
      const index = startIndex + offset
      const previousSignal = index === 0 ? 0 : entry.signal[index - 1] ?? 0
      const strategyReturn = marketReturns[offset] * previousSignal
      strategyReturns.push(strategyReturn)
      value *= 1 + strategyReturn
      equity.push(value)
    }
    const active = strategyReturns.map((_, offset) => {
      const index = startIndex + offset
      return index > 0 && (entry.signal[index - 1] ?? 0) !== 0
    })
    return {
      id: entry.id,
      label: entry.label,
      stance: payload.latest[entry.id],
      equity,
      metrics: score(equity, strategyReturns, active),
      overlays: entry.overlays.map((overlay) => ({ name: overlay.name, values: overlay.values.slice(startIndex) })),
      markers: entry.markers
        .filter((marker) => marker.index >= startIndex)
        .map((marker) => ({ ...marker, index: marker.index - startIndex })),
    }
  })
  return {
    range,
    startIndex,
    labels,
    closes,
    buyHold,
    buyHoldMetrics: score(buyHold, marketReturns, marketReturns.map(() => true)),
    strategies,
  }
}
