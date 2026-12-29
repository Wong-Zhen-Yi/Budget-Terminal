import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceOperationName } from '../electron/shared/operationCatalog.js'

const directory = await mkdtemp(join(tmpdir(), 'budget-terminal-ops-'))
process.env.APPDATA = join(directory, 'roaming')
process.env.LOCALAPPDATA = join(directory, 'local')
process.env.BUDGET_TERMINAL_DATA_DIR = join(directory, 'roaming', 'BudgetTerminalElectron')

const { CHANNELS } = await import('../electron/shared/contract.js')
const {
  CHANNEL_TO_OPERATION,
  EVENT_SUBSCRIPTIONS,
  FORCE_RELOAD_OPERATIONS,
  MCP_SERVICE_OPERATIONS,
  MOBILE_SERVICE_OPERATIONS,
  OPERATION_CHANNELS,
  SAVED_DATA_MUTATION_DOMAINS,
  SERVICE_OPERATION_NAMES,
  SHELL_INVOKE_CHANNELS,
} = await import('../electron/shared/operationCatalog.js')
const { createApi } = await import('../electron/shared/createApi.js')
const { ok, failed } = await import('../electron/shared/envelope.js')
const { createMainDispatcher } = await import('../electron/services/dispatcher.js')
const { createServiceRoutes } = await import('../electron/mcp/routes.js')
const { createMobileRoutes } = await import('../electron/services/mobileRoutes.js')
const { MobileDownload, MobileRequestError } = await import('../electron/services/mobileHttp.js')
const { OperationRequestError, parseDesktopOperationRequest } = await import('../electron/services/operationRequests.js')
const { readDesktopEnv } = await import('../electron/services/env.js')
const { observeSource } = await import('../electron/services/sourceHealth.js')
const { mcpExecution } = await import('../electron/services/mcpContext.js')
const { operations } = await import('../mcp/operations.js')
const { featureOperations } = await import('../mcp/features.js')
const { default: schemas } = await import('../mcp/schemas.json')
const { cache } = await import('../electron/services/cache.js')

function resolveRef(schema: Record<string, unknown>, root: Record<string, unknown>): Record<string, unknown> {
  let node = schema
  const definitions = root.definitions as Record<string, Record<string, unknown>> | undefined
  for (let hops = 0; hops < 8 && typeof node.$ref === 'string' && node.$ref.startsWith('#/definitions/'); hops++) {
    const key = decodeURIComponent(node.$ref.slice('#/definitions/'.length))
    const next = definitions?.[key]
    if (!next) break
    node = next
  }
  return node
}

