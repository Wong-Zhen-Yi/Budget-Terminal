import { progressiveAll, publishPageProgress, readPageProgress, withPageProgress } from '../electron/services/pageProgress.js'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { computeExposure, emptyRiskMetrics } from '../electron/shared/analytics.js'
import { ok } from '../electron/shared/envelope.js'
import { FOCUS_DASHBOARD_TAB_ID, MACRO_SYMBOLS, TABS, type AnalyticsPayload, type ChartPayload, type CryptoPayload, type NewsArticle, type OptionPosition, type Portfolio, type SignalsPayload, type SignalsRequest } from '../electron/shared/contract.js'
import { assertStartupReady, runWarmTasks, waitForWarmSlot, warmQuery, warmStartupQuery, StartupLoadError } from '../src/api/warmQueue.js'
import { recentPages, startupPages } from '../electron/shared/navigation.js'
import { recordStartupLoad, restoreStartupLoads, startupPageOrder } from '../electron/shared/startupLoading.js'
import { createProgressReporter } from '../src/api/progressReporter.js'
import { retryTransientData } from '../electron/shared/dataRetry.js'
import type { ReloadProgress } from '../src/api/startupScheduler.js'
import { observeSource } from '../electron/services/sourceHealth.js'
import { serviceReadKey } from '../electron/shared/serviceReadKey.js'

// Page modules import their stylesheets; these server renders only need markup.
registerHooks({ load: (url, context, nextLoad) => url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : nextLoad(url, context) })

assert.equal(serviceReadKey('quotes', { holdings: ['AAPL'], background: true, backgroundOrder: 8 }),
  serviceReadKey('quotes', { holdings: ['AAPL'], force: false }), 'Foreground and startup reads must share in-flight work')
assert.equal(serviceReadKey('chart', { symbol: 'AAPL', timeframe: '1 Day' }),
  serviceReadKey('chart', { timeframe: '1 Day', symbol: 'AAPL' }), 'Object property order cannot duplicate reads')
assert.notEqual(serviceReadKey('quotes', { holdings: ['AAPL'], force: true }),
  serviceReadKey('quotes', { holdings: ['AAPL'] }), 'Explicit refresh must keep its own request identity')

// Transient sections must remain request-scoped and disappear on success or failure.
let releaseSection!: (value: string) => void
const progressKey = 'fixture:page:{}'
const progressLoad = withPageProgress(progressKey, () => progressiveAll([
  Promise.resolve('first'), new Promise<string>(resolve => { releaseSection = resolve }),
], values => publishPageProgress({ sections: values.filter(Boolean) }, 'fixture', [], 'fixture:page')))
await new Promise(resolve => setTimeout(resolve, 0))
assert.deepEqual(readPageProgress(progressKey)?.data, { sections: ['first'] })
await withPageProgress('fixture:other:{}', async () => {
  publishPageProgress({ wrong: true }, 'fixture', [], 'fixture:page')
  assert.equal(readPageProgress('fixture:other:{}'), null, 'Nested services cannot publish the wrong payload schema')
})
releaseSection('second')
assert.deepEqual(await progressLoad, ['first', 'second'])
assert.equal(readPageProgress(progressKey), null)
await assert.rejects(withPageProgress(progressKey, async () => {
  publishPageProgress({ sections: ['first'] }, 'fixture', [], 'fixture:page')
  throw Error('fixture failure')
}))
assert.equal(readPageProgress(progressKey), null, 'Failures must clear transient content')

let progressValue = 0
const reportedProgress: number[] = []
const reporter = createProgressReporter(() => reportedProgress.push(progressValue), 10)
for (let index = 1; index <= 100; index += 1) {
  progressValue = index
  reporter.schedule()
}
assert.deepEqual(reportedProgress, [], 'API bursts must not synchronously publish every result')
await new Promise(resolve => setTimeout(resolve, 30))
assert.deepEqual(reportedProgress, [100], 'Batched progress must include every completed result')
progressValue = 101
reporter.schedule()
reporter.flush()
assert.deepEqual(reportedProgress, [100, 101], 'Final readiness must publish immediately')
reporter.schedule()
reporter.cancel()
await new Promise(resolve => setTimeout(resolve, 30))
assert.deepEqual(reportedProgress, [100, 101], 'Unmount must discard pending progress callbacks')

assert.deepEqual(recentPages(['stocks', 'charts', 'portfolio'], 'charts'), ['charts', 'stocks', 'portfolio'])
assert.equal(recentPages(['a', 'b', 'c', 'd', 'e', 'f'], 'g').length, 6)
const allPages = TABS.filter((tab) => tab.implemented).map((tab) => tab.id)
const startup = startupPages('dashboard', ['portfolio', 'charts'], ['heatmap', 'trading-volumes', 'stocks', 'fundamentals'])
assert.deepEqual(startup.slice(0, 7), ['dashboard', 'portfolio', 'charts', 'heatmap', 'trading-volumes', 'stocks', 'fundamentals'])
assert.deepEqual([...startup].sort(), [...allPages].sort())
assert.deepEqual(startupPages('heatmap', [], []).slice(0, 1), ['heatmap'])
assert.equal(startupPages('dashboard', [], []).includes('economic'), true)
assert.equal(startupPages('dashboard', [], []).includes('settings'), true)
assert.equal(startupPages('dashboard', [], []).includes('semiconductors'), true)
assert.equal(startupPages('dashboard', [], []).includes('homebuilders'), true)

const firstOrder = startupPages('dashboard', ['heatmap'], ['trading-volumes'])
assert.deepEqual(startupPageOrder(firstOrder, {}), firstOrder)
let learnedLoads = recordStartupLoad({}, 'heatmap', 90_000, false)
learnedLoads = recordStartupLoad(learnedLoads, 'trading-volumes', 60_000, false)
learnedLoads = recordStartupLoad(learnedLoads, 'global', 3_000, false)
const learnedOrder = startupPageOrder(firstOrder, learnedLoads)
assert.deepEqual(learnedOrder.slice(-3), ['global', 'trading-volumes', 'heatmap'])
assert.deepEqual([...learnedOrder].sort(), [...allPages].sort())
assert.deepEqual(firstOrder, startupPages('dashboard', ['heatmap'], ['trading-volumes']))
assert.equal(recordStartupLoad(learnedLoads, 'heatmap', 5, false), learnedLoads, 'Instant cache reads must retain the learned load cost')
assert.equal(recordStartupLoad(learnedLoads, 'heatmap', 600_000, true), learnedLoads, 'Provider outages must not replace successful durations')
assert.equal(recordStartupLoad(learnedLoads, 'heatmap', NaN, false), learnedLoads)
learnedLoads = recordStartupLoad(learnedLoads, 'heatmap', 10_000, false)
assert.equal(learnedLoads.heatmap.durationMs, 66_000)
assert.equal(learnedLoads.heatmap.samples, 2)
assert.deepEqual(restoreStartupLoads({ ...learnedLoads,
  stocks: { durationMs: -1, samples: 1 }, calendar: { durationMs: 1, samples: 0 },
  removedPage: { durationMs: 1, samples: 1 },
}), learnedLoads)
assert.deepEqual(restoreStartupLoads(null), {})
console.log('Adaptive loading checks passed: first launch order, learned slow pages last, all pages retained, cache/failure isolation and smoothing.')

const expiredClient = new QueryClient()
expiredClient.setQueryData(['quotes', 'EXPIRED'], { ...ok({ price: 99 }, 'fixture'),
  meta: { source: 'fixture', freshness: 'fresh', fetchedAt: Date.now(), expiresAt: Date.now() - 1 } })
let expiryRefreshes = 0
await warmQuery(expiredClient, { queryKey: ['quotes', 'EXPIRED'], staleTime: Infinity,
  queryFn: async () => { expiryRefreshes += 1; return ok({ price: 100 }, 'fixture') } })
assert.equal(expiryRefreshes, 1, 'A recently retrieved snapshot whose dependencies expired must refresh')
const retainedKey = ['quotes', 'RETAINED']
const retainedSnapshot = ok({ price: 123 }, 'fixture')
expiredClient.setQueryData(retainedKey, retainedSnapshot)
for (const freshness of ['partial', 'stale', 'failed'] as const) {
  await assert.rejects(warmStartupQuery(expiredClient, { queryKey: retainedKey, staleTime: 0,
    queryFn: async () => ({ ...ok({ price: null }, 'fixture'), meta: { source: 'fixture', freshness, fetchedAt: Date.now() } }),
  }), StartupLoadError)
  assert.equal(expiredClient.getQueryData(retainedKey), retainedSnapshot, 'Unhealthy refresh must retain the complete previous snapshot')
  assert.equal(expiredClient.getQueryState(retainedKey)?.status, 'error', 'Retained content cannot conceal a refresh failure')
}
const degradedSnapshot = { ...ok({ price: 100 }, 'fixture'),
  meta: { source: 'fixture', freshness: 'partial', fetchedAt: Date.now(), failureReason: 'Missing observation' } }
await assert.rejects(warmStartupQuery(expiredClient, { queryKey: ['startupDegraded'], staleTime: 0,
  queryFn: async () => degradedSnapshot }), (error: unknown) => error instanceof StartupLoadError && error.state === 'degraded')
assert.equal(expiredClient.getQueryData(['startupDegraded']), degradedSnapshot, 'Degraded startup retains usable panels')
for (const freshness of ['partial', 'stale', 'failed'] as const) {
  const key = ['startupRecovery', freshness]
  expiredClient.setQueryData(key, { ...degradedSnapshot, meta: { ...degradedSnapshot.meta, freshness } })
  let recoveryCalls = 0
  const recovered = await warmStartupQuery(expiredClient, { queryKey: key, staleTime: Infinity,
    queryFn: async () => { recoveryCalls++; return ok({ price: 101 }, 'fixture') } })
  assert.equal(recoveryCalls, 1, 'Recent incomplete cache entries must refetch instead of remaining pinned')
  assert.equal(recovered.meta.freshness, 'fresh')
}
const startupObserved: Array<{ key: readonly unknown[]; result: unknown; error?: unknown }> = []
await warmStartupQuery(expiredClient, { queryKey: ['unvisitedHealth'], staleTime: Infinity,
  queryFn: async () => ok({ value: 42 }, 'fixture') }, (key, result, error) => startupObserved.push({ key, result, error }))
