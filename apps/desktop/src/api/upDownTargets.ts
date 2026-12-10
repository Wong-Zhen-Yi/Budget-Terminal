import type { UpDownRow, UpDownTargetsRequest } from '@shared/contract'
import { api } from './client'

const BATCH_SIZE = 12
const MAX_ACTIVE = 8
let active = 0
const waiting: Array<() => void> = []

export function upDownTargetBatches(rows: readonly Pick<UpDownRow, 'ticker'>[]): string[][] {
  const tickers = [...new Set(rows.map(row => row.ticker))].sort()
  return Array.from({ length: Math.ceil(tickers.length / BATCH_SIZE) },
    (_, index) => tickers.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE))
}

export const upDownTargetsKey = (tickers: string[], revision = 0) =>
  ['upDownTargets', [...tickers].sort().join(','), revision] as const

/** Share bounded target work between startup preparation and interactive views. */
export async function loadUpDownTargets(request: UpDownTargetsRequest) {
  if (active >= MAX_ACTIVE) await new Promise<void>(resolve => waiting.push(resolve))
  else active += 1
  try { return await api.upDownTargets(request) }
  finally {
    const next = waiting.shift()
    if (next) next()
    else active -= 1
  }
}