try {
  // 1. Catalog uniqueness and parity across CHANNELS, MCP, and schemas.json.
  assert.equal(CHANNEL_TO_OPERATION.size, SERVICE_OPERATION_NAMES.length, 'Every service operation must map to a unique IPC channel')
  const knownChannels = new Set<string>(Object.values(CHANNELS))
  for (const name of SERVICE_OPERATION_NAMES) {
    assert(knownChannels.has(OPERATION_CHANNELS[name]), `Operation ${name} channel must exist in CHANNELS`)
  }

  const expectedMcpServices = Object.keys(operations)
    .filter(name => !featureOperations.has(name) && name !== 'screenshot')
    .sort()
  assert.deepEqual([...MCP_SERVICE_OPERATIONS].sort(), expectedMcpServices, 'Catalog MCP eligibility must match mcp/operations.ts exactly')

  // Every operation whose request schema accepts `force` must be marked forceReload, and none without `force` may be marked.
  const schemaForceOps = new Set<string>()
  for (const name of MCP_SERVICE_OPERATIONS) {
    const root = schemas[name as keyof typeof schemas] as unknown as Record<string, unknown>
    const node = resolveRef(root, root)
    const properties = node.properties as Record<string, unknown> | undefined
    if (properties && 'force' in properties) schemaForceOps.add(name)
  }
  const missingForceReload = [...schemaForceOps].filter(name => !FORCE_RELOAD_OPERATIONS.has(name))
  const invalidForceReload = [...FORCE_RELOAD_OPERATIONS].filter(name => !schemaForceOps.has(name))
  assert.deepEqual(missingForceReload, [], `force-capable operations missing from FORCE_RELOAD_OPERATIONS: ${missingForceReload.join(', ')}`)
  assert.deepEqual(invalidForceReload, [], `FORCE_RELOAD_OPERATIONS entries without force field: ${invalidForceReload.join(', ')}`)
  for (const fixed of ['chartsCompare', 'chartsRelationship', 'newsTickerSearch', 'newsArticle', 'momentum', 'analytics', 'etfArbitrage', 'upDownTargets', 'backtest', 'quantPair']) {
    assert(FORCE_RELOAD_OPERATIONS.has(fixed), `Previously missed reload read ${fixed} must be enabled`)
  }
  assert(!FORCE_RELOAD_OPERATIONS.has('discovery'), 'discovery has no force parameter and must not inject force: true')

  // 2. Declarative createApi bridge check.
  const invokes: Array<{ channel: string; args: unknown[] }> = []
  const listeners = new Map<string, (payload?: unknown) => void>()
  const bridge = createApi(
    async <T>(channel: string, ...args: unknown[]) => {
      invokes.push({ channel, args })
      return undefined as T
    },
    <Payload>(channel: string, listener: (payload?: Payload) => void) => {
      listeners.set(channel, listener as (payload?: unknown) => void)
      return () => { listeners.delete(channel) }
    },
    'linux',
  )
  assert.equal(bridge.platform, 'linux')
  for (const name of SERVICE_OPERATION_NAMES) assert.equal(typeof bridge[name], 'function', `createApi missing service method ${name}`)
  for (const name of Object.keys(SHELL_INVOKE_CHANNELS)) assert.equal(typeof bridge[name as keyof typeof bridge], 'function', `createApi missing shell method ${name}`)
  for (const name of Object.keys(EVENT_SUBSCRIPTIONS)) assert.equal(typeof bridge[name as keyof typeof bridge], 'function', `createApi missing subscription ${name}`)
  await bridge.portfolio()
  await bridge.mutatePortfolio({ type: 'setCash', portfolioId: 'p1', cashBalance: 50 })
  await bridge.saveText('report.txt', 'hello')
  assert.deepEqual(invokes, [
    { channel: CHANNELS.portfolio, args: [] },
    { channel: CHANNELS.portfolioMutate, args: [{ type: 'setCash', portfolioId: 'p1', cashBalance: 50 }] },
    { channel: CHANNELS.saveText, args: ['report.txt', 'hello'] },
  ])
  const updates: unknown[] = []
  const off = bridge.onSavedDataChanged(event => updates.push(event))
  listeners.get(CHANNELS.savedDataChanged)?.(undefined)
  listeners.get(CHANNELS.savedDataChanged)?.({ domains: ['portfolio'] })
  assert.deepEqual(updates, [{ domains: ['portfolio'] }])
  off()
  let flushed = false
  bridge.onCacheFlush(async () => { flushed = true })
  listeners.get(CHANNELS.flushRendererCache)?.()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(flushed, true)
  assert.equal(invokes.at(-1)?.channel, CHANNELS.rendererCacheFlushed)

  // 3. Main-process dispatch seam: uniform withSourceEnvelope (including the 5 formerly bypassed handlers).
  const formerlyBypassed: ServiceOperationName[] = ['bitcoin', 'eth', 'memoryPrices', 'defeatbetaTerminal', 'polymarket']
  const olderStamp = Date.now() - 120_000
  const envelopeDispatcher = createMainDispatcher({
    handlers: Object.fromEntries(formerlyBypassed.map(op => [op, async () => {
      observeSource({ fetchedAt: olderStamp, stale: true, fromCache: true, failures: [`${op} upstream stale`] })
      return ok({ op }, `${op} source`)
    }])),
  })
  for (const op of formerlyBypassed) {
    const result = await envelopeDispatcher.invoke(op, {}) as { meta: { freshness: string; fetchedAt: number; failureReason?: string }; errors: Array<{ reason: string }> }
    assert.equal(result.meta.freshness, 'stale', `${op} must receive withSourceEnvelope stale propagation`)
    assert.equal(result.meta.fetchedAt, olderStamp, `${op} must propagate earliest dependency fetchedAt`)
    assert.match(result.meta.failureReason ?? '', new RegExp(`${op} upstream stale`))
    assert(result.errors.some(error => error.reason === `${op} upstream stale`))
  }

  // 4. Coalescing, ownScanInMcp, mutations, saved-data broadcasts, Finnhub credential hook, injected appMetrics.
  let releaseQuotes!: () => void
  let quoteCalls = 0
  let quantCalls = 0
  let finnhubChangedCalls = 0
  const broadcasts: Array<{ domains: string[]; portfolioMetadataOnly?: boolean }> = []
  const dispatch = createMainDispatcher({
    readAppMetrics: () => ok({ memory: [{ at: 1, mainMiB: 10, rendererMiB: 20, otherMiB: 5 }], backup: { state: 'available' } }, 'fixture metrics'),
    marketApiKeys: {
      read: async () => ok({ finnhub: { configured: false, label: '', updatedAt: null } } as never, 'fixture keys'),
      mutate: async (request) => {
        const provider = (request as { provider?: string })?.provider
        return provider === 'bad'
          ? failed({} as never, 'rejected', 'fixture keys')
          : ok({ finnhub: { configured: true, label: 'ok', updatedAt: 1 } } as never, 'fixture keys')
      },
    },
    onSavedDataChanged: (domains, portfolioMetadataOnly) => { broadcasts.push({ domains, portfolioMetadataOnly }) },
    onFinnhubCredentialsChanged: () => { finnhubChangedCalls++ },
    handlers: {
      quotes: async () => {
        quoteCalls++
        await new Promise<void>(resolve => { releaseQuotes = resolve })
        return ok({ holdings: {}, macro: {}, missing: [] }, 'fixture')
      },
      quantScan: async () => {
        const call = ++quantCalls
        await new Promise(resolve => setTimeout(resolve, 15))
        return ok({ call }, 'fixture')
      },
      mutatePortfolio: async (mutation) => {
        const type = (mutation as { type?: string })?.type
        if (type === 'fail') return failed({}, 'boom', 'fixture')
        return ok({ mutated: type }, 'fixture')
      },
      mutateSettings: async () => ok({ settings: true }, 'fixture'),
    },
  })

  // Coalescing across background + foreground calls with identical key
  const q1 = dispatch.invoke('quotes', { holdings: ['AAPL'], background: true, backgroundOrder: 2 })
  const q2 = dispatch.invoke('quotes', { holdings: ['AAPL'] })
  assert.equal(quoteCalls, 1, 'Identical in-flight reads must coalesce across priority flags')
  releaseQuotes()
  const [r1, r2] = await Promise.all([q1, q2])
  assert.strictEqual(r1, r2, 'Coalesced reads must resolve to the same envelope instance')
  assert.equal(quoteCalls, 1)

  // ownScanInMcp bypasses coalescing during MCP execution, coalesces outside MCP
  const [d1, d2] = await Promise.all([dispatch.invoke('quantScan', {}), dispatch.invoke('quantScan', {})])
  assert.deepEqual(d1, d2)
  assert.equal(quantCalls, 1, 'Desktop quantScan calls should coalesce')
  const [m1, m2] = await mcpExecution.run({}, () => Promise.all([
    dispatch.invoke('quantScan', {}),
    dispatch.invoke('quantScan', {}),
  ]))
  assert.equal(quantCalls, 3, 'MCP quantScan calls must run independently without coalescing')
  assert.notDeepEqual(m1, m2)

  // Mutation broadcasts and failure suppression
  await dispatch.invoke('mutatePortfolio', { type: 'rename', id: 'p1', name: 'Renamed' })
  await dispatch.invoke('mutatePortfolio', { type: 'setCash', portfolioId: 'p1', cashBalance: 10 })
  await dispatch.invoke('mutatePortfolio', { type: 'fail' })
  await dispatch.invoke('mutateSettings', { type: 'setTime12h', value: true })
  assert.deepEqual(broadcasts, [
    { domains: ['portfolio', 'settings'], portfolioMetadataOnly: true },
    { domains: ['portfolio', 'settings'], portfolioMetadataOnly: false },
    { domains: ['settings'], portfolioMetadataOnly: false },
  ])
  assert.equal(Object.keys(SAVED_DATA_MUTATION_DOMAINS).length, 5)

  // Finnhub credential hook fires only for successful Finnhub mutations
  await dispatch.invoke('mutateMarketApiKeys', { provider: 'bad' })
  await dispatch.invoke('mutateMarketApiKeys', { provider: 'finnhub' })
  assert.equal(finnhubChangedCalls, 1)

  // Injected appMetrics works without Electron
  const metrics = await dispatch.invoke('appMetrics') as { data: { memory: Array<{ mainMiB: number }> } }
  assert.equal(metrics.data.memory[0].mainMiB, 10)

  // Desktop registration and MCP route adapter parity
  const registered = new Map<string, (request: unknown) => unknown>()
  for (const { spec, run } of dispatch.routes('desktop').values()) registered.set(spec.channel, run)
  assert.equal(registered.size, SERVICE_OPERATION_NAMES.length)
  const mcpRoutes = createServiceRoutes(undefined, dispatch)
  assert.equal(mcpRoutes.size, Object.keys(operations).length)

  // 5. Offline Mobile Routes Adapter (zero Electron, decoupled from MCP!)
  const received: Array<{ op: string; request: unknown }> = []
  let pdfRelease: (() => void) | undefined
  const mobileDispatcher = createMainDispatcher({
    handlers: {
      portfolio: async (request) => {
        received.push({ op: 'portfolio', request })
        return ok({ sourcePath: '/secret/home/portfolios.json', automaticBackup: { active: true }, portfolios: [] }, 'portfolio store')
      },
      quotes: async (request) => {
        received.push({ op: 'quotes', request })
        return ok({ holdings: {}, macro: {}, missing: [] }, 'quotes')
      },
      quantScan: async (request) => {
        received.push({ op: 'quantScan', request })
        return ok(null, 'quant')
      },
      mutatePortfolio: async (request) => {
        received.push({ op: 'mutatePortfolio', request })
        return ok({ sourcePath: '/secret/home/portfolios.json', portfolios: [] }, 'portfolio store')
      },
    },
    onSavedDataChanged: () => {},
  })
  assert.equal(mobileDispatcher.routes('mobile').size, MOBILE_SERVICE_OPERATIONS.length)

  const mobile = createMobileRoutes(
    async command => ({ configured: true, botUsername: command ? 'updated' : 'fixture', linked: true, mobileEnabled: true, message: 'ok' }) as never,
    {
      dispatcher: mobileDispatcher,
      readPageProgress: key => ok({ progressKey: key }, 'progress', { fetchedAt: 1_700_000_000_000 }),
      getHeatmapProgress: etf => ({ etf, progress: true }),
      verifyStoredData: async () => true,
      notificationsStatus: async () => ok({
        enabled: true, setupError: 'secret local path', storageError: 'SQLITE_CANTOPEN /Users/me/db',
        rules: [], history: [],
      } as never, 'notifications'),
      notificationsCommand: async command => ok({ handled: command.type } as never, 'notifications'),
      renderArticlePdf: async html => {
        await new Promise<void>(resolve => { pdfRelease = resolve })
        return Buffer.from(`%PDF:${html}`)
      },
      renderMobileArticleArchive: async articles => Buffer.from(`PK:${articles.length}`),
      readUserDataBackup: async () => Buffer.from('{"backup":true}'),
    },
  )

  // Parameterless route ignores args and redacts sourcePath + automaticBackup
  const mobilePortfolio = await mobile(CHANNELS.portfolio, [{ unexpected: true }]) as { data: Record<string, unknown> }
  assert.equal(mobilePortfolio.data.sourcePath, '')
  assert.equal('automaticBackup' in mobilePortfolio.data, false)
  assert.deepEqual(received[0], { op: 'portfolio', request: undefined })

  // Validated parameterized route forwards clamped background metadata and rejects invalid args
  await mobile(CHANNELS.quotes, [{ holdings: ['AAPL'], background: true, backgroundOrder: 7 }])
  assert.deepEqual(received[1], { op: 'quotes', request: { holdings: ['AAPL'], background: true, backgroundOrder: 7 } })
  await mobile(CHANNELS.quotes, [{ holdings: ['AAPL'], background: true, backgroundOrder: 5000 }])
  assert.deepEqual(received[2], { op: 'quotes', request: { holdings: ['AAPL'], background: true } })
  await assert.rejects(() => mobile(CHANNELS.quotes, [{ holdings: 'not-an-array' }]), (error: unknown) =>
    error instanceof MobileRequestError && error.status === 400)

  // quantScan null request normalizes to {}
  await mobile(CHANNELS.quantScan, [null])
  assert.deepEqual(received[3], { op: 'quantScan', request: {} })

  // Mutation channel resolves directly from catalog (no mutationChannels translation table)
  const mutated = await mobile(CHANNELS.portfolioMutate, [{ type: 'setCash', portfolioId: 'p1', cashBalance: 99 }]) as { data: Record<string, unknown> }
  assert.equal(mutated.data.sourcePath, '')
  assert.equal(received[4].op, 'mutatePortfolio')

  // Desktop-only and MCP-only operations are excluded with 404
  for (const blocked of [CHANNELS.appMetrics, CHANNELS.marketApiKeys, CHANNELS.browserStatus, CHANNELS.browserResearch, CHANNELS.apiUsage, CHANNELS.windowControl]) {
    await assert.rejects(() => mobile(blocked, []), (error: unknown) =>
      error instanceof MobileRequestError && error.status === 404)
  }

  // Progress, verify, notifications redaction, PDF export lock & limits, telegram, backup
  assert.deepEqual((await mobile(CHANNELS.pageProgress, ['k1']) as { data: { progressKey: string } }).data, { progressKey: 'k1' })
  assert.equal(await mobile(CHANNELS.pageProgress, ['']), null)
  const batch = await mobile('mobile:progress', [[{ key: 'k1' }, { key: 'k2' }]]) as Array<{ key: string; preview: { data: unknown } }>
  assert.deepEqual(batch.map(entry => [entry.key, entry.preview.data]), [['k1', { progressKey: 'k1' }], ['k2', { progressKey: 'k2' }]])
  assert.deepEqual(await mobile('mobile:progress', [[{ key: 'k1', since: 1_700_000_000_000 }]]), [], 'Unchanged previews are not sent again')
  assert.equal((await mobile('mobile:progress', [[{ key: 'k1', since: 1 }]]) as unknown[]).length, 1, 'Changed previews are sent')
  await assert.rejects(() => mobile('mobile:progress', [[{ key: '' }]]), (error: unknown) => error instanceof MobileRequestError && error.status === 400)
  assert.deepEqual(await mobile(CHANNELS.heatmapProgress, ['spy']), { etf: 'SPY', progress: true })
  assert.equal(await mobile(CHANNELS.heatmapProgress, ['x'.repeat(60)]), null)
  assert.equal((await mobile(CHANNELS.verifyStoredData, [{ kind: 'portfolio', expected: {} }]) as { data: boolean }).data, true)
  const notif = await mobile(CHANNELS.notificationsStatus, []) as { data: { setupError: string; storageError: string } }
  assert.equal(notif.data.setupError, '')
  assert.equal(notif.data.storageError, 'Notification storage is unavailable.')

  // PDF concurrency lock, 60-article cap, single PDF and archive downloads
  await assert.rejects(() => mobile(CHANNELS.exportArticlesPdf, [{
    all: true,
    articles: Array.from({ length: 61 }, (_, i) => ({ title: `A${i}`, html: '<p>x</p>' })),
  }]), (error: unknown) => error instanceof MobileRequestError && error.status === 413)
  const pdfPromise = mobile(CHANNELS.exportArticlesPdf, [{ all: false, articles: [{ title: 'Note', html: '<p>hi</p>' }] }])
  await new Promise(resolve => setTimeout(resolve, 10))
  await assert.rejects(() => mobile(CHANNELS.exportArticlesPdf, [{ all: false, articles: [{ title: 'Note', html: '<p>hi</p>' }] }]), (error: unknown) =>
    error instanceof MobileRequestError && error.status === 503)
  pdfRelease!()
  const singlePdf = await pdfPromise
  assert(singlePdf instanceof MobileDownload)
  assert.equal(singlePdf.contentType, 'application/pdf')
  const zip = await mobile(CHANNELS.exportArticlesPdf, [{ all: true, articles: [{ title: 'A', html: '<p>1</p>' }, { title: 'B', html: '<p>2</p>' }] }])
  assert(zip instanceof MobileDownload)
  assert.equal(zip.contentType, 'application/zip')

  assert.equal((await mobile('mobile:telegram', []) as { botUsername: string }).botUsername, 'fixture')
  assert.equal((await mobile('mobile:backup', []) as Buffer).toString('utf8'), '{"backup":true}')

  // 6. Desktop IPC request validation: undefined stripping, finite-number guard, and desktop-only routes.
  assert.deepEqual(
    parseDesktopOperationRequest('quotes', { holdings: ['AAPL'], force: undefined, background: true, backgroundOrder: 3 }),
    { holdings: ['AAPL'], background: true, backgroundOrder: 3 },
  )
  assert.throws(
    () => parseDesktopOperationRequest('mutatePortfolio', { type: 'setCash', portfolioId: 'p1', cashBalance: Number.NaN }),
    OperationRequestError,
    'Non-finite numbers must be rejected at the desktop IPC boundary',
  )
  assert.throws(
    () => parseDesktopOperationRequest('fx', 'not-an-object'),
    OperationRequestError,
    'Non-object payloads for object operations must be rejected',
  )
  assert.equal(parseDesktopOperationRequest('startupPriority', 4), 4)
  assert.equal(parseDesktopOperationRequest('startupPriority', null), null)
  assert.throws(() => parseDesktopOperationRequest('startupPriority', -1), OperationRequestError)
  assert.deepEqual(
    parseDesktopOperationRequest('mutateMarketApiKeys', { type: 'remove', provider: 'finnhub' }),
    { type: 'remove', provider: 'finnhub' },
  )
  assert.throws(() => parseDesktopOperationRequest('mutateMarketApiKeys', { type: 'remove', provider: 'unknown' }), OperationRequestError)
  assert.throws(() => parseDesktopOperationRequest('configureCache', { rendererMiB: 1, marketMiB: 256, assetsMiB: 64, retentionDays: 7 }), OperationRequestError)
  assert.equal(parseDesktopOperationRequest('pageProgress', 'read:key'), 'read:key')
  assert.throws(() => parseDesktopOperationRequest('pageProgress', ''), OperationRequestError)
  assert.equal(parseDesktopOperationRequest('heatmapProgress', 'SPY'), 'SPY')
  assert.throws(() => parseDesktopOperationRequest('heatmapProgress', 'x'.repeat(60)), OperationRequestError)

  // 7. Zod-backed local desktop env helper.
  const parsedEnv = readDesktopEnv({
    BUDGET_TERMINAL_DEMO_DIR: '/tmp/demo',
    BUDGET_TERMINAL_MOBILE_PREVIEW: '1',
    BUDGET_TERMINAL_SKIP_UPDATES: '0',
    BUDGET_TERMINAL_MOBILE_PORT: '18443',
  })
  assert.equal(parsedEnv.demoDir, '/tmp/demo')
  assert.equal(parsedEnv.mobilePreview, true)
  assert.equal(parsedEnv.skipUpdates, false)
  assert.equal(parsedEnv.mobilePort, 18443)
  assert.equal(readDesktopEnv({ BUDGET_TERMINAL_SKIP_UPDATES: '1', BUDGET_TERMINAL_MOBILE_PORT: '80' }).skipUpdates, true)
  assert.equal(readDesktopEnv({ BUDGET_TERMINAL_MOBILE_PORT: '80' }).mobilePort, undefined)

  console.log(`PASS: operation catalog (${SERVICE_OPERATION_NAMES.length} ops, ${FORCE_RELOAD_OPERATIONS.size} reload reads, ${MOBILE_SERVICE_OPERATIONS.length} mobile routes), createApi bridge, main-process dispatch seam, desktop IPC validation, source envelopes, and offline mobile routes`)
} finally {
  cache.close()
  await rm(directory, { recursive: true, force: true })
}
