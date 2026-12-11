import assert from 'node:assert/strict'

import { ALGO_IDS } from '../electron/shared/contract.js'
import type { AlgoBar, AlgosPayload } from '../electron/shared/contract.js'
import {
  ALGO_INITIAL_CAPITAL,
  bollingerStrategy,
  ema,
  emptyAlgosPayload,
  emaStrategy,
  macdStrategy,
  rollingMean,
  rollingSampleStd,
  runAlgos,
  smaStrategy,
  windowAlgos,
} from '../electron/shared/algos.js'

function bars(closes: number[], start = '2020-01-01'): AlgoBar[] {
  const first = Date.parse(`${start}T00:00:00Z`)
  return closes.map((close, index) => ({ time: Math.floor((first + index * 86_400_000) / 1000), close }))
}

function payload(closes: number[], start?: string): AlgosPayload {
  const computed = runAlgos(bars(closes, start))
  return { ...computed, symbol: 'TEST' }
}

const alpha = 2 / 3
const emaSeed = 1
const emaSecond = alpha * 2 + (1 - alpha) * emaSeed
const emaThird = alpha * 3 + (1 - alpha) * emaSecond
assert.deepEqual(ema([1, 2, 3], 2).map((value) => Number(value.toFixed(10))), [
  emaSeed,
  Number(emaSecond.toFixed(10)),
  Number(emaThird.toFixed(10)),
])

assert.deepEqual(rollingMean([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5])
const deviation = rollingSampleStd([1, 2, 3], 3)
assert.ok(deviation[2] != null && Math.abs(deviation[2] - 1) < 1e-12, 'sample standard deviation of 1, 2, 3 is 1')

const sma = smaStrategy([1, 2, 3, 4, 5, 4, 3, 2, 1, 2, 3, 4], 2, 3)
assert.deepEqual(sma.signal.slice(0, 3), [-1, -1, 1])
assert.equal(sma.signal[6], -1)
assert.equal(sma.signal[10], 1)
assert.ok(sma.short[0] == null && sma.long[0] == null && sma.long[1] == null)

const rising = emaStrategy([1, 2, 3, 4, 5, 6, 7, 8], 2, 4)
assert.equal(rising.signal[0], -1)
assert.ok(rising.signal.at(-1) === 1, 'a rising series ends long on the fast EMA')

const macd = macdStrategy([1, 2, 3, 4, 5])
assert.equal(macd.line.length, 5)
assert.ok(macd.line.every((value, index) => value === ema([1, 2, 3, 4, 5], 12)[index] - ema([1, 2, 3, 4, 5], 26)[index]))

const banded = [...Array(19).fill(10), 30, 10]
const bands = bollingerStrategy(banded, 20, 2)
assert.ok(bands.signal.slice(0, 19).every((value) => value === 0), 'Bollinger stays flat until a band is crossed')
assert.equal(bands.signal[19], -1)
assert.equal(bands.signal[20], -1, 'the short is held until the other band prints')
assert.ok((bands.upper[19] ?? Infinity) < 30)

const book = payload([10, 11])
const opened = windowAlgos(book, 'Max')
const shortBook = opened.strategies.find((entry) => entry.id === 'sma')
assert.ok(shortBook)
const pickAlgo = (id: string) => (entry: { id: string }) => entry.id === id
const holdBook = opened.strategies.find(pickAlgo('hold'))
assert.ok(holdBook)
assert.equal(holdBook.equity.at(-1), 11_000, 'buy and hold earns the market return')
assert.equal(holdBook.stance, 'buy')
assert.equal(holdBook.markers.length, 0, 'buy and hold never trades')
assert.ok(Math.abs((shortBook.equity.at(-1) ?? 0) - 9_000) < 1e-8, 'a short earns the inverse of the up day')
assert.equal(shortBook.stance, 'sell')

const flat = windowAlgos(payload([10, 10, 10]), 'Max')
assert.equal(flat.strategies.find(pickAlgo('hold'))?.metrics.sharpe, 0)
assert.equal(flat.strategies.find(pickAlgo('sma'))?.metrics.sharpe, 0)

const held = payload([10, 10, 10, 12])
held.strategies = held.strategies.map((entry) => ({ ...entry, signal: [1, 1, 1, 1] }))
const cut = windowAlgos(held, 'Max')
assert.ok(Math.abs((cut.strategies[0]?.equity.at(-1) ?? 0) - 12_000) < 1e-6, 'a long earns the up day')

const yearBars: AlgoBar[] = [
  { time: Math.floor(Date.parse('2022-06-14T00:00:00Z') / 1000), close: 10 },
  { time: Math.floor(Date.parse('2023-06-14T00:00:00Z') / 1000), close: 11 },
  { time: Math.floor(Date.parse('2023-06-15T00:00:00Z') / 1000), close: 12 },
  { time: Math.floor(Date.parse('2024-06-15T00:00:00Z') / 1000), close: 20 },
]
const year = windowAlgos({ ...runAlgos(yearBars), symbol: 'TEST' }, '1Y')
assert.equal(year.labels[0], '2023-06-15')
assert.equal(year.startIndex, 2)
const priorSignal = runAlgos(yearBars).strategies.find(pickAlgo('sma'))?.signal[1] ?? 0
const expected = ALGO_INITIAL_CAPITAL * (1 + ((12 / 11 - 1) * priorSignal))
assert.ok(Math.abs((year.strategies.find(pickAlgo('sma'))?.equity[0] ?? 0) - expected) < 1e-6, 'the first day of a window uses the prior signal')

const yearHold = year.strategies.find(pickAlgo('hold'))?.equity.at(-1) ?? 0
assert.ok(Math.abs(yearHold - ALGO_INITIAL_CAPITAL * 20 / 11) < 1e-6, 'windowed buy and hold compounds from the close before the cut')

const full = runAlgos(bars([10, 12, 11, 13, 9]))
const stances = { 1: 'buy', [-1]: 'sell', 0: 'flat' } as Record<number, string>
assert.deepEqual(full.strategies.map((entry) => entry.id), [...ALGO_IDS], 'every algo id runs once, in order')
for (const entry of full.strategies) assert.equal(full.latest[entry.id], stances[entry.signal.at(-1) ?? 0])
assert.ok(emptyAlgosPayload('TEST').strategies.every((entry) => entry.signal.length === 0))
assert.ok(full.strategies.every((entry) => entry.signal.length === full.bars.length))

console.log('PASS: buy and hold, SMA, EMA, MACD and Bollinger signals, short equity and windowed prior signal')