await warmStartupQuery(expiredClient, { queryKey: ['unvisitedHealth'], staleTime: Infinity,
  queryFn: async () => { throw new Error('Fresh cached startup must not fetch') } },
  (key, result, error) => startupObserved.push({ key, result, error }))
assert.equal(startupObserved.length, 2, 'Both restored and newly loaded startup snapshots must report health without a mounted page')
const savedAt = Date.now() - 2 * 86_400_000
const savedKey = ['quotes', 'SAVED-BACKGROUND']
expiredClient.setQueryData(savedKey, { ...ok({ price: 42 }, 'fixture'),
  meta: { source: 'fixture', freshness: 'cached', fetchedAt: savedAt } }, { updatedAt: savedAt })
let resolveRefresh!: (value: ReturnType<typeof ok<{ price: number }>>) => void
const refreshWait = new Promise<ReturnType<typeof ok<{ price: number }>>>(resolve => { resolveRefresh = resolve })
let observedBeforeRefresh = false
const refreshPending = warmStartupQuery(expiredClient, { queryKey: savedKey, staleTime: Infinity,
  queryFn: () => refreshWait }, (_key, result, _error, cached) => {
    if (cached) observedBeforeRefresh = (result as { data: { price: number } }).data.price === 42
  })
assert.equal(observedBeforeRefresh, true, 'Expired saved content must be published before waiting for the provider')
assert.equal(expiredClient.getQueryData<{ data: { price: number } }>(savedKey)?.data.price, 42)
resolveRefresh(ok({ price: 43 }, 'fixture'))
await refreshPending
assert.equal(expiredClient.getQueryData<{ data: { price: number } }>(savedKey)?.data.price, 43)
await assert.rejects(warmStartupQuery(expiredClient, { queryKey: savedKey, staleTime: 0,
  queryFn: async () => { throw new Error('Background refresh unavailable') } }), /Background refresh unavailable/)
assert.equal(expiredClient.getQueryData<{ data: { price: number } }>(savedKey)?.data.price, 43,
  'A failed background refresh must preserve the visible snapshot')
await assert.rejects(warmStartupQuery(expiredClient, { queryKey: ['failedUnvisitedHealth'], staleTime: 0,
  queryFn: async () => { throw new Error('Unvisited provider offline') } },
  (key, result, error) => startupObserved.push({ key, result, error })), /Unvisited provider offline/)
assert.match(String(startupObserved.at(-1)?.error), /Unvisited provider offline/)
assert.throws(() => assertStartupReady({ ...degradedSnapshot,
  meta: { ...degradedSnapshot.meta, failureReason: '' }, errors: [{ reason: 'HTTP 503 from upstream' }] }), /HTTP 503 from upstream/,
  'Partial envelopes without meta.failureReason must retain the actual retryable source error')
const retryDelays: number[] = []
let recoveryAttempt = 0
const recoveryProgress: string[] = []
await runWarmTasks(['transient', 'permanent'], {
  isCancelled: () => false,
  onStart: task => recoveryProgress.push(`start:${task}`),
  onSettled: (task, result) => recoveryProgress.push(`${result.status}:${task}`),
  run: task => retryTransientData(async () => {
    if (task === 'permanent') throw new Error('Invalid symbol')
    return warmStartupQuery(expiredClient, { queryKey: ['retryPartial'], staleTime: Infinity,
      queryFn: async () => ++recoveryAttempt === 1
        ? { ...degradedSnapshot, meta: { ...degradedSnapshot.meta, failureReason: 'HTTP 503' } }
        : ok({ price: 102 }, 'fixture') })
  }, { maxAttempts: 2, baseDelayMs: 12_000, random: () => 0,
    sleep: async ms => { retryDelays.push(ms) },
    onRetry: (_error, attempt) => recoveryProgress.push(`retry:${task}:${attempt}`),
  }),
})
assert.equal(recoveryAttempt, 2, 'Recovery must not reuse the partial result from the first attempt')
assert.deepEqual(retryDelays, [12_000], 'Page recovery must outlast the service negative-cache window')
assert(recoveryProgress.includes('retry:transient:2'), 'Recovery progress must be observable')
assert.equal(recoveryProgress.filter(entry => entry === 'fulfilled:transient').length, 1)
assert.equal(recoveryProgress.filter(entry => entry === 'rejected:permanent').length, 1)
assert.equal(recoveryProgress.filter(entry => entry.startsWith('start:')).length, 2, 'Retries must not double-count startup tasks')
expiredClient.clear()
console.log('Startup recovery checks passed: incomplete cached results refetch, transient partial data recovers, retry progress is visible and final failures count once.')

// Build the actual startup task list with a representative portfolio. An added page
// must receive a task or be explicitly accounted for as local/shared initial state.
Object.assign(globalThis, { window: { api: {} } })
const { buildTasks } = await import('../src/api/prefetch.js')
const { createStartupScheduler } = await import('../src/api/startupScheduler.js')
const { manageQueryMemory, releaseStartupQueries } = await import('../src/api/queryMemory.js')

const cachedClient = new QueryClient()
const cachedAt = Date.now() - 86_400_000
cachedClient.setQueryData(['stocks', 'CACHED'], { ...ok({ rows: [1] }, 'fixture'),
  meta: { source: 'fixture', freshness: 'cached', fetchedAt: cachedAt } }, { updatedAt: cachedAt })
let finishCachedRefresh!: () => void
const cachedRefresh = new Promise<void>(resolve => { finishCachedRefresh = resolve })
const cachedScheduler = createStartupScheduler({ onChange: () => {}, onSnapshot: () => {} })
cachedScheduler.reconcile([{ id: 'saved-page', tab: 'stocks', label: 'Saved stocks', refresh: false,
  run: observe => warmStartupQuery(cachedClient, { queryKey: ['stocks', 'CACHED'], staleTime: Infinity,
    queryFn: async () => { await cachedRefresh; return ok({ rows: [2] }, 'fixture') } }, observe) }])
assert.equal(cachedScheduler.snapshot().pages.stocks.cachedAt, cachedAt, 'Saved retrieval time must be visible while the provider is pending')
assert.equal(cachedScheduler.snapshot().pages.stocks.state, 'loading', 'Saved content must not silently count as refreshed')
assert.equal(cachedScheduler.snapshot().done, 0)
finishCachedRefresh()
await new Promise<void>(resolve => setImmediate(resolve))
assert.equal(cachedScheduler.snapshot().pages.stocks.state, 'ready')
cachedScheduler.stop()
cachedClient.clear()

// Keep a slow page pending while completed tasks expire, recover and are replaced.
// Virtual timers exercise minute-long maintenance without real provider requests.
let schedulerClock = 0
let timerId = 0
const schedulerTimers = new Map<number, { run: () => void; delay: number }>()
const schedulerClient = new QueryClient()
const schedulerCalls = new Map<string, number>()
const schedulerMaintenance: string[] = []
let settleSlow!: () => void
let settleObsolete!: () => void
const slowWait = new Promise<void>(resolve => { settleSlow = resolve })
const obsoleteWait = new Promise<void>(resolve => { settleObsolete = resolve })
const fixtureTask = (id: string, tab: string, wait?: Promise<void>, initialState?: 'failed' | 'degraded') => ({
  id, tab, label: id,
  run: async (observe: import('../src/api/warmQueue.js').StartupSnapshotObserver, maintenance: boolean) => {
    if (maintenance) schedulerMaintenance.push(id)
    const count = (schedulerCalls.get(id) ?? 0) + 1
    schedulerCalls.set(id, count)
    await wait
    if (count === 1 && initialState) throw new StartupLoadError(`Fixture ${initialState}`, initialState)
    return warmStartupQuery(schedulerClient, {
      queryKey: ['schedulerFixture', id], staleTime: 0,
      queryFn: async () => ({ ...ok({ value: count }, 'fixture'),
        meta: { source: 'fixture', freshness: 'fresh' as const, fetchedAt: Date.now(), expiresAt: Date.now() + 5_000 } }),
    }, observe)
  },
})
let schedulerReports = 0
const scheduler = createStartupScheduler({
  now: () => schedulerClock,
  setTimer: ((run: () => void, delay: number) => {
    schedulerTimers.set(++timerId, { run, delay })
    return timerId
  }) as unknown as typeof setTimeout,
  clearTimer: ((id: number) => { schedulerTimers.delete(id) }) as unknown as typeof clearTimeout,
  onChange: () => { schedulerReports++ }, onSnapshot: () => {},
  onRetired: owner => releaseStartupQueries(schedulerClient, owner),
})
const fastTask = fixtureTask('fast', 'forex')
const slowTask = fixtureTask('slow', 'forex', slowWait)
const failedTask = { ...fixtureTask('failed', 'stocks', undefined, 'failed'), refresh: 'until-ready' as const }
const degradedTask = { ...fixtureTask('degraded', 'fundamentals', undefined, 'degraded'), refreshIntervalMs: 3_600_000 }
const obsoleteTask = fixtureTask('obsolete', 'options', obsoleteWait)
const settleScheduler = () => new Promise<void>(resolve => setImmediate(resolve))
const fireSchedulerTimers = async (delay: number) => {
  schedulerClock += delay
  for (const [id, timer] of [...schedulerTimers]) {
    if (timer.delay !== delay) continue
    schedulerTimers.delete(id)
    timer.run()
  }
  await settleScheduler()
}
scheduler.reconcile([fastTask, slowTask, failedTask, degradedTask, obsoleteTask])
await settleScheduler()
assert.equal(scheduler.snapshot().done, 3)
assert.equal(scheduler.snapshot().failed, 1)
assert.equal(scheduler.snapshot().degraded, 1)
assert.equal(schedulerTimers.size, 3, 'Finished tasks must schedule maintenance before the whole plan completes')
await fireSchedulerTimers(10_000)
assert.equal(schedulerCalls.get('fast'), 2, 'An early page must refresh while another page is pending')
assert.deepEqual(schedulerMaintenance, ['fast'], 'Maintenance must be distinguishable from initial loads for provider priority')
assert.equal(scheduler.snapshot().pages.forex.state, 'loading', 'Refreshing one panel must not mark its pending sibling ready')
assert.equal(scheduler.snapshot().done, 3, 'Maintenance must not double-count startup completion')
await fireSchedulerTimers(60_000)
assert.equal(scheduler.snapshot().failed, 0, 'Successful recovery must clear the current failure count')
assert.equal(scheduler.snapshot().degraded, 0, 'Successful recovery must clear the current incomplete count')
assert.equal(scheduler.snapshot().pages.stocks.state, 'ready')
assert.equal(scheduler.snapshot().pages.fundamentals.state, 'ready', 'Incomplete pages must recover before their regular refresh interval')
assert.equal([...schedulerTimers.values()].filter(timer => timer.delay === 10_000).length, 1, 'Recovered observer-owned tasks must not schedule ongoing maintenance')
assert.equal([...schedulerTimers.values()].filter(timer => timer.delay === 3_600_000).length, 1, 'A recovered task must resume its regular refresh interval')
assert.equal(scheduler.snapshot().timings.find(task => task.label === 'failed')?.state, 'failed', 'Diagnostics must retain the initial failure')
assert.equal(scheduler.snapshot().timings.find(task => task.label === 'degraded')?.state, 'degraded')
const replacementTask = fixtureTask('replacement', 'forex')
scheduler.reconcile([replacementTask, slowTask, failedTask, degradedTask])
await settleScheduler()
assert.equal(schedulerCalls.get('slow'), 1, 'Replanning must retain unrelated in-flight work')
assert.equal(schedulerCalls.get('failed'), 2, 'Replanning must retain recovered tasks and their timers')
assert.equal(scheduler.snapshot().total, 4)
assert.equal(scheduler.snapshot().done, 3)
settleObsolete()
await settleScheduler()
assert.equal(scheduler.snapshot().pages.options, undefined, 'An obsolete late completion must not restore removed readiness')
await fireSchedulerTimers(10_000)
assert.equal(schedulerCalls.get('fast'), 2, 'Superseded selections must stop refreshing')
assert.equal(schedulerCalls.get('replacement'), 2, 'New selections must load and maintain their own data')
settleSlow()
await settleScheduler()
assert.equal(scheduler.snapshot().active, false)
assert.equal(scheduler.snapshot().done, scheduler.snapshot().total)
assert.equal(scheduler.snapshot().pages.forex.state, 'ready')
scheduler.stop()
assert.equal(schedulerTimers.size, 0, 'Unmount must clear every maintenance timer')
const stoppedReports = schedulerReports
scheduler.reconcile([fastTask])
assert.equal(schedulerReports, stoppedReports)
schedulerClient.clear()

