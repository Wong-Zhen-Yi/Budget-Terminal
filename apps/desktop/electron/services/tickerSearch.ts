import type { Envelope, TickerListing, TickerSearchPayload, TickerSearchRequest } from '../shared/contract.js'
import { describeError, failed, ok } from '../shared/envelope.js'
import { cache, TTL } from './cache.js'
import { diversifiedHttp } from './diversifiedHttp.js'

const SOURCE = 'FINRA CAT'
const DIRECTORY = new URL('https://files.catnmsplan.com/symbol-master/FINRACATReportableEquitySecurities_EOD.txt')
const exchanges = new Map([
  ['A', 'NYSE American'], ['F', 'TXSE'], ['M', 'NYSE Texas'], ['N', 'NYSE'], ['P', 'NYSE Arca'],
  ['Q', 'Nasdaq'], ['U', 'OTC'], ['V', 'IEX'], ['Z', 'Cboe BZX'],
])

const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
const symbolKey = (value: string) => value.replace(/[ .-]+/g, '-')

export function parseCatDirectory(text: string) {
  const lines = text.trim().split(/\r?\n/)
  const footer = /^(\d{4})(\d{2})(\d{2})\d{6}\|(\d+)$/.exec(lines.pop() ?? '')
  if (lines.shift() !== 'symbol|issueName|listingExchange|testIssueFlag' || !footer || Number(footer[4]) !== lines.length) {
    throw new Error('Incomplete FINRA CAT directory')
  }
  const listings = []
  for (const line of lines) {
    const [catSymbol, name, code, test, ...extra] = line.split('|')
    if (test === 'Y') continue
    if (test !== 'N' || catSymbol.length > 14 || !/^[A-Z0-9]+(?:[ .-][A-Z0-9]+)*$/.test(catSymbol) || !name.trim() || extra.length) {
      throw new Error('Invalid FINRA CAT listing')
    }
    // Market reads use BRK-B and BAC-PB where CAT publishes BRK B and BAC PRB.
    const symbol = symbolKey(catSymbol).replace(/-PR([A-Z])$/, '-P$1')
    listings.push({ symbol, catSymbol, name, exchange: exchanges.get(code) ?? 'US market', nameKey: fold(name) })
  }
  if (!listings.length) throw new Error('Empty FINRA CAT directory')
  return { date: footer.slice(1, 4).join('-'), listings }
}

export function matchTickers(listings: ReturnType<typeof parseCatDirectory>['listings'], query: string): TickerListing[] {
  const text = fold(query.trim().replace(/^\$/, ''))
  if (!text || text.length > 80) return []
  const key = symbolKey(text)
  // Keep bounded buckets in directory order, even for a one-letter search.
  const buckets: TickerListing[][] = [[], [], [], [], [], [], []]
  for (const row of listings) {
    const { symbol, catSymbol, name, exchange, nameKey } = row
    const catKey = symbol === catSymbol ? symbol : symbolKey(catSymbol)
    const match = symbol === key || catKey === key ? 0
      : symbol.startsWith(key) || catKey.startsWith(key) ? 1
      : nameKey.startsWith(text) ? 2
      : text.length >= 2 && nameKey.includes(text) ? 3 : -1
    if (match < 0) continue
    // Prefer exchange listings to OTC issues within each group, keeping exact matches first.
    const rank = match === 0 ? 0 : match * 2 - (exchange === 'OTC' ? 0 : 1)
    if (buckets[rank].length < 8) buckets[rank].push({ symbol, catSymbol, name, exchange })
  }
  return buckets.flat().slice(0, 8)
}

export async function searchTickers(request: TickerSearchRequest): Promise<Envelope<TickerSearchPayload>> {
  const query = typeof request?.query === 'string' ? request.query.trim() : ''
  const empty = { date: '', results: [] }
  if (!query || query.length > 80) return ok(empty, SOURCE)
  try {
    const directory = await cache.resolveWithStaleFallback('finra-cat:equities:v1', TTL.directory,
      () => diversifiedHttp.get('finra-cat', DIRECTORY, parseCatDirectory, { Accept: 'text/plain' }),
      { force: request.force })
    const { date, listings } = directory.value
    return ok({ date, results: matchTickers(listings, query) }, SOURCE, {
      freshness: directory.stale ? 'stale' : directory.fromCache ? 'cached' : 'fresh',
      cacheAgeSeconds: directory.ageSeconds,
    })
  } catch (error) {
    return failed(empty, describeError(error), SOURCE)
  }
}
