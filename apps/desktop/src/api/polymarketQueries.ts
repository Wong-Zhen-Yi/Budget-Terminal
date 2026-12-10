import type { QueryClient } from '@tanstack/react-query'
import { reads } from './reads'
import { readOptions, useRead } from './useRead'
import { warmRead, type StartupSnapshotObserver } from './warmQueue'
import { POLYMARKET_TTL, type Json, type PolymarketRequest } from '@shared/polymarket'

export const marketRequest: PolymarketRequest = { endpoint: 'gamma:/markets', params: { closed: 'false', limit: '25', offset: '0', order: 'volume24hr', ascending: 'false' } }
export const boardRequest: PolymarketRequest = { endpoint: 'data:/v2/leaderboard', params: { limit: '25', time_period: 'day' } }
export function usePolymarket(request: PolymarketRequest, enabled = true, live = false) {
  const read = reads.polymarket(request)
  return useRead(read, { queryFn: () => read.load({ force: true }), enabled, refetchInterval: live ? POLYMARKET_TTL : false, retry: false })
}
export function object(value: Json | undefined): Record<string, Json> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}
export function rows(value: Json | undefined): Record<string, Json>[] {
  const data = Array.isArray(value) ? value : object(value).data
  return Array.isArray(data) ? data.map(item => object(item)) : []
}
export function list(value: Json | undefined): string[] {
  if (typeof value === 'string') { try { return list(JSON.parse(value)) } catch { return [] } }
  return Array.isArray(value) ? value.map(String) : []
}
/** Restrict provider images to Polymarket's public image CDN. */
export function marketImageUrl(market: Record<string, Json>): string {
  const url = typeof market.image === 'string' ? market.image : typeof market.icon === 'string' ? market.icon : ''
  return /^https:\/\/(polymarket-upload\.s3\.[a-z0-9-]+\.amazonaws\.com|polymarket\.com)\//.test(url) ? url : ''
}

export function marketDetails(market: Record<string, Json>): PolymarketRequest[] {
  const token = list(market.clobTokenIds)[0]
  const condition = String(market.conditionId ?? '')
  return [
    ...(token ? [
      { endpoint: 'clob:/book', params: { token_id: token } },
      { endpoint: 'data:/v2/prices-history', params: { token_id: token, interval: '1w' } },
    ] : []),
    ...(condition ? [
      { endpoint: 'data:/v2/trades', params: { condition, limit: '25' } },
      { endpoint: 'data:/v2/oi', params: { condition } },
      { endpoint: 'data:/v2/holders', params: { condition, limit: '20' } },
    ] : []),
  ]
}

/** Warm the actual opening workspace, including its first market's detail panels. */
export async function warmPolymarket(client: QueryClient, onSnapshot?: StartupSnapshotObserver, backgroundOrder?: number) {
  const load = (request: PolymarketRequest) => warmRead(client, reads.polymarket(request), backgroundOrder, onSnapshot)
  const [markets] = await Promise.all([load(marketRequest), load(boardRequest)])
  const first = rows(markets.data.value)[0]
  const images = [...new Set(rows(markets.data.value).map(marketImageUrl).filter(Boolean))]
  // Optional imagery uses the existing bounded main-process thumbnail proxy and CSP.
  const prepareImages = async () => {
    for (let offset = 0; offset < images.length; offset += 4) await Promise.allSettled(images.slice(offset, offset + 4).map(url =>
      client.prefetchQuery(readOptions(reads.newsThumbnail(url))),
    ))
  }
  await Promise.all([first ? Promise.all(marketDetails(first).map(load)) : Promise.resolve(), prepareImages()])
}