// Reload must finish the focused page before it checks healthy or failed siblings.
const reloadEvents: string[] = []
const reloadProgress: ReloadProgress[] = []
let releaseReload!: () => void
const reloadWait = new Promise<void>(resolve => { releaseReload = resolve })
const reloadScheduler = createStartupScheduler({ onChange: () => {}, onSnapshot: () => {} })
reloadScheduler.reconcile(['focused', 'other', 'failed'].map(tab => ({ id: tab, tab, label: tab, refresh: false,
  run: async (observe, maintenance) => {
    if (!maintenance) return
    reloadEvents.push(tab + ':' + Boolean(observe.force))
    if (tab === 'focused') await reloadWait
    if (tab === 'failed') throw new Error('Fixture reload failure')
  },
})))
await settleScheduler()
const firstReload = reloadScheduler.reload('focused', undefined, progress => reloadProgress.push(progress))
assert.equal(reloadScheduler.reload('other'), firstReload, 'Repeated F5 must join the same reload')
await settleScheduler()
assert.deepEqual(reloadEvents, ['focused:true'])
assert.deepEqual(reloadProgress, [{ phase: 'current', done: 0, total: 3 }])
assert.equal(reloadScheduler.snapshot().pages.focused.refreshing, true)
releaseReload()
await firstReload
assert.deepEqual(reloadEvents, ['focused:true', 'other:false', 'failed:false'])
assert.deepEqual(reloadProgress, [
  { phase: 'current', done: 0, total: 3 },
  { phase: 'current', done: 1, total: 3 },
  { phase: 'others', done: 1, total: 3 },
  { phase: 'others', done: 2, total: 3 },
  { phase: 'others', done: 3, total: 3 },
], 'Progress must count settled checks, including failed requests')
assert.equal(reloadScheduler.snapshot().pages.failed.state, 'failed')
assert.match(reloadScheduler.snapshot().pages.failed.reason!, /Fixture reload failure/)
assert.equal(reloadScheduler.snapshot().done, 3)
reloadEvents.length = 0
await reloadScheduler.reload('failed')
assert.equal(reloadEvents[0], 'failed:true', 'A failing focused page must still finish its attempt first')
assert.equal(reloadEvents.length, 3, 'A failing focused page must not block checks of other pages')
reloadScheduler.stop()

const retryScheduler = createStartupScheduler({ onChange: () => {}, onSnapshot: () => {} })
retryScheduler.reconcile([fixtureTask('targeted', 'stocks', undefined, 'failed'), fixtureTask('healthy', 'forex')])
await settleScheduler()
retryScheduler.retry('stocks')
retryScheduler.retry('stocks')
assert.equal(retryScheduler.snapshot().pages.stocks.refreshing, true, 'Targeted retry must expose refresh activity')
await settleScheduler()
assert.equal(schedulerCalls.get('targeted'), 2, 'Repeated retry clicks must share one recovery attempt')
assert.equal(schedulerCalls.get('healthy'), 1, 'Targeted retry cannot refresh healthy pages')
assert.equal(retryScheduler.snapshot().failed, 0)
retryScheduler.stop()
schedulerClient.clear()

// Replacing a task releases its cache pins, while shared current owners survive.
const pinClient = new QueryClient()
const owners = [{}, {}]
for (const owner of owners) {
  const observe: import('../src/api/warmQueue.js').StartupSnapshotObserver = () => {}
  observe.owner = owner
  await warmStartupQuery(pinClient, { queryKey: ['sharedStartup'], staleTime: Infinity,
    queryFn: async () => ok({ value: 1 }, 'fixture') }, observe)
}
const pinMemory = manageQueryMemory(pinClient, { maxBytes: 0, maxQueries: 0 })
releaseStartupQueries(pinClient, owners[0])
await pinMemory.sweep()
assert(pinClient.getQueryData(['sharedStartup']), 'Retiring one page must retain another page\'s shared startup data')
releaseStartupQueries(pinClient, owners[1])
await pinMemory.sweep()
assert.equal(pinClient.getQueryData(['sharedStartup']), undefined, 'Superseded queries must become eligible for memory eviction')
const retiredObserver: import('../src/api/warmQueue.js').StartupSnapshotObserver = () => {}
retiredObserver.owner = owners[0]
await warmStartupQuery(pinClient, { queryKey: ['lateRetiredStartup'], staleTime: 0,
  queryFn: async () => ok({}, 'fixture') }, retiredObserver)
await pinMemory.sweep()
assert.equal(pinClient.getQueryData(['lateRetiredStartup']), undefined, 'Late obsolete dependencies must not pin themselves again')
pinMemory.stop()
pinClient.clear()
console.log('Startup lifecycle checks passed: early maintenance, current recovery counts, historical failures, pending siblings, selective replacement, late results and shared cache ownership.')

const portfolio = {
  activeId: 'main', mainId: 'main', portfolios: [{
    id: 'main', readOnly: false, tickers: ['AAPL'],
    holdings: { AAPL: { shares: 1, includeInWeight: true } },
  }],
} as unknown as import('../electron/shared/contract.js').PortfolioPayload
const scheduled = new Set(buildTasks(portfolio, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).map((task) => task.tab))
const planSymbols = { stocks: 'AAPL', fundamentals: 'AAPL' }
const planCalendar = { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }
const basePlan = buildTasks(portfolio, undefined, planSymbols, planCalendar)
const { DEFAULT_BACKTEST_PAGE_SETTINGS } = await import('../electron/shared/backtest.js')
const refreshPlan = buildTasks(portfolio, { backtestPage: { ...DEFAULT_BACKTEST_PAGE_SETTINGS,
  rows: [{ symbol: 'AAPL', weight: 100 }] } } as import('../electron/shared/contract.js').AppSettings, planSymbols, planCalendar)
const hourlyPages = ['googl', 'amzn', 'mu', 'avgo', 'vst', 'sofi', 'hims', 'hood', 'bmnr', 'semiconductors', 'homebuilders']
for (const page of hourlyPages) {
  const tasks = refreshPlan.filter(task => task.tab === page)
  assert(tasks.length > 0, `${page} must still prepare at startup`)
  assert(tasks.every(task => task.refreshIntervalMs === 3_600_000), `${page} must refresh hourly despite shorter dependency expiry`)
}
assert.equal(refreshPlan.find(task => task.tab === 'pltr' && task.label === 'PLTR market, chart and news')?.refreshIntervalMs, 3_600_000)
assert.equal(refreshPlan.find(task => task.label === 'PLTR financials and filings')?.refreshIntervalMs, undefined, 'PLTR filings retain their own slower refresh window')
assert.equal(refreshPlan.find(task => task.tab === 'heatmap')?.refreshIntervalMs, 1_800_000)
assert.equal(refreshPlan.find(task => task.label === 'FX rate')?.refreshIntervalMs, 3_600_000)
const backtestTasks = refreshPlan.filter(task => task.tab === 'backtest')
assert.equal(backtestTasks.length, 2, 'Both saved Backtest results and its independent quotes must preload')
assert(backtestTasks.every(task => task.refresh === false), 'Backtest must not schedule result or quote maintenance')

// Exercise the real plan policy with short-lived sources and virtual timers.
const policyTimers = new Map<number, { run: () => void; delay: number }>()
const policyCalls = new Map<string, number>()
const policyScheduler = createStartupScheduler({
  onChange: () => {}, onSnapshot: () => {},
  setTimer: ((run: () => void, delay: number) => {
    policyTimers.set(++timerId, { run, delay })
    return timerId
  }) as unknown as typeof setTimeout,
  clearTimer: ((id: number) => { policyTimers.delete(id) }) as unknown as typeof clearTimeout,
})
const policyTasks = refreshPlan.filter(task => task.refreshIntervalMs !== undefined || task.tab === 'backtest')
assert(!policyTasks.some(task => task.tab === 'tv'), 'Removed TV page must not preload or refresh')
policyScheduler.reconcile(policyTasks.map(task => ({ ...task, run: async observe => {
  policyCalls.set(task.id, (policyCalls.get(task.id) ?? 0) + 1)
  observe(['quotes'], { ...ok({}, 'fixture'), meta: {
    source: 'fixture', freshness: 'fresh', fetchedAt: Date.now(), expiresAt: Date.now() + 30_000,
  } })
} })))
await settleScheduler()
assert.equal(policyTimers.size, policyTasks.length - backtestTasks.length)
const declaredIntervals = new Set(policyTasks.map(task => task.refreshIntervalMs).filter(interval => interval !== undefined))
assert([...policyTimers.values()].every(timer => declaredIntervals.has(timer.delay)), 'Source expiry must preserve each declared page refresh window')
for (const [id, timer] of [...policyTimers]) {
  policyTimers.delete(id)
  timer.run()
}
await settleScheduler()
for (const task of backtestTasks) assert.equal(policyCalls.get(task.id), 1, 'Backtest must stay at its initial load while other pages refresh')
policyScheduler.stop()
assert.equal(policyTimers.size, 0)

