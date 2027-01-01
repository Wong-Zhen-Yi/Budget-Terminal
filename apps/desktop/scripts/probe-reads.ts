/**
 * Every page read is defined once, in src/api/reads.ts. A page observes it and startup warms
 * it from that one definition, so a first visit finds exactly the data startup prepared.
 * This checks the three things a definition cannot guarantee by itself: that a read passes
 * on how it was asked for, that nothing loads page data around the catalogue, and that a
 * startup task is replaced when, and only when, what it asks for changes.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { hashKey, QueryClient } from '@tanstack/react-query'
import { defaultCardsPayload } from '../electron/shared/cards'

const calls: Array<[method: string, request: unknown]> = []
const envelope = { data: { rows: [], symbols: [] }, errors: [], meta: { source: 'fixture', freshness: 'fresh', fetchedAt: Date.now() } }
const cards = defaultCardsPayload()
const storage = new Map<string, string>()
const localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
}
Object.assign(globalThis, { localStorage, window: {
  localStorage, location: { hash: '' }, addEventListener() {}, removeEventListener() {},
  api: new Proxy({}, { get: (_target, method: string) => async (request: unknown) => {
    calls.push([method, request])
    return method === 'cards' ? { ...envelope, data: cards } : envelope
  } }),
} })

const { reads } = await import('../src/api/reads')
type ReadName = keyof typeof reads

// Arguments for the reads that take some. A new read with arguments fails to compile until it is listed.
const position = { ticker: 'AAPL', shares: 1 }
const samples: { [Name in ReadName as Parameters<(typeof reads)[Name]> extends [] ? never : Name]: Parameters<(typeof reads)[Name]> } = {
  quotes: [['AAPL']], backtestQuotes: [['AAPL']], chart: ['AAPL', '1 Day'],
  chartsHistory: [{ symbol: 'AAPL', interval: '1 Day', range: '1Y' }],
  chartsCompare: [{ symbols: ['AAPL'], interval: '1 Day', range: '1Y' }],
  chartsRelationship: [{ symbols: ['AAPL', 'MSFT'], range: '1Y', rollingWindow: 30 }],
  options: ['AAPL'], optionsChain: ['AAPL', '2027-01-15'], optionsExpirations: ['AAPL'], projections: ['AAPL', '1 Day'],
  returns: [['AAPL'], '1mo'], momentum: [[position], 0, '1mo'], analytics: [[position], 0, {}, 'SPY', '1y'],
  optionQuotes: [[]], cardsPerformance: [{ interval: '1d', cards: [] }],
  algos: ['AAPL'], backtest: [{ rows: [], compareSymbol: 'SPY', interval: '1D', range: '1Y' }],
  tickerSearch: ['Apple'],
  stocks: ['AAPL'], targets: [['AAPL']], fundamentals: [['AAPL']], fundamentalsPage: ['AAPL'], scorecardCompany: ['AAPL'],
  valuation: ['AAPL', []], defeatbetaTerminal: ['AAPL', 'profile'], etfHoldings: ['SPY'], etfArbitrage: ['SPY'],
  institutionActivity: [''], institutionTickerActivity: ['AAPL'], discoveryStartup: ['AAPL'],
  news: [['AAPL']], newsPage: [['AAPL']], newsTickerSearch: [['AAPL']],
  newsPreview: [{ url: 'https://example.com', title: '', summary: '' }], newsThumbnail: ['https://example.com/a.png'],
  youtube: [['AAPL']], youtubeThumbnail: [{ videoId: 'v', thumbnailUrl: 'https://example.com/v.png' }],
  heatmap: ['SPY'], marketCap: ['all'], marketCapSales: [['AAPL']], priceScreen: [{ minimumPrice: 1, maximumPrice: 2 }],
  upDown: [{ source: 'portfolio', interval: '1d', symbols: [] }], upDownTargets: [['AAPL']], sp500: ['market'],
  calendarMonth: [{ tickers: [], year: 2026, month: 12 }], earningsCalendar: [{ startDate: '', endDate: '', rangeKey: 'k' }],
  ipoCompleted: [2026], politicsPage: [1], polymarket: [{ endpoint: 'gamma:/markets' }],
  forexHistory: ['EUR/USD', '1M'], forexNews: ['EUR/USD'],
}

/** Reads with nothing to force or defer: saved records, app state, one-off lookups and images. */
const IGNORES_MODE = new Set<ReadName>(['cloudSyncStatus', 'marketApiKeys', 'cacheStatus', 'appMetrics', 'apiUsage', 'mcpStatus', 'launchOnStartup',
  'localAgent', 'idleMode', 'settings', 'articles', 'cards', 'personalFinance', 'discoveryUniverse', 'newsTickerSearch', 'newsPreview',
  'newsThumbnail', 'youtubeThumbnail', 'sp500Breadth'])
