import type { AlgosPayload, AlgosRequest, Candle } from '../../shared/contract.js'
import { emptyAlgosPayload, runAlgos } from '../../shared/algos.js'
import { getChartsHistory } from './chartsPage.js'

export const ALGOS_SOURCE = 'daily closes'

export async function getAlgos(request: AlgosRequest): Promise<{
  payload: AlgosPayload
  source: string
  stale: boolean
  fromCache: boolean
  cacheAgeSeconds?: number
}> {
  const symbol = request.symbol.trim().toUpperCase()
  if (!symbol) throw new Error('Enter a symbol.')
  const history = await getChartsHistory({
    symbol,
    interval: '1 Day',
    range: 'Max',
    force: request.force,
    background: request.background,
    backgroundOrder: request.backgroundOrder,
  })
  const bars = history.payload.candles
    .filter((candle: Candle) => Number.isFinite(candle.close) && candle.close > 0 && Number.isFinite(candle.time))
    .map((candle) => ({ time: candle.time, close: candle.close }))
  if (bars.length < 2) throw new Error(`Not enough daily closes for ${symbol}.`)
  const computed = runAlgos(bars)
  return {
    payload: { ...computed, symbol },
    source: [history.payload.stats?.source ?? ALGOS_SOURCE, history.payload.stats?.priceSource].filter(Boolean).join(' + '),
    stale: history.stale,
    fromCache: history.fromCache,
    cacheAgeSeconds: history.cacheAgeSeconds,
  }
}

export { emptyAlgosPayload }