const { reads } = await import('../src/api/reads.js')
const { applyEquityMarketUpdate } = await import('../src/api/equityStream.js')
const backtestQuoteClient = new QueryClient()
Object.assign(window.api, { quotes: async () => ok({ macro: {}, holdings: {
  AAPL: { symbol: 'AAPL', price: 100, change: 1, absChange: 1 },
}, missing: [] }, 'fixture') })
await backtestTasks.find(task => task.label === 'Backtest quotes')!.run(backtestQuoteClient)
const savedQuote = backtestQuoteClient.getQueryData(reads.backtestQuotes(['AAPL']).queryKey)
assert(savedQuote, 'Backtest quotes must be available before its page is visited')
backtestQuoteClient.setQueryData(['quotes', 'AAPL'], savedQuote)
applyEquityMarketUpdate(backtestQuoteClient, { candles: [], quotes: [{ symbol: 'AAPL', price: 200, change: 2, absChange: 2 }] })
assert.equal(backtestQuoteClient.getQueryData(reads.backtestQuotes(['AAPL']).queryKey), savedQuote, 'Live marks must not update Backtest quotes')
assert.equal(backtestQuoteClient.getQueryData<import('../electron/shared/contract.js').Envelope<import('../electron/shared/contract.js').QuotesPayload>>(['quotes', 'AAPL'])?.data.holdings.AAPL.price, 200, 'Other pages must continue receiving live quote updates')
backtestQuoteClient.clear()
console.log('Refresh policy checks passed: hourly company/FX snapshots, 30-minute Heatmap, retained startup loads and Backtest quote/maintenance isolation.')
const samePageIds = (plan: typeof basePlan, page: string) => plan.filter(task => task.tab === page).map(task => task.id)
assert.deepEqual(basePlan.filter(task => task.tab === 'dashboard-lite').map(task => task.run),
  basePlan.filter(task => task.tab === 'dashboard' && !task.label.startsWith('Portfolio ')).map(task => task.run),
  'Dashboard Lite must warm the shared dashboard reads before any visit')
const editedPortfolio = { ...portfolio, portfolios: [{ ...portfolio.portfolios[0], tickers: ['AAPL', 'MSFT'] }] }
const editedPlan = buildTasks(editedPortfolio, undefined, planSymbols, planCalendar)
assert.notDeepEqual(samePageIds(basePlan, 'news'), samePageIds(editedPlan, 'news'), 'Portfolio edits must prepare new News keys')
assert.notDeepEqual(samePageIds(basePlan, 'charts'), samePageIds(editedPlan, 'charts'), 'Portfolio edits must prepare new holding charts')
assert.deepEqual(samePageIds(basePlan, 'economic'), samePageIds(editedPlan, 'economic'), 'Unrelated page work must retain its identity')
const symbolPlan = buildTasks(portfolio, undefined, { ...planSymbols, stocks: 'NVDA' }, planCalendar)
assert.notDeepEqual(samePageIds(basePlan, 'stocks'), samePageIds(symbolPlan, 'stocks'), 'Saved ticker changes must replace the corresponding page work')
assert.deepEqual(samePageIds(basePlan, 'fundamentals'), samePageIds(symbolPlan, 'fundamentals'))
const layoutPlan = buildTasks(portfolio, { favoriteTabs: ['economic'], hiddenTabs: ['news'], sidebarCollapsed: true } as import('../electron/shared/contract.js').AppSettings,
  planSymbols, planCalendar)
assert.deepEqual(basePlan.map(task => task.id), layoutPlan.map(task => task.id), 'Navigation and layout preferences must not restart data loading')
const { useEtfPage: planEtf } = await import('../src/stores/etf.js')
const previousEtf = planEtf.getState().ticker
const planEtfStorage = planEtf.persist.getOptions().storage
planEtf.persist.setOptions({ storage: { getItem: () => null, setItem() {}, removeItem() {} } })
planEtf.setState({ ticker: 'QQQ' })
const etfPlan = buildTasks(portfolio, undefined, planSymbols, planCalendar)
assert.notDeepEqual(samePageIds(basePlan, 'etf'), samePageIds(etfPlan, 'etf'))
assert.deepEqual(samePageIds(basePlan, 'forex'), samePageIds(etfPlan, 'forex'))
planEtf.setState({ ticker: previousEtf })
planEtf.persist.setOptions({ storage: planEtfStorage })
const { portfolioChartTargets, portfolioChartRefreshMs, loadPortfolioChart } = await import('../src/api/portfolioCharts.js')
const chartViews = { timeframe: '1 Day', interval: '1 Hour', range: '1M', multiInterval: '1D' } as const
const allBooks = { ...portfolio, portfolios: [portfolio.portfolios[0],
  { ...portfolio.portfolios[0], id: 'inactive', tickers: ['NVDA', ' aapl '] },
  { ...portfolio.portfolios[0], id: 'combined', readOnly: true, tickers: ['NVDA', 'MSFT'] },
] }
const chartTargets = portfolioChartTargets(allBooks, chartViews)
assert.equal(chartTargets.length, 12, 'All three deduplicated holdings need Dashboard, Stocks, Main and Multi chart views')
assert.equal(portfolioChartTargets(allBooks, { ...chartViews, interval: '1 Day', range: '1Y' }).length, 9,
  'Matching Main and Multi chart requests must share one query')
assert.deepEqual(portfolioChartTargets(undefined, chartViews), [])
const chartStartup = buildTasks(allBooks, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).filter(task => /^Portfolio (?:AAPL|NVDA|MSFT) ·/.test(task.label))
assert.equal(chartStartup.length, 12, 'Holding charts must participate in visible startup readiness')
const chartRequests: Array<{ symbol: string; background: boolean; backgroundOrder: number }> = []
Object.assign(window.api, Object.fromEntries(['chart', 'chartsHistory', 'stocks'].map(method => [method, async (request: typeof chartRequests[number]) => {
  chartRequests.push(request)
  return ok(method === 'stocks' ? { chart: { candles: [{ time: 1, close: 100 }] } } : { candles: [{ time: 1, close: 100 }] }, 'fixture')
}])))
const holdingClient = new QueryClient()
await Promise.all(chartStartup.map(task => task.run(holdingClient, 7)))
assert.equal(chartRequests.length, 12)
assert(chartRequests.every(request => request.background && request.backgroundOrder === 7), 'Holding warm-ups must yield to foreground work')
for (const symbol of ['AAPL', 'NVDA', 'MSFT']) {
  assert(holdingClient.getQueryData(['stocks', symbol]), 'Stocks ticker must be ready without a first-visit load')
  assert(holdingClient.getQueryData(['chart', symbol, '1 Day']), 'Dashboard holding chart must be ready')
  assert(holdingClient.getQueryData(['chartsHistory', symbol, '1 Day', '5Y', 2]), 'Main chart must use its exact page key')
  assert(holdingClient.getQueryData(['chartsHistory', symbol, '1 Day', '1Y', 2]), 'Multi chart must use its exact page key')
}
const refreshNow = Date.now()
assert.equal(portfolioChartRefreshMs(chartTargets[0], { ...ok({}, 'fixture'), meta: {
  source: 'fixture', freshness: 'fresh', fetchedAt: refreshNow, expiresAt: refreshNow + 15_000,
} }, false, refreshNow), 15_250, 'Refresh must respect source expiry before the normal chart TTL')
assert.equal(portfolioChartRefreshMs(chartTargets[0], undefined, true), 30_000, 'Failed refreshes must back off')
assert.equal(portfolioChartRefreshMs(chartTargets[0], { ...ok({}, 'fixture'), meta: {
  source: 'fixture', freshness: 'cached', fetchedAt: refreshNow - 86_400_000, expiresAt: refreshNow + 86_400_000,
} }, false, refreshNow), 86_400_250, 'Closed-session chart reuse must survive the ordinary chart refresh interval')
await assert.rejects(loadPortfolioChart({ ...chartTargets[0], load: async () => ok({ candles: [] }, 'fixture') }), /no chart candles/)
holdingClient.clear()
console.log('Portfolio chart readiness checks passed: every book and holding, exact deduplicated view keys, startup accounting, background priority, source expiry and empty-history failures.')
const pltrTasks = buildTasks(undefined, { hiddenTabs: ['pltr'] } as unknown as import('../electron/shared/contract.js').AppSettings,
  { stocks: 'AAPL', fundamentals: 'AAPL' }, { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).filter(task => task.tab === 'pltr')
assert.equal(pltrTasks.length, 2, 'Hidden, unvisited PLTR must warm both market and financial data')
const pltrRequests: unknown[] = []
Object.assign(window.api, {
  stocks: async (request: unknown) => { pltrRequests.push(request); return ok({ symbol: 'PLTR' }, 'fixture') },
  fundamentalsPage: async (request: unknown) => { pltrRequests.push(request); return ok({ symbol: 'PLTR' }, 'fixture') },
})
const pltrClient = new QueryClient()
await Promise.all(pltrTasks.map(task => task.run(pltrClient, 9)))
assert.deepEqual(pltrRequests, Array(2).fill({ symbol: 'PLTR', background: true, backgroundOrder: 9 }))
assert(pltrClient.getQueryData(['stocks', 'PLTR']))
assert(pltrClient.getQueryData(['fundamentalsPage', 'PLTR', 'usd-v2']))
pltrClient.clear()
const sharedOrLocal = new Set(['beta', 'bonds', 'dictionary', FOCUS_DASHBOARD_TAB_ID, 'options', 'settings'])
const macroTasks = buildTasks(undefined, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 })
for (const { label } of MACRO_SYMBOLS) {
  assert(macroTasks.some(task => task.tab === 'dashboard' && task.label === `${label} sparkline`),
    `${label} history must warm even without holdings`)
}
for (const page of allPages) {
  assert(scheduled.has(page) || sharedOrLocal.has(page), `${page} is absent from startup loading`)
}
const dashboard2Tasks = buildTasks(portfolio, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).filter(task => task.tab === 'dashboard-2')
for (const label of ['Quotes', 'Agents workspace']) {
  assert(dashboard2Tasks.some(task => task.label === label), `Dashboard 2 must warm ${label}`)
}
assert(!dashboard2Tasks.some(task => ['Dashboard news', 'Market news', 'Targets', 'Dashboard targets', 'Dashboard chart', 'Dashboard options', 'Macro quotes'].includes(task.label) || task.label.endsWith('sparkline')),
  'Dashboard 2 must not depend on removed news, targets, charts, macro strip or options')
