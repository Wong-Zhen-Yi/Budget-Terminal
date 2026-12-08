import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHANNELS, TABS } from '../electron/shared/contract.js'
import { createApi } from '../electron/shared/createApi.js'
import {
  basketPerGb, memoryCapacityGb, memoryHistoryPoint, memoryQuoteId, parseArchiveCaptures, parseBoardTime,
  parseDramExchangeBoards, parseLongRunCsv,
} from '../electron/shared/memory.js'
import { startupPages, workspaceFor } from '../electron/shared/navigation.js'
import { archiveIndexJson, archivedBoardHtml, liveBoardHtml, longRunCsv } from './fixtures/memory.js'

const offline = process.argv.includes('--offline')
const scratch = await mkdtemp(join(tmpdir(), 'budget-memory-'))
const savedAppData = process.env.APPDATA
const savedLocalData = process.env.LOCALAPPDATA
process.env.APPDATA = scratch
process.env.LOCALAPPDATA = scratch
const near = (actual: number | undefined, expected: number, message?: string) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-6 * Math.max(1, Math.abs(expected)), message ?? `${actual} ≠ ${expected}`)

try {
  const { createMemoryService, memoryFetchers } = await import('../electron/services/memory.js')

  // Registration: Focus membership, startup preloading and the shared API surface.
  assert.equal(workspaceFor('memory')?.id, 'focus')
  assert(startupPages('dashboard', [], []).includes('memory'))
  assert(TABS.some(tab => tab.id === 'memory' && tab.label === 'Memory' && tab.implemented))
  let invoked: unknown[] = []
  const api = createApi(async <T>(...args: unknown[]) => { invoked = args; return undefined as T }, () => () => {}, 'win32')
  await api.memoryPrices({ force: true })
  assert.deepEqual(invoked, [CHANNELS.memoryPrices, { force: true }])

  // Units: chip boards quote bits, module/card/storage boards quote bytes.
  assert.equal(memoryCapacityGb('DDR5 16Gb (2Gx8) 4800/5600', 'dram'), 2)
  assert.equal(memoryCapacityGb('DDR4 8G (1G*8) 2400 Mbps', 'dram'), 1)
  assert.equal(memoryCapacityGb('DDR 512Mb 64Mx8 400MHz', 'dram'), 0.0625)
  assert.equal(memoryCapacityGb('LPDDR 4 16G', 'lpddr'), 2)
  assert.equal(memoryCapacityGb('GDDR6 8Gb', 'gddr'), 1)
  assert.equal(memoryCapacityGb('SLC 2Gb 256MBx8', 'flash'), 0.25)
  assert.equal(memoryCapacityGb('64Gb 8Gx8 MLC', 'flash'), 8)
  assert.equal(memoryCapacityGb('3D TLC 256Gb', 'flash'), 32)
  assert.equal(memoryCapacityGb('512Gb TLC', 'wafer'), 64)
  assert.equal(memoryCapacityGb('DDR5 RDIMM 32GB 4800/5600', 'module'), 32)
  assert.equal(memoryCapacityGb('mCOB USB 2.0 32G', 'usb'), 32)
  assert.equal(memoryCapacityGb('MicroSD 16G C4 (Major Brand)', 'card'), 16)
  assert.equal(memoryCapacityGb('eMMC 16GB MLC', 'emmc'), 16)
  assert.equal(memoryCapacityGb('Unknown part', 'dram'), undefined)
  assert.equal(memoryQuoteId('DDR4 8G (1G*8) 2400 Mbps', 'dram'), memoryQuoteId('DDR4 8Gb (1Gx8) 2400', 'dram'))
  assert.notEqual(memoryQuoteId('DDR4 8Gb (1Gx8) 3200', 'dram'), memoryQuoteId('DDR4 8Gb (1Gx8) eTT', 'dram'))
  assert.equal(parseBoardTime('Last Update: Dec.1 2026    18:10 (GMT+8)'), Date.UTC(2026, 11, 1, 10, 10))
  assert.equal(parseBoardTime('Last Update:Nov.23 2026 14:40 (GMT+8)'), Date.UTC(2026, 10, 23, 6, 40))

  // Live layout: every priced board, nothing from name-only member boards or scripts.
  const quotes = parseDramExchangeBoards(liveBoardHtml)
  assert.deepEqual([...new Set(quotes.map(quote => quote.category))], ['dram', 'module', 'flash', 'wafer', 'card'])
  assert.equal(quotes.length, 8)
  const ddr5 = quotes.find(quote => quote.name === 'DDR5 16Gb (2Gx8) 4800/5600')!
  near(ddr5.perGb, 59.433 / 2)
  assert.equal(ddr5.changePct, -0.95)
  assert.equal(ddr5.high, 71)
  assert.equal(ddr5.cadence, 'daily')
  assert.equal(ddr5.updatedAt, Date.UTC(2026, 11, 1, 10, 10))
  assert.equal(quotes.find(quote => quote.category === 'module')?.cadence, 'weekly')
  assert(quotes.find(quote => quote.name.endsWith('eTT'))?.ett)
  near(quotes.find(quote => quote.category === 'wafer')?.perGb, 13.786 / 64)

  // Baskets weight by capacity and leave eTT parts out.
  near(basketPerGb(quotes.filter(quote => quote.category === 'dram')), (59.433 + 42.064) / 3)
  near(basketPerGb(quotes.filter(quote => quote.category === 'flash')), (3.318 + 44.713) / 8.125)
  near(basketPerGb([{ average: 3, capacityGb: 1, ett: true }]), 3, 'An all-eTT board still yields a basket')
  const point = memoryHistoryPoint(quotes, 'live')!
  assert.equal(point.date, '2026-12-01')
  near(point.items[ddr5.id], 59.433 / 2)

  // Archived layout with renamed parts and boards that no longer exist.
  const archived = parseDramExchangeBoards(archivedBoardHtml)
  assert.deepEqual(archived.map(quote => quote.category), ['dram', 'dram', 'usb'])
  assert.equal(memoryHistoryPoint(archived, 'archive')?.date, '2021-06-01')
  assert.equal(archived.find(quote => quote.category === 'usb')?.cadence, 'biweekly')
  assert.deepEqual(parseDramExchangeBoards('<html><body>maintenance</body></html>'), [])

  const captures = parseArchiveCaptures(archiveIndexJson)
  assert.deepEqual(captures.map(capture => capture.timestamp), ['20210601101010', '20250101101202', '20251201000000'])
  assert.throws(() => parseArchiveCaptures('{}'), /not a list/)

  const longRun = parseLongRunCsv(longRunCsv)
  assert.deepEqual(longRun.map(row => row.year), [1957, 2003, 2023])
  near(longRun[2].dram, 1.0884346)
  near(longRun[2].ssd, 0.025906414)
  assert.equal(longRun[0].flash, undefined)
  assert.throws(() => parseLongRunCsv('a,b\n1,2'), /columns/)

  // Service: live board, backfill newest first, persisted history and retry of failed captures.
  const fetched: string[] = []
  let failNewest = true
  const storePath = join(scratch, 'memory-prices', 'history.json')
  const fetchers = {
    spot: async () => liveBoardHtml,
    archiveIndex: async () => archiveIndexJson,
    archiveCapture: async (timestamp: string, original: string) => {
      fetched.push(timestamp)
      if (timestamp === '20210601101010') assert.equal(original, 'http://www.dramexchange.com:80/')
      if (timestamp === '20251201000000' && failNewest) throw new Error('timeout')
      return timestamp === '20210601101010' ? archivedBoardHtml : '<html>No boards</html>'
    },
    longRun: async () => longRunCsv,
    storePath: () => storePath,
    pauseMs: 0,
  }
  const service = createMemoryService(fetchers)
  const first = await service.getMemoryPrices({})
  assert.equal(first.data.quotes.length, 8)
  assert.equal(first.data.longRun.length, 3)
  assert.equal(first.meta.asOf, Date.UTC(2026, 11, 1, 10, 10))
  assert.notEqual(first.meta.freshness, 'failed')
  await service.ensureBackfill()
  assert.deepEqual(fetched, ['20251201000000', '20250101101202', '20210601101010'], 'Archive reads run newest first')
  const second = await service.getMemoryPrices({})
  assert.deepEqual(second.data.history.map(entry => `${entry.date}:${entry.source}`), ['2021-06-01:archive', '2026-12-01:live'])
  near(second.data.history[0].categories.dram, 4.475, 'eTT parts stay out of archived baskets')
  assert.deepEqual(second.data.archive, { captures: 3, examined: 2, running: false })
  assert.deepEqual(second.errors, [])
  const saved = JSON.parse(await readFile(storePath, 'utf8'))
  if (process.platform !== 'win32') {
    assert.equal((await stat(storePath)).mode & 0o777, 0o600, 'memory price history must be owner-only')
    await writeFile(storePath, JSON.stringify(saved), { mode: 0o644 })
  }
  assert.equal(saved.captures['20251201000000'].status, 'failed')
  assert.equal(saved.captures['20250101101202'].status, 'empty')

  // A new session reloads saved history and retries only the failed capture.
  failNewest = false
  fetched.length = 0
  const reopened = createMemoryService({ ...fetchers, spot: async () => { throw new Error('offline') } })
  await reopened.ensureBackfill()
  if (process.platform !== 'win32') {
    assert.equal((await stat(storePath)).mode & 0o777, 0o600, 'an existing memory history is restricted on the next read')
  }
  assert.deepEqual(fetched, ['20251201000000'])
  const offlineResult = await reopened.getMemoryPrices({})
  assert.equal(offlineResult.data.history.length, 2, 'Saved history survives a provider outage')
  assert(offlineResult.data.quotes.length > 0, 'The shared cache keeps the last board')

  // A failed board with no saved history fails the envelope instead of reporting empty success.
  const isolated = createMemoryService({ ...fetchers, spot: async () => { throw new Error('offline') }, archiveIndex: async () => { throw new Error('offline') },
    longRun: async () => { throw new Error('offline') }, storePath: () => join(scratch, 'empty', 'history.json') })
  const { cache } = await import('../electron/services/cache.js')
  await cache.clear()
  const empty = await isolated.getMemoryPrices({ force: true })
  assert.equal(empty.meta.freshness, 'failed')
  assert(empty.errors.some(error => error.operation === 'spot'))

  if (!offline) {
    const live = parseDramExchangeBoards(await memoryFetchers.spot())
    assert(live.some(quote => quote.category === 'dram' && !quote.ett), 'Live DRAM board unavailable')
    assert(live.every(quote => quote.perGb > 0 && Number.isFinite(quote.perGb)))
    const index = parseArchiveCaptures(await memoryFetchers.archiveIndex())
    assert(index.length > 100, 'Archive index looks incomplete')
    const sample = index.find(capture => capture.timestamp.startsWith('2021')) ?? index[0]
    const old = parseDramExchangeBoards(await memoryFetchers.archiveCapture(sample.timestamp, sample.original))
    assert(old.some(quote => quote.category === 'dram'), `Archived board ${sample.timestamp} did not parse`)
    const runs = parseLongRunCsv(await memoryFetchers.longRun())
    assert(runs.some(row => row.year >= 2020 && row.dram), 'Long-run DRAM prices unavailable')
    console.log(`live: ${live.length} board lines, ${index.length} archive months, long run ${runs[0].year}–${runs.at(-1)!.year}`)
  }
  console.log(`probe-memory passed${offline ? ' (offline)' : ''}`)
} finally {
  process.env.APPDATA = savedAppData
  process.env.LOCALAPPDATA = savedLocalData
  await rm(scratch, { recursive: true, force: true })
}