/** Expensive scans a reload must not start by accident, and Signals, which maps force onto its own flags. */
const NEVER_FORCED = new Set<ReadName>(['quantLatest', 'technicalScan', 'signalsLatest'])

for (const name of Object.keys(reads) as ReadName[]) {
  const args = (samples as Record<string, unknown[]>)[name] ?? []
  const read = (reads[name] as (...values: unknown[]) => { queryKey: readonly unknown[]; staleTime: number; load: (mode?: object) => Promise<unknown> })(...args)
  const again = (reads[name] as (...values: unknown[]) => typeof read)(...args)
  assert.equal(hashKey(read.queryKey), hashKey(again.queryKey), `${name}: the same request must share one cache key`)
  assert(read.staleTime > 0, `${name}: needs a freshness window, or every visit would load it again`)

  calls.length = 0
  await read.load({ background: true, backgroundOrder: 7 })
  await read.load({ force: true })
  assert.equal(calls.length, 2, `${name}: one load must make one request`)
  const [[method, warmed], [forcedMethod, forced]] = calls as Array<[string, Record<string, unknown> | undefined]>
  assert.equal(method, forcedMethod)
  if (IGNORES_MODE.has(name)) continue
  if (name !== 'signalsLatest') {
    assert.equal(warmed?.background, true, `${name}: must pass background on to api.${method}, or startup would compete with the open page`)
    assert.equal(warmed?.backgroundOrder, 7, `${name}: must pass backgroundOrder on to api.${method}`)
  }
  assert.equal(forced?.force, NEVER_FORCED.has(name) ? undefined : true, `${name}: must pass force on to api.${method}, or F5 would show cached data`)
}
console.log(`PASS: ${Object.keys(reads).length} page reads have a stable key, a freshness window and pass on force and background priority`)