const dashboard2Agents = dashboard2Tasks.find(task => task.label === 'Agents workspace')!
let dashboardAgentReads = 0
Object.assign(window.api, { agentsStatus: async () => { dashboardAgentReads++; return ok({ messages: [] }, 'fixture') } })
const dashboardAgentClient = new QueryClient()
await dashboard2Agents.run(dashboardAgentClient)
assert.equal(dashboardAgentReads, 1, 'Embedded Agents must load before Dashboard 2 is visited')
assert(dashboardAgentClient.getQueryData(['agents']), 'Embedded Agents must share the Agents session cache')
dashboardAgentClient.clear()
assert(!macroTasks.some(task => task.tab === 'dashboard-2' && task.label.toLowerCase().includes('news')),
  'An empty Dashboard 2 portfolio must not start a removed market news feed')

// A saved, non-active portfolio must warm both its pie and Live heatmap without news or targets.
const { useDashboard } = await import('../src/stores/dashboard.js')
const previousDashboardPortfolio = useDashboard.getState().portfolioId
const dashboardStorage = useDashboard.persist.getOptions().storage
useDashboard.persist.setOptions({ storage: { getItem: () => null, setItem() {}, removeItem() {} } })
useDashboard.setState({ center: 'News' })
assert(buildTasks(portfolio, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 })
  .some(task => task.tab === 'dashboard-2' && task.label === 'Dashboard news'))
useDashboard.setState({ portfolioId: 'alternate', center: 'Agents' })
const customTasks = buildTasks({ ...portfolio, portfolios: [...portfolio.portfolios,
  { ...portfolio.portfolios[0], id: 'alternate', tickers: ['MSFT'] }] }, undefined,
  { stocks: 'AAPL', fundamentals: 'AAPL' }, { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 })
useDashboard.setState({ portfolioId: previousDashboardPortfolio })
useDashboard.persist.setOptions({ storage: dashboardStorage })
assert(customTasks.some(task => task.tab === 'dashboard' && task.label === 'Dashboard targets'), 'Original Dashboard must still warm targets')
const customDashboard2 = customTasks.filter(task => task.tab === 'dashboard-2')
assert(!customDashboard2.some(task => /target|news/i.test(task.label)))
Object.assign(window.api, {
  quotes: async () => ok({ holdings: {} }, 'fixture'),
  news: async () => { throw new Error('Removed news must not be needed by Dashboard 2') },
  targets: async () => { throw new Error('Removed target service must not be needed by the pie') },
})
const customClient = new QueryClient()
await Promise.all(customDashboard2.filter(task => task.label === 'Dashboard holdings')
  .map(task => task.run(customClient)))
assert(customClient.getQueryData(['quotes', 'MSFT']), 'Selected portfolio pie and heatmap quotes must be ready before first visit')
customClient.clear()

assert(!scheduled.has('signals'), 'removed Day Trading page must not run a startup scan')

let muRequest: unknown
Object.assign(window.api, { mu: async (request: unknown) => { muRequest = request; return ok({ symbol: 'MU' }, 'fixture') } })
const muStartup = buildTasks(undefined, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).find(task => task.tab === 'mu')!
const muClient = new QueryClient()
await muStartup.run(muClient, 8)
assert.deepEqual(muRequest, { background: true, backgroundOrder: 8 })
assert.equal(muClient.getQueryData<{ data: { symbol: string } }>(['mu'])?.data.symbol, 'MU', 'MU must warm the page hook cache key')
muClient.clear()
Object.assign(window.api, { mu: async () => ({ ...ok({ symbol: 'MU' }, 'fixture'),
  meta: { source: 'fixture', freshness: 'partial', fetchedAt: Date.now(), failureReason: 'Memory data unavailable' } }) })
const partialMuClient = new QueryClient()
await assert.rejects(muStartup.run(partialMuClient), /Memory data unavailable/)
assert.equal(partialMuClient.getQueryData<{ data: { symbol: string } }>(['mu'])?.data.symbol, 'MU', 'Partial MU startup must retain usable panels')
partialMuClient.clear()

let sofiRequests = 0
let sofiRequest: unknown
const { emptySofiPayload } = await import('../electron/shared/sofi.js')
Object.assign(window.api, { sofi: async (request: unknown) => {
  sofiRequests += 1
  sofiRequest = request
  return ok(emptySofiPayload(), 'SOFI fixture')
} })
const sofiSettings = { hiddenTabs: ['sofi'], favoriteTabs: [] } as unknown as import('../electron/shared/contract.js').AppSettings
const sofiTask = buildTasks(undefined, sofiSettings, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).find(task => task.tab === 'sofi')!
assert(sofiTask, 'Unvisited SOFI must load even when hidden and without holdings')
const sofiClient = new QueryClient()
await sofiTask.run(sofiClient, 8)
assert.deepEqual(sofiRequest, { background: true, backgroundOrder: 8 })
assert(sofiClient.getQueryData(['sofi']), 'Startup must populate the SOFI page query')
await warmQuery(sofiClient, { queryKey: ['sofi'], queryFn: () => window.api.sofi({}), staleTime: 300_000 })
assert.equal(sofiRequests, 1, 'Opening warmed SOFI must not repeat its initial load')
sofiClient.clear()
for (const freshness of ['partial', 'stale', 'failed'] as const) {
  Object.assign(window.api, { sofi: async () => ({ data: emptySofiPayload(), errors: [],
    meta: { source: 'SOFI fixture', freshness, fetchedAt: Date.now(), failureReason: 'SOFI reports unavailable' } }) })
  await assert.rejects(sofiTask.run(sofiClient), /SOFI reports unavailable/, 'Incomplete SOFI startup must remain visible')
  if (freshness !== 'failed') assert(sofiClient.getQueryData(['sofi']), 'Usable partial SOFI must remain cached')
  sofiClient.clear()
}

let hoodRequests = 0
let hoodRequest: unknown
const { emptyHoodPayload } = await import('../electron/shared/hood.js')
Object.assign(window.api, { hood: async (request: unknown) => {
  hoodRequests += 1
  hoodRequest = request
  return ok(emptyHoodPayload(), 'HOOD fixture')
} })
const hoodSettings = { hiddenTabs: ['hood'], favoriteTabs: [] } as unknown as import('../electron/shared/contract.js').AppSettings
const hoodTask = buildTasks(undefined, hoodSettings, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).find(task => task.tab === 'hood')!
assert(hoodTask, 'An unvisited, hidden HOOD page must load at startup even without holdings')
const hoodClient = new QueryClient()
await hoodTask.run(hoodClient, 9)
assert.deepEqual(hoodRequest, { background: true, backgroundOrder: 9 })
assert(hoodClient.getQueryData(['hood']), 'Startup must populate the page query')
await warmQuery(hoodClient, { queryKey: ['hood'], queryFn: () => window.api.hood({}), staleTime: 300_000 })
assert.equal(hoodRequests, 1, 'Opening warmed HOOD must not repeat the initial load')
hoodClient.clear()

let amznRequests = 0
let amznRequest: unknown
const { emptyAmznPayload } = await import('../electron/shared/amzn.js')
Object.assign(window.api, { amzn: async (request: unknown) => {
  amznRequests++
  amznRequest = request
  return ok(emptyAmznPayload(), 'AMZN fixture')
} })
const amznSettings = { hiddenTabs: ['amzn'], favoriteTabs: [] } as unknown as import('../electron/shared/contract.js').AppSettings
const amznTask = buildTasks(undefined, amznSettings, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).find(task => task.tab === 'amzn')!
assert(amznTask, 'Unvisited AMZN must load even when hidden and without holdings')
const amznClient = new QueryClient()
await amznTask.run(amznClient, 10)
assert.deepEqual(amznRequest, { background: true, backgroundOrder: 10 })
assert(amznClient.getQueryData(['amzn']), 'Startup must populate the AMZN page query')
await warmQuery(amznClient, { queryKey: ['amzn'], queryFn: () => window.api.amzn({}), staleTime: 300_000 })
assert.equal(amznRequests, 1, 'Opening warmed AMZN must not repeat its initial load')
amznClient.clear()
for (const freshness of ['partial', 'stale', 'failed'] as const) {
  Object.assign(window.api, { amzn: async () => ({ data: emptyAmznPayload(), errors: [],
    meta: { source: 'AMZN fixture', freshness, fetchedAt: Date.now(), failureReason: 'Amazon reports unavailable' } }) })
  await assert.rejects(amznTask.run(amznClient), /Amazon reports unavailable/)
  if (freshness !== 'failed') assert(amznClient.getQueryData(['amzn']), 'Usable incomplete AMZN panels must remain cached')
  amznClient.clear()
}

let himsRequests = 0
let himsRequest: unknown
const { emptyHimsPayload } = await import('../electron/shared/hims.js')
Object.assign(window.api, { hims: async (request: unknown) => {
  himsRequests++
  himsRequest = request
  return ok(emptyHimsPayload(), 'HIMS fixture')
} })
const himsSettings = { hiddenTabs: ['hims'], favoriteTabs: [] } as unknown as import('../electron/shared/contract.js').AppSettings
const himsTask = buildTasks(undefined, himsSettings, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).find(task => task.tab === 'hims')!
assert(himsTask, 'Unvisited HIMS must load even when hidden and without holdings')
const himsClient = new QueryClient()
await himsTask.run(himsClient, 10)
assert.deepEqual(himsRequest, { background: true, backgroundOrder: 10 })
assert(himsClient.getQueryData(['hims']), 'Startup must populate the HIMS page query')
await warmQuery(himsClient, { queryKey: ['hims'], queryFn: () => window.api.hims({}), staleTime: 300_000 })
assert.equal(himsRequests, 1, 'Opening warmed HIMS must not repeat its initial load')
himsClient.clear()
for (const freshness of ['partial', 'stale', 'failed'] as const) {
  Object.assign(window.api, { hims: async () => ({ data: emptyHimsPayload(), errors: [],
    meta: { source: 'HIMS fixture', freshness, fetchedAt: Date.now(), failureReason: 'HIMS reports unavailable' } }) })
  await assert.rejects(himsTask.run(himsClient), /HIMS reports unavailable/)
  if (freshness !== 'failed') assert(himsClient.getQueryData(['hims']), 'Usable incomplete HIMS panels must remain cached')
  himsClient.clear()
}

