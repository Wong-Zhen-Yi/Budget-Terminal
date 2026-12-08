import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Envelope, EnvelopeError } from '../shared/contract.js'
import { describeError, err } from '../shared/envelope.js'
import {
  MEMORY_ARCHIVE_FROM, MEMORY_LONG_RUN_CSV, MEMORY_SOURCE, MEMORY_SPOT_URL,
  basketPerGb, boardDate, MEMORY_CATEGORIES, parseArchiveCaptures, parseDramExchangeBoards, parseLongRunCsv,
  type MemoryHistoryPoint, type MemoryLongRunPoint, type MemoryPricesPayload, type MemoryPricesRequest, type MemoryQuote,
} from '../shared/memory.js'
import { cache, TTL } from './cache.js'
import { keepOwnerOnly, writeOwnerOnly } from './ownerOnlyFile.js'
import { diversifiedHttp } from './diversifiedHttp.js'

/** The fields a dated observation needs to rebuild per-GB lines and category baskets. */
type StoredQuote = Pick<MemoryQuote, 'id' | 'name' | 'category' | 'capacityGb' | 'average' | 'ett'>

interface StoredPoint {
  date: string
  source: MemoryHistoryPoint['source']
  quotes: StoredQuote[]
}

interface CaptureState {
  status: 'ok' | 'empty' | 'failed'
  attempts: number
  checkedAt: number
}

interface HistoryStore {
  version: 1
  indexCheckedAt?: number
  /** Archive capture timestamp → archived URL. */
  archive: Record<string, string>
  captures: Record<string, CaptureState>
  points: Record<string, StoredPoint>
}

export interface MemoryFetchers {
  spot: () => Promise<string>
  archiveIndex: () => Promise<string>
  archiveCapture: (timestamp: string, original: string) => Promise<string>
  longRun: () => Promise<string>
  storePath: () => string
  /** Pause between archive captures so a first backfill stays polite to the Internet Archive. */
  pauseMs: number
}

const ARCHIVE_INDEX_TTL_MS = 7 * 24 * 60 * 60_000
const ARCHIVE_RETRY_MS = 60 * 60_000
const ARCHIVE_ATTEMPTS = 3
const html = { Accept: 'text/html' }

export const memoryFetchers: MemoryFetchers = {
  spot: () => diversifiedHttp.get('dramexchange', new URL(MEMORY_SPOT_URL), body => body, html),
  archiveIndex: () => {
    const url = new URL('https://web.archive.org/cdx/search/cdx')
    url.search = new URLSearchParams({
      url: 'dramexchange.com/', from: MEMORY_ARCHIVE_FROM, filter: 'statuscode:200',
      collapse: 'timestamp:6', fl: 'timestamp,original', output: 'json',
    }).toString()
    return diversifiedHttp.get('internet-archive', url, body => body)
  },
  // The `id_` form returns the page exactly as captured, without the archive toolbar.
  archiveCapture: (timestamp, original) => diversifiedHttp.get('internet-archive',
    new URL(`https://web.archive.org/web/${timestamp}id_/${original}`), body => body, html),
  longRun: () => diversifiedHttp.get('owid', new URL(MEMORY_LONG_RUN_CSV), body => body, { Accept: 'text/csv' }),
  storePath: () => {
    const appData = process.env.APPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Roaming')
    return join(appData, 'BudgetTerminalElectron', 'memory-prices', 'history.json')
  },
  pauseMs: 3_000,
}

function stored(quotes: readonly MemoryQuote[]): StoredQuote[] {
  return quotes.map(({ id, name, category, capacityGb, average, ett }) => ({ id, name, category, capacityGb, average, ett }))
}

function emptyStore(): HistoryStore {
  return { version: 1, archive: {}, captures: {}, points: {} }
}

function finished(state: CaptureState | undefined): boolean {
  return state?.status === 'ok' || state?.status === 'empty' || (state?.status === 'failed' && state.attempts >= ARCHIVE_ATTEMPTS)
}

export function historyFromStore(points: Iterable<StoredPoint>): MemoryHistoryPoint[] {
  return [...points].sort((a, b) => a.date.localeCompare(b.date)).map(point => {
    const categories: MemoryHistoryPoint['categories'] = {}
    for (const { id } of MEMORY_CATEGORIES) {
      const value = basketPerGb(point.quotes.filter(quote => quote.category === id))
      if (value !== undefined) categories[id] = value
    }
    return {
      date: point.date, source: point.source, categories,
      items: Object.fromEntries(point.quotes.map(quote => [quote.id, quote.average / quote.capacityGb])),
    }
  })
}