// A page's data loads through its read. Anything else reintroduces a second copy of the key or request.
const api = new URL('../src/api/', import.meta.url)
const problems: string[] = []
for (const file of readdirSync(api).filter(file => /^(prefetch|queries|.+Queries)\.ts$/.test(file))) {
  const source = readFileSync(new URL(file, api), 'utf8')
  for (const [index, line] of source.split('\n').entries()) {
    // Local sessions (Agents, Browser, Notifications, updates) share a named loader and key instead. Cloud
    // sync status is app state its probe reads without a bridge, so it may not import the catalogue.
    if (file !== 'cloudSyncQueries.ts' && /queryFn:.*\bapi\.\w+\(/.test(line)) problems.push(`src/api/${file}:${index + 1} calls the service directly: ${line.trim()}`)
    if (/staleTime: queryFreshness\(/.test(line) && file !== 'prefetch.ts') problems.push(`src/api/${file}:${index + 1} restates a read's freshness: ${line.trim()}`)
  }
}
assert.deepEqual(problems, [], `Page data must load through src/api/reads.ts:\n- ${problems.join('\n- ')}`)
console.log('PASS: page hooks and startup tasks load through the shared reads')

// Two plans that keep a task's identity must be asking for the same thing.
const { buildTasks } = await import('../src/api/prefetch')
const { readStartupInputs, subscribeStartupInputs } = await import('../src/api/startupInputs')
const { useChartsStore } = await import('../src/stores/charts')
const { useStocksPage } = await import('../src/stores/stocks')
const { useUpDownPage } = await import('../src/stores/upDown')
for (const store of [useChartsStore, useStocksPage, useUpDownPage]) store.persist.setOptions({ storage: { getItem: () => null, setItem() {}, removeItem() {} } as never })
const book = (id: string, tickers: string[]) => ({ id, name: id, readOnly: false, tickers, options: [],
  holdings: Object.fromEntries(tickers.map(ticker => [ticker, { shares: 1, includeInWeight: true }])) })
const payload = (...books: ReturnType<typeof book>[]) =>
  ({ activeId: books[0].id, mainId: books[0].id, portfolios: books }) as unknown as import('../electron/shared/contract').PortfolioPayload
const calendar = { year: 2026, month: 12, earningsYear: 2026, ipoYear: 2026 }
const plan = (portfolio = payload(book('a', ['AAPL', 'MSFT']), book('b', ['NVDA'])), month = 12) =>
  buildTasks(portfolio, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' }, { ...calendar, month })
async function requests(tasks: ReturnType<typeof plan>) {
  const result = new Map<string, string>()
  for (const task of tasks) {
    calls.length = 0
    await task.run(new QueryClient({ defaultOptions: { queries: { retry: false } } }), 7).catch(() => undefined)
    // Cache keys ignore the order of a ticker list, so identities do too.
    result.set(task.id, JSON.stringify(calls, (_key, value) => Array.isArray(value) && value.every(entry => typeof entry === 'string') ? [...value].sort() : value))
  }
  return result
}
const base = plan()
const baseRequests = await requests(base)
assert.equal(baseRequests.size, base.length, 'Every startup task needs its own identity')
const restore = { charts: useChartsStore.getState().symbol, upDown: useUpDownPage.getState().activeSource }
for (const [change, changed] of [
  ['a new holding', () => plan(payload(book('a', ['AAPL', 'MSFT', 'AMD']), book('b', ['NVDA'])))],
  ['another active portfolio', () => plan(payload(book('b', ['NVDA']), book('a', ['AAPL', 'MSFT'])))],
  ['another calendar month', () => plan(undefined, 11)],
  ['another chart symbol', () => { useChartsStore.setState({ symbol: 'TSLA' }); return plan() }],
  ['another Up/Down list', () => { useUpDownPage.setState({ activeSource: 'custom', customSymbols: ['IBM'] }); return plan() }],
] as Array<[string, () => ReturnType<typeof plan>]>) {
  const next = changed()
  const nextRequests = await requests(next)
  const kept = [...nextRequests].filter(([id]) => baseRequests.has(id))
  assert(kept.length < next.length, `${change} must replace the tasks it affects`)
  assert(kept.length > next.length / 2, `${change} must leave unrelated tasks alone`)
  for (const [id, made] of kept) assert.equal(made, baseRequests.get(id), `${change}: task ${id} kept its identity but asks for something else; add what changed to its inputs`)
}
useChartsStore.setState({ symbol: restore.charts })
useUpDownPage.setState({ activeSource: restore.upDown })

let replans = 0
const stops = subscribeStartupInputs(() => { replans++ })
useStocksPage.setState({ symbol: 'IBM' })
assert.equal(replans, 1, 'A saved selection must replan startup loading')
assert.equal(readStartupInputs().stocks, 'IBM')
useChartsStore.setState({ splitterRatio: 0.123 } as never)
assert.equal(replans, 1, 'Layout edits must not replan startup loading')
stops.forEach(stop => stop())
console.log('PASS: startup tasks are replaced exactly when their request changes')
process.exit(0)