// Real partial dependencies must not leave hidden intervals or target columns unwarmed.
const { defaultCardsPayload } = await import('../electron/shared/cards.js')
const { newsQuoteTickers } = await import('../src/api/initialContent.js')
const { upDownTargetBatches, upDownTargetsKey, useUpDownTargets } = await import('../src/api/upDownTargetsQueries.js')
assert.deepEqual(newsQuoteTickers([{ ticker: 'META, AMD' }, { ticker: 'NVDA, META' }, { ticker: 'OTHER' }] as NewsArticle[]), ['AMD', 'META', 'NVDA'])
const cardIntervals: string[] = []
Object.assign(window.api, {
  cards: async () => ok(defaultCardsPayload(), 'fixture'),
  cardsPerformance: async (request: import('../electron/shared/contract.js').CardsPerformanceRequest) => {
    assert(request.cards.every(card => card.symbols.length > 0), 'An empty portfolio card must not request market history')
    cardIntervals.push(request.interval)
    const result = ok({ interval: request.interval, results: {} }, 'fixture')
    return request.interval === '1d' ? { ...result, meta: { ...result.meta, freshness: 'partial', failureReason: 'Fixture intraday history unavailable' } } : result
  },
})
const emptyCardPortfolio = { ...portfolio.portfolios[0], id: 'empty-card-book', tickers: [], holdings: {} }
const dependencyTasks = buildTasks({ ...portfolio, portfolios: [...portfolio.portfolios, emptyCardPortfolio] }, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' },
  { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 })
const { recordStartupSnapshot } = await import('../src/api/startupHealth.js')
const { useDataHealth } = await import('../src/stores/dataHealth.js')
const newsResult = ok({ articles: [{ ticker: 'FIX', title: 'Fixture headline', category: 'portfolio', publishedAt: Date.now() }] }, 'fixture')
let newsFetches = 0
Object.assign(window.api, {
  newsPage: async () => { newsFetches++; return newsResult },
  quotes: async () => ({ ...ok({ macro: {}, holdings: {}, missing: ['FIX'] }, 'fixture'),
    meta: { ...newsResult.meta, freshness: 'partial', failureReason: 'Fixture quote unavailable' } }),
})
const newsClient = new QueryClient()
const newsTask = dependencyTasks.find(task => task.tab === 'news')!
const newsLiteTask = dependencyTasks.find(task => task.tab === 'news-lite')!
await Promise.all([
  newsTask.run(newsClient, 1, (key, result, error) => recordStartupSnapshot('news', key, result, error)),
  newsLiteTask.run(newsClient, 2, (key, result, error) => recordStartupSnapshot('news-lite', key, result, error)),
])
assert.equal(newsFetches, 1, 'News Lite must share the prepared feed request with News')
assert.equal(useDataHealth.getState().records['news-lite:News Feeds']?.freshness, 'fresh')
assert.equal(useDataHealth.getState().records['news:News Feeds']?.freshness, 'fresh')
assert.equal(useDataHealth.getState().records['news:Quotes']?.freshness, 'partial', 'News quote coverage remains visible in Settings')
newsClient.clear()
Object.assign(window.api, { newsPage: async () => ({ ...newsResult,
  meta: { ...newsResult.meta, freshness: 'partial', failureReason: 'Fixture article feed unavailable' } }) })
await assert.rejects(newsTask.run(newsClient), /Fixture article feed unavailable/, 'A missing article feed must still degrade startup')
newsClient.clear()
const cardClient = new QueryClient()
await assert.rejects(dependencyTasks.find(task => task.label === 'Card performance')!.run(cardClient), /Fixture intraday/)
assert.deepEqual(cardIntervals.sort(), ['1d', '1y', '30d'].sort(), 'A partial 1D card must not skip 30D and 1Y')
assert.equal(cardClient.getQueryCache().findAll({ queryKey: ['cardsPerformance'] }).length, 3)
cardClient.clear()
const targetRows = Array.from({ length: 121 }, (_, i) => ({ ticker: `FIX${i}`, name: 'Fixture', lastClose: 100,
  intervalReturn: 1, tradingDays: 1, daysUp: 1, daysDown: 0, flatDays: 0 }))
let activeTargets = 0
let peakTargets = 0
let targetReads = 0
Object.assign(window.api, {
  upDown: async (request: import('../electron/shared/contract.js').UpDownRequest) => ({ ...ok({ source: request.source,
    interval: request.interval, rows: targetRows, missing: ['MISSING'], asOf: '', dataSource: 'fixture', holdingsSource: '', forceTargets: false }, 'fixture'),
    meta: { source: 'fixture', fetchedAt: Date.now(), freshness: 'partial', failureReason: 'Fixture missing ticker' } }),
  upDownTargets: async (request: import('../electron/shared/contract.js').UpDownTargetsRequest) => {
    assert.equal(request.background, true)
    targetReads++
    activeTargets++
    peakTargets = Math.max(peakTargets, activeTargets)
    await new Promise(resolve => setTimeout(resolve, 5))
    activeTargets--
    return ok({ targets: Object.fromEntries(request.tickers.map(ticker => [ticker, 120])), resolved: request.tickers.length, available: request.tickers.length }, 'fixture')
  },
})
const targetClient = new QueryClient({ defaultOptions: { queries: { refetchOnMount: false, retry: false } } })
await assert.rejects(dependencyTasks.find(task => task.tab === 'up-down')!.run(targetClient, 4), /Fixture missing ticker/)
const targetBatches = upDownTargetBatches(targetRows)
assert.equal(targetReads, targetBatches.length, 'Targets must warm even if the base histories are partial')
assert(peakTargets <= 8, 'Startup target concurrency must remain bounded')
for (const batch of targetBatches) assert(targetClient.getQueryData(upDownTargetsKey(batch)))
function PreparedTargets() {
  const progress = useUpDownTargets(targetRows, false, 0)
  return createElement('span', null, `${progress.resolved}:${progress.available}:${progress.loading}`)
}
const targetHtml = renderToStaticMarkup(createElement(QueryClientProvider, { client: targetClient }, createElement(PreparedTargets)))
assert(targetHtml.includes('121:121:false'), 'First render must show all prepared target values')
assert.equal(targetReads, targetBatches.length, 'Opening Up/Down must not start target requests')
targetClient.clear()
console.log('Dependent startup checks passed: partial Cards warm all intervals, multi-ticker News requests split correctly, and Up/Down targets are prepared with bounded concurrency before first visit.')

// Every task must start while the slow first task is still pending. A failure
// must remain visible and must not stop other pages from finishing.
const parallelTasks = Array.from({ length: 12 }, (_, index) => index)
const started: number[] = []
const settled: Array<{ task: number; status: string }> = []
let releaseSlow!: () => void
let cancelledRun = false
const parallelRun = runWarmTasks(parallelTasks, {
  isCancelled: () => cancelledRun,
  onStart: (task) => { started.push(task) },
  onSettled: (task, result) => { settled.push({ task, status: result.status }) },
  run: async (task) => {
    if (task === 0) await new Promise<void>((resolve) => { releaseSlow = resolve })
    if (task === 1) throw new Error('Page unavailable')
  },
})
assert.deepEqual(started, parallelTasks)
await new Promise((resolve) => setTimeout(resolve, 0))
assert.equal(settled.length, 11)
assert.deepEqual(settled.find((entry) => entry.task === 1), { task: 1, status: 'rejected' })
releaseSlow()
await parallelRun
assert.equal(settled.length, 12)
cancelledRun = true
await runWarmTasks(parallelTasks, {
  isCancelled: () => cancelledRun,
  onStart: () => { throw new Error('Cancelled task started') },
  onSettled: () => { throw new Error('Cancelled task reported') },
  run: async () => { throw new Error('Cancelled task ran') },
})
let releaseCancelled!: () => void
cancelledRun = false
const cancellation = runWarmTasks([0], {
  isCancelled: () => cancelledRun,
  onStart: () => {},
  onSettled: () => { throw new Error('Unmounted startup reported progress') },
  run: () => new Promise<void>((resolve) => { releaseCancelled = resolve }),
})
cancelledRun = true
releaseCancelled()
await cancellation
console.log('Parallel startup checks passed: all pages start, failures stay visible, slow pages do not block and cancellation suppresses progress.')

import { cache, TtlCache } from '../electron/services/cache.js'
import { yahoo } from '../electron/services/yahoo/client.js'
import { fetchSparkCloses } from '../electron/services/yahoo/spark.js'

// Entirely offline: measure provider calls without spending a real data allowance.
const local = new TtlCache()
let calls = 0
const loader = async () => { calls += 1; return 42 }
await Promise.all(Array.from({ length: 20 }, () => local.resolve('same', 1000, loader)))
assert.equal(calls, 1)
await local.resolve('same', 1000, loader)
assert.equal(calls, 1)
await local.resolve('same', 1000, loader, { force: true })
assert.equal(calls, 2)