/** `backfill: false` reads the live board and saved history without walking the archive (one-shot checks). */
export function createMemoryService(fetchers: MemoryFetchers = memoryFetchers, { backfill: archiveBackfill = true } = {}) {
  let store: Promise<HistoryStore> | undefined
  let saving: Promise<void> = Promise.resolve()
  let backfill: Promise<void> | undefined
  let lastBackfillAt = 0
  const progress = { captures: 0, examined: 0 }

  function load(): Promise<HistoryStore> {
    store ??= readFile(fetchers.storePath(), 'utf8').then(async text => {
      const parsed = JSON.parse(text) as HistoryStore
      const value = parsed?.version === 1 && parsed.points && parsed.captures && parsed.archive ? parsed : emptyStore()
      await keepOwnerOnly(fetchers.storePath())
      return value
    }).catch(() => emptyStore())
    return store
  }

  function save(): Promise<void> {
    saving = saving.then(async () => {
      const path = fetchers.storePath()
      const value = await load()
      await mkdir(dirname(path), { recursive: true })
      const temporary = `${path}.${process.pid}.tmp`
      await writeOwnerOnly(temporary, JSON.stringify(value))
      await rename(temporary, path)
    }).catch(error => console.warn('[memory] Could not save price history.', describeError(error)))
    return saving
  }

  function record(target: HistoryStore, quotes: readonly MemoryQuote[], source: StoredPoint['source']) {
    if (!quotes.length) return
    const date = boardDate(Math.max(...quotes.map(quote => quote.updatedAt)))
    // A live reading of the board outranks an archived capture of the same day.
    if (source === 'archive' && target.points[date]?.source === 'live') return
    target.points[date] = { date, source, quotes: stored(quotes) }
  }

  function countProgress(target: HistoryStore) {
    const known = Object.keys(target.archive)
    progress.captures = known.length
    progress.examined = known.filter(timestamp => finished(target.captures[timestamp])).length
  }

  async function runBackfill() {
    const target = await load()
    if (!target.indexCheckedAt || Date.now() - target.indexCheckedAt > ARCHIVE_INDEX_TTL_MS) {
      try {
        for (const { timestamp, original } of parseArchiveCaptures(await fetchers.archiveIndex())) target.archive[timestamp] ??= original
        target.indexCheckedAt = Date.now()
        await save()
      } catch (error) {
        console.warn('[memory] Archive index unavailable.', describeError(error))
      }
    }
    countProgress(target)
    // Newest first, so recent years fill in before the long tail.
    const pending = Object.keys(target.archive).filter(timestamp => !finished(target.captures[timestamp])).sort().reverse()
    let unsaved = 0
    for (const timestamp of pending) {
      const previous = target.captures[timestamp]
      try {
        const quotes = parseDramExchangeBoards(await fetchers.archiveCapture(timestamp, target.archive[timestamp]))
        record(target, quotes, 'archive')
        target.captures[timestamp] = { status: quotes.length ? 'ok' : 'empty', attempts: (previous?.attempts ?? 0) + 1, checkedAt: Date.now() }
      } catch {
        target.captures[timestamp] = { status: 'failed', attempts: (previous?.attempts ?? 0) + 1, checkedAt: Date.now() }
      }
      countProgress(target)
      if (++unsaved >= 6) { unsaved = 0; await save() }
      if (fetchers.pauseMs) await new Promise(resolve => setTimeout(resolve, fetchers.pauseMs))
    }
    await save()
  }

  /** Start (at most hourly) a background pass over archive captures not yet read. */
  function ensureBackfill(): Promise<void> {
    if (backfill) return backfill
    if (Date.now() - lastBackfillAt < ARCHIVE_RETRY_MS) return Promise.resolve()
    backfill = runBackfill().finally(() => {
      lastBackfillAt = Date.now()
      backfill = undefined
    })
    return backfill
  }

  async function getMemoryPrices({ force = false }: MemoryPricesRequest = {}): Promise<Envelope<MemoryPricesPayload>> {
    const errors: EnvelopeError[] = []
    const target = await load()
    if (archiveBackfill) void ensureBackfill()

    let quotes: MemoryQuote[] = []
    let spotCached = false
    let spotStale = false
    let fetchedAt: number | undefined
    try {
      const result = await cache.resolveWithStaleFallback('memory:spot:v1', TTL.memorySpot, async () => {
        const parsed = parseDramExchangeBoards(await fetchers.spot())
        if (!parsed.length) throw new Error('No public price boards were found')
        return parsed
      }, { force })
      quotes = result.value
      spotCached = result.fromCache
      spotStale = result.stale
      fetchedAt = result.snapshot?.fetchedAt
      if (result.stale) errors.push(err(MEMORY_SPOT_URL, result.snapshot?.failures.join(' · ') || 'Showing the last saved price board', 'spot'))
      const before = target.points[boardDate(Math.max(...quotes.map(quote => quote.updatedAt)))]
      record(target, quotes, 'live')
      if (!before || before.source !== 'live' || JSON.stringify(before.quotes) !== JSON.stringify(stored(quotes))) void save()
    } catch (error) {
      errors.push(err(MEMORY_SPOT_URL, describeError(error), 'spot'))
    }

    let longRun: MemoryLongRunPoint[] = []
    let longRunCached = true
    try {
      const result = await cache.resolveWithStaleFallback('memory:long-run:v1', TTL.memoryLongRun,
        async () => parseLongRunCsv(await fetchers.longRun()), { force })
      longRun = result.value
      longRunCached = result.fromCache
      if (result.stale) errors.push(err(MEMORY_LONG_RUN_CSV, 'Showing saved long-run prices', 'longRun'))
    } catch (error) {
      errors.push(err(MEMORY_LONG_RUN_CSV, describeError(error), 'longRun'))
    }

    countProgress(target)
    const history = historyFromStore(Object.values(target.points))
    const data: MemoryPricesPayload = {
      quotes, history, longRun,
      archive: { ...progress, running: Boolean(backfill) },
    }
    const usable = quotes.length > 0 || history.length > 0
    const asOf = quotes.length ? Math.max(...quotes.map(quote => quote.updatedAt)) : undefined
    return {
      data,
      meta: {
        source: MEMORY_SOURCE,
        fetchedAt: fetchedAt ?? Date.now(),
        ...(asOf ? { asOf } : {}),
        expiresAt: (fetchedAt ?? Date.now()) + TTL.memorySpot,
        freshness: !usable ? 'failed' : errors.length ? (quotes.length && spotStale && errors.length === 1 ? 'stale' : 'partial')
          : spotCached && longRunCached ? 'cached' : 'fresh',
        ...(errors.length ? { failureReason: errors.map(error => `${error.operation}: ${error.reason}`).join(' · ') } : {}),
      },
      errors,
    }
  }

  return { getMemoryPrices, ensureBackfill, load }
}

const service = createMemoryService()
export const getMemoryPrices = service.getMemoryPrices