let failures = 0
const fail = async () => { failures += 1; throw new Error('provider unavailable') }
await local.set('stale', 7, -1)
for (let index = 0; index < 5; index += 1) {
  const fallback = await local.resolveWithStaleFallback('stale', 1000, fail, { force: true })
  assert.equal(fallback.value, 7)
  assert.equal(fallback.stale, true)
}
assert.equal(failures, 1)
const realNow = Date.now
const afterCooldown = realNow() + 10_001
try {
  Date.now = () => afterCooldown
  await local.resolveWithStaleFallback('stale', 1000, fail)
  assert.equal(failures, 2)
} finally {
  Date.now = realNow
}
// An incomplete derived cache must expire in seconds, not its normal hours-long
// lifetime, while remaining immediately available to coalesce concurrent reads.
let derivedCalls = 0
await local.resolve('degraded-derived', 12 * 60 * 60_000, async () => {
  derivedCalls++
  observeSource({ fetchedAt: Date.now(), stale: false, fromCache: false, failures: ['HTTP 503'] })
  return { usable: true }
})
assert(await local.get('degraded-derived'), 'Partial content remains usable during the failure-coalescing window')
const afterDerivedCooldown = realNow() + 10_001
try {
  Date.now = () => afterDerivedCooldown
  assert.equal(await local.get('degraded-derived'), null, 'Incomplete cache must not suppress a recovery fetch for hours')
  assert(await local.get('degraded-derived', { allowStale: true }), 'Incomplete content remains available as a stale fallback')
  await local.resolve('degraded-derived', 12 * 60 * 60_000, async () => { derivedCalls++; return { usable: true } })
  assert.equal(derivedCalls, 2)
} finally { Date.now = realNow }
await local.delete('stale')
await assert.rejects(local.resolve('stale', 1000, fail), /provider unavailable/)
assert.equal(failures, 3)
await local.set('stale', 9, 1000)
assert.equal((await local.resolve('stale', 1000, loader)).value, 9)

const originalFetch = yahoo._fetch
const { defeatBeta } = await import('../electron/services/defeatbeta/client.js')
const originalPublishedRows = defeatBeta.rows
const batches: string[][] = []
Object.defineProperty(yahoo, '_fetch', { configurable: true, value: async (
  _url: string, params: { symbols: string },
) => {
  const symbols = params.symbols.split(',')
  batches.push(symbols)
  return Object.fromEntries(symbols.map((symbol) => [symbol, {
    symbol, timestamp: [1_700_000_000, 1_700_086_400], close: [100, 101],
  }]))
} })
try {
  cache.clear()
  defeatBeta.rows = async () => { throw new Error('Fixture publication unavailable') }
  await Promise.all([
    fetchSparkCloses(['AAPL', 'MSFT']),
    fetchSparkCloses(['MSFT', 'AAPL']),
  ])
  assert.equal(batches.length, 1)
  const overlap = await fetchSparkCloses(['MSFT', 'NVDA'])
  assert.deepEqual(batches[1], ['NVDA'])
  assert.deepEqual(overlap.missing, [])
  await fetchSparkCloses(['MSFT'])
  assert.equal(batches.length, 2)
  await fetchSparkCloses(['MSFT'], '1y', true)
  assert.equal(batches.length, 3)
  await fetchSparkCloses(['MSFT'], '1mo')
  assert.equal(batches.length, 4)
} finally {
  defeatBeta.rows = originalPublishedRows
  Object.defineProperty(yahoo, '_fetch', { configurable: true, value: originalFetch })
  cache.clear()
}
const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
try {
  // A stuck warm request releases the queue and leaves its key retryable on mount.
  let finishLate!: (value: string) => void
  await assert.rejects(warmQuery(client, {
    queryKey: ['stuck'], staleTime: Infinity,
    queryFn: () => new Promise<string>((resolve) => { finishLate = resolve }),
  }, 20), /timed out/)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(client.getQueryState(['stuck'])?.fetchStatus, 'idle')
  assert.equal(await warmQuery(client, {
    queryKey: ['next'], staleTime: Infinity, queryFn: async () => 'next loaded',
  }), 'next loaded')
  assert.equal(await client.fetchQuery({ queryKey: ['stuck'], queryFn: async () => 'recovered' }), 'recovered')
  finishLate('obsolete result')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(client.getQueryData(['stuck']), 'recovered')

  await assert.rejects(warmQuery(client, {
    queryKey: ['failed'], staleTime: Infinity,
    queryFn: async () => ({ data: [], meta: { freshness: 'failed' } }),
  }), /load failed/)
  assert.equal(client.getQueryState(['failed'])?.status, 'error')
  const stale = { data: [42], meta: { freshness: 'stale' } }
  assert.deepEqual(await warmQuery(client, {
    queryKey: ['fallback'], staleTime: Infinity, queryFn: async () => stale,
  }), stale)

  // Joining foreground work must have a deadline without cancelling that work.
  let finishForeground!: (value: number) => void
  const foreground = client.fetchQuery({
    queryKey: ['shared'], queryFn: () => new Promise<number>((resolve) => { finishForeground = resolve }),
  })
  await assert.rejects(warmQuery(client, {
    queryKey: ['shared'], staleTime: Infinity, queryFn: async () => 0,
  }, 20), /timed out/)
  assert.equal(client.getQueryState(['shared'])?.fetchStatus, 'fetching')
  finishForeground(42)
  assert.equal(await foreground, 42)

  // Constant foreground polling may delay warm-up, but cannot starve it forever.
  await Promise.race([
    waitForWarmSlot({
      isHidden: () => false, isForegroundFetching: () => true, isCancelled: () => false,
      foregroundGraceMs: 20, pollMs: 5,
    }),
    new Promise<never>((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Warm-up starved')), 500)
      timer.unref()
    }),
  ])
  let cancelled = false
  const hiddenWait = waitForWarmSlot({
    isHidden: () => true, isForegroundFetching: () => false, isCancelled: () => cancelled, pollMs: 5,
  })
  cancelled = true
  await hiddenWait
} finally {
  client.clear()
}
console.log('Loading checks passed: cache deduplication, stale fallback, warm-up deadlines, retry after failure, foreground isolation, bounded foreground wait and cancellation.')

// Exercise the real analytics hook and Metrics tab with cached history, then
// render again as initially missing quotes arrive and subsequently change.
const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
let historyCalls = 0
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: { api: { analytics: async () => { historyCalls += 1; throw new Error('Unexpected history request') } } },
})
const metricsClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
try {
  const { MetricsTab } = await import('../src/components/portfolio/MetricsTab.js')
  const positions = [{ ticker: 'AAPL', shares: 10 }]
  const history = ok<AnalyticsPayload>({
    metrics: { ...emptyRiskMetrics(), beta: 1.25 },
    exposure: computeExposure(1, {}),
    benchmarkSymbol: 'SPY', lookback: '1y', startDate: '2025-01-01', endDate: '2026-01-01',
    historyPoints: 252, includedTickers: ['AAPL'], excludedTickers: [], note: '', reason: '',
  })
  const key = reads.analytics(positions, 0, {}, 'SPY', '1y').queryKey
  metricsClient.setQueryData(key, history)
  const render = (currentValues: Record<string, number>, valuationComplete = true) => renderToStaticMarkup(
    createElement(QueryClientProvider, { client: metricsClient },
      createElement(MetricsTab, { positions, cashAmount: 0, currentValues, visible: true, valuationComplete })),
  )
  assert.match(render({}), /\$0\.00/)
  assert.match(render({ AAPL: 2000 }), /\$2,000\.00/)
  const updated = render({ AAPL: 2500 })
  assert.match(updated, /\$2,500\.00/)
  assert.match(updated, /1\.25x/)
  const incomplete = render({ AAPL: 2500 }, false)
  assert.match(incomplete, /market marks are incomplete/)
  assert.match(incomplete, /Known Invested Subtotal/)
  assert.doesNotMatch(incomplete, /1\.25x/)
  assert.doesNotMatch(incomplete, /100\.00%/)
  assert.equal(historyCalls, 0)
  assert.deepEqual(metricsClient.getQueryData(key), history)
  console.log('Metrics renderer smoke passed: exposure follows quote arrivals and updates without refetching or changing cached history.')
} finally {
  metricsClient.clear()
  if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor)
  else Reflect.deleteProperty(globalThis, 'window')
}

// Exercise the rendered quote header, rather than only the formatting functions.
const { ChartPanel } = await import('../src/components/dashboard/ChartPanel.js')
const quoteFixture = (unit: string): ChartPayload => ({
  symbol: 'FIXTURE', timeframe: '1 Day', interval: '1d', candles: [],
  stats: { symbol: 'FIXTURE', price: 123.45, absChange: -2.5, change: -1.98,
    open: 124, high: 125, low: 123, close: 123.45, volume: 100, currency: unit, longName: 'Fixture' },
  indicators: { ma200: [{ time: 1, value: 120 }], rsi: [], rsiMa: [] },
})
const quoteHeader = (unit: string) => renderToStaticMarkup(createElement(ChartPanel, {
  payload: quoteFixture(unit), symbol: 'FIXTURE', timeframe: '1 Day', loading: false, failed: false,
  indicators: { ma200: true, rsi: false, volume: false },
  onLoadSymbol: () => {}, onSetTimeframe: () => {}, onToggleIndicator: () => {},
  dashboardActions: { autoFollow: true, canExport: false, onToggleAutoFollow: () => {}, onExportOptions: () => {} },
}))
const euroHeader = quoteHeader('EUR')
assert.match(euroHeader, /123\.45 EUR/)
assert.match(euroHeader, /-2\.50 EUR/)
assert.match(euroHeader, /MA200 120\.00 EUR/)
assert.doesNotMatch(euroHeader, /\$/)
const penceHeader = quoteHeader('GBp')
assert.match(penceHeader, /123\.45 GBp/)
assert.match(penceHeader, /-2\.50 GBp/)
assert.doesNotMatch(penceHeader, /GBP|£|\$/)
assert.match(quoteHeader('USD'), /\$123\.45/)
assert.match(quoteHeader('USD'), /-\$2\.50/)

const { buildOptionRows, OptionsTable } = await import('../src/components/portfolio/OptionsTable.js')
const option: OptionPosition = { rowId: 'old-trade', ticker: 'AAPL', strategy: 'Buy Call', expiry: '2027-01-15',
  strike: 100, contracts: 1, premium: 2, status: 'Open', openDate: '2026-10-01',
  currentPrice: 0, volume: 0, openInterest: 0, impliedVolatility: 0 }
const optionBook: Portfolio = { id: 'fixture', name: 'Fixture', readOnly: true, tickers: [], holdings: {},
  options: [option], cashBalance: 0, marginDebt: 0, includeCashInWeight: false }
const optionRows = buildOptionRows([option], { 'old-trade': { currentPrice: 3.5, volume: 1, openInterest: 1,
  impliedVolatility: 0.2, asOf: Date.now() - 8 * 86400_000, source: 'Yahoo Finance last trade',
  markStale: true, markReason: 'Provider trade is older than seven days' } })
const optionMarkup = renderToStaticMarkup(createElement(OptionsTable, { portfolio: optionBook, rows: optionRows,
  expiries: {}, loading: false, onPatch: () => {}, onRemove: () => {} }))
for (const label of ['Last trade', '3.50', '(stale)', '192.0 hours old', 'Yahoo Finance last trade', 'Provider trade is older than seven days']) assert.ok(optionMarkup.includes(label), label)
assert.match(optionMarkup, /title="[^"]*192\.0 hours old/)
console.log('Native quote unit and stale option last-trade renderer checks passed: EUR, GBp, unchanged USD and dated mark provenance.')

const { NewsCard } = await import('../src/components/news/NewsCard.js')
const associatedStory: NewsArticle = { id: 'query-association', ticker: 'NVDA', title: 'Can Dell (DELL) sustain its growth?',
  source: 'Yahoo Finance', time: '', url: 'https://example.test/story', category: 'portfolio', publishedAt: Date.now(),
  score: null, signals: [], imageUrl: '', summary: '' }
const storyMarkup = renderToStaticMarkup(createElement(NewsCard, { article: associatedStory, price: 237.47,
  selected: false, onSelect: () => {}, onOpen: () => {}, showImages: false, now: Date.now() }))
assert.match(storyMarkup, /Related NVDA/)
assert.match(storyMarkup, /Yahoo associates this article with NVDA; the headline may concern another company/)
assert.match(storyMarkup, /Can Dell \(DELL\)/)
const { NewsTickerBadge } = await import('../src/components/news/NewsTickerBadge.js')
const feedBadge = renderToStaticMarkup(createElement(NewsTickerBadge, { ticker: 'SPY', category: 'macro' }))
assert.match(feedBadge, /Feed SPY/)
assert.match(feedBadge, /does not identify the article&#x27;s main company/)
const mentionBadge = renderToStaticMarkup(createElement(NewsTickerBadge, { ticker: 'SAP', price: 100, currency: 'EUR', category: 'other' }))
assert.match(mentionBadge, /Mentioned SAP/)
assert.match(mentionBadge, /100\.00 EUR/)
assert.doesNotMatch(mentionBadge, /\$/)
console.log('News attribution renderer checks passed: Yahoo association, macro feed and extracted mention remain distinct.')

const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
Object.defineProperty(globalThis, 'document', { configurable: true, value: { hidden: false, documentElement: { hasAttribute: () => false } } })
const cryptoClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
try {
  const { CryptoPage } = await import('../src/pages/CryptoPage.js')
  const cryptoSnapshot: CryptoPayload = { fetchedAt: '2026-10-08T07:50:45', quotes: {}, global: null, fearGreed: null, news: [], hyperliquid: null,
    heatmap: { tiles: [], coverage: { loaded: 0, total: 30 }, updatedAt: '2026-10-08T07:50:45' },
    progress: { heatmap: 'loaded', quotes: 'loaded', market: 'loaded', news: 'loaded', hyperliquid: 'loaded' } }
  const cryptoEnvelope = ok(cryptoSnapshot)
  cryptoClient.setQueryData(['crypto', 'hyperliquid-coingecko-v3'], { ...cryptoEnvelope, meta: { ...cryptoEnvelope.meta, fetchedAt: Date.now() - 180_000 } })
  const cryptoMarkup = renderToStaticMarkup(createElement(QueryClientProvider, { client: cryptoClient },
    createElement(CryptoPage, { onStatusChange: () => {} })))
  assert.doesNotMatch(cryptoMarkup, /crypto-notice|Snapshot updated at|stages ready/)
  assert.doesNotMatch(cryptoMarkup, /Snapshot expired/)
  assert.match(cryptoMarkup, /Snapshot coverage 0\/30 · Updated 07:50:45/)
  assert.doesNotMatch(cryptoMarkup, /[·|] (?:stale|fresh)\b|Spot: (?:stale|fresh)/)
  assert.doesNotMatch(cryptoMarkup, /Live data|Live coverage/)
  cryptoClient.setQueryData(['crypto', 'hyperliquid-coingecko-v3'], cryptoEnvelope)
  const freshCryptoMarkup = renderToStaticMarkup(createElement(QueryClientProvider, { client: cryptoClient },
    createElement(CryptoPage, { onStatusChange: () => {} })))
  assert.doesNotMatch(freshCryptoMarkup, /crypto-notice|Snapshot updated at|stages ready/)
  assert.match(freshCryptoMarkup, /Snapshot coverage 0\/30 · Updated 07:50:45/)
  assert.doesNotMatch(freshCryptoMarkup, /[·|] (?:stale|fresh)\b|Spot: (?:stale|fresh)/)
  console.log('Crypto renderer expiration checks passed: expired snapshots stop advertising live data or coverage, and labels carry no freshness notes.')
  const { BmnrPage } = await import('../src/pages/BmnrPage.js')
  const { emptyBmnrPayload, parseLiveTreasury } = await import('../electron/shared/bmnr.js')
  const bmnrSnapshot = emptyBmnrPayload('2026-10-08T07:51:55')
  bmnrSnapshot.live = parseLiveTreasury({ companies: [{ symbol: 'BMNR', total_holdings: 5000,
    percentage_of_total_supply: 0.01, total_current_value_usd: 17_500_000 }] }, bmnrSnapshot.fetchedAt)
  bmnrSnapshot.progress.treasury = 'loaded'
  bmnrSnapshot.market.ethPrice.value = 3500
  const bmnrEnvelope = ok(bmnrSnapshot)
  const { FRESHNESS } = await import('../electron/shared/freshness.js')
  cryptoClient.setQueryData(['bmnr'], { ...bmnrEnvelope, meta: { ...bmnrEnvelope.meta, fetchedAt: Date.now() - FRESHNESS.bmnr - 60_000 } })
  const bmnrMarkup = renderToStaticMarkup(createElement(QueryClientProvider, { client: cryptoClient },
    createElement(BmnrPage, { onStatusChange: () => {} })))
  assert.match(bmnrMarkup, /CoinGecko snapshot/)
  assert.match(bmnrMarkup, /Basis: market snapshot \+ SEC filed/)
  assert.match(bmnrMarkup, /<span>SEC filed/)
  assert.doesNotMatch(bmnrMarkup, /· stale|stale snapshot|· fresh/)
  assert.match(bmnrMarkup, /Market cap \(snapshot\)/)
  assert.doesNotMatch(bmnrMarkup, /Market snapshot expired; refresh to update/)
  assert.doesNotMatch(bmnrMarkup, /Live ETH|marked live|· live|Market cap \(live\)|Basis: live/)
  console.log('BMNR renderer expiration checks passed: aged market snapshots retain their distinct SEC filed basis.')
  const { MuPage } = await import('../src/pages/MuPage.js')
  const { emptyMuPayload } = await import('../electron/shared/mu.js')
  const cacheFailure = ok(emptyMuPayload())
  cacheFailure.meta.freshness = 'failed'
  cacheFailure.errors = [{ source: 'cache', reason: 'Micron document request failed: HTTP 403', operation: 'resolve' }]
  cryptoClient.setQueryData(['mu'], cacheFailure)
  const muMarkup = renderToStaticMarkup(createElement(QueryClientProvider, { client: cryptoClient },
    createElement(MuPage, { onStatusChange: () => {}, onNavigate: () => {} })))
  assert.match(muMarkup, /market data unavailable/)
  assert.doesNotMatch(muMarkup, /Micron document request failed|undefined:|null:/)
  console.log('Focus renderer checks passed: provider failures use existing empty panels without adding diagnostics rows.')
  const { useSignalsLatest } = await import('../src/api/signalsQueries.js')
  const { markReloadQuery } = await import('../src/api/pageProgress.js')
  const { signalsHealth } = await import('../src/api/signalsHealth.js')
  const { StatusBar } = await import('../src/components/chrome/StatusBar.js')
  const closedTime = Date.parse('2026-10-10T20:00:00Z')
  const incompleteSignals: SignalsPayload = { version: 5, session: '2026-10-09', marketOpen: false, candidates: [], results: [],
    source: 'Fixture', sourcedAt: '', startedAt: '', completedAt: '', sourceCandidateCount: 1,
    prefilteredCount: 1, confirmedCount: 0, errors: { AAPL: 'Historical feed incomplete' }, universeFromCache: true }
  const savedSignals = ok(incompleteSignals)
  const signalsFooter = renderToStaticMarkup(createElement(StatusBar, { sourcePath: '', panels: [{ label: 'Day Trading',
    envelope: signalsHealth(savedSignals, closedTime), loading: false, enabled: true }] }))
  assert.match(signalsFooter, /Current page data loaded/)
  assert.doesNotMatch(signalsFooter, /incomplete data/)
  assert.doesNotMatch(signalsFooter, /data: OK/)
  const requests: SignalsRequest[] = []
  const { api: fixtureApi } = await import('../src/api/client.js')
  const originalSignals = fixtureApi.signals
  fixtureApi.signals = async (request: SignalsRequest) => { requests.push(request); return savedSignals }
  try {
    cryptoClient.setQueryData(['signals'], savedSignals)
    function SignalsReloadFixture() { useSignalsLatest(); return null }
    renderToStaticMarkup(createElement(QueryClientProvider, { client: cryptoClient }, createElement(SignalsReloadFixture)))
    const query = cryptoClient.getQueryCache().find({ queryKey: ['signals'] })!
    const observer = new QueryObserver(cryptoClient, { ...query.options, queryKey: ['signals'], staleTime: Infinity })
    const unsubscribe = observer.subscribe(() => {})
    markReloadQuery(['signals'], true)
    try { await observer.refetch() } finally { markReloadQuery(['signals'], false); unsubscribe(); observer.destroy() }
    assert.equal(requests.length, 1, 'Explicit F5 must perform one scan without relying on the session timer')
    assert.deepEqual(requests[0], { forceMarketRefresh: true, forceUniverseRefresh: true })
    assert.doesNotMatch(renderToStaticMarkup(createElement(StatusBar, { sourcePath: '', panels: [{ label: 'Day Trading',
      envelope: signalsHealth(cryptoClient.getQueryData(['signals']), closedTime), loading: false, enabled: true }] })), /data: OK/)
  } finally {
    if (originalSignals) fixtureApi.signals = originalSignals
    else Reflect.deleteProperty(fixtureApi, 'signals')
  }
  console.log('Day Trading renderer reload checks passed: explicit F5 forces a scan and closed-session incomplete data stays degraded.')
} finally {
  cryptoClient.clear()
  if (documentDescriptor) Object.defineProperty(globalThis, 'document', documentDescriptor)
  else Reflect.deleteProperty(globalThis, 'document')
}
