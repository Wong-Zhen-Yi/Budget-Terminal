/** The headless host: local-only access, the read-only default, real records, events and shutdown. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const directory = await mkdtemp(join(tmpdir(), 'budget-terminal-headless-'))
process.env.APPDATA = join(directory, 'roaming')
process.env.LOCALAPPDATA = join(directory, 'local')
process.env.BUDGET_TERMINAL_DATA_DIR = join(directory, 'roaming', 'BudgetTerminalElectron')
const dataDirectory = process.env.BUDGET_TERMINAL_DATA_DIR
const desktop = resolve(import.meta.dirname, '..')

const { startHeadlessServer } = await import('../electron/headless/server.js')
const { HEADLESS_SERVICE_OPERATIONS } = await import('../electron/shared/operationCatalog.js')
const { hasRequestSchema } = await import('../electron/services/operationRequests.js')
const { cache } = await import('../electron/services/cache.js')
const { closeYahooWorker } = await import('../electron/services/yahoo/client.js')
type ServiceEvent = import('../electron/shared/contracts/index.js').ServiceEvent
type HeadlessContract = import('../electron/shared/contracts/index.js').HeadlessContract
type HeadlessRuntime = import('../electron/shared/contracts/index.js').HeadlessRuntime
type SavedPortfolio = import('../electron/shared/contract.js').PortfolioPayload

interface Reply { status: number; body: any }
/** node:http rather than fetch, which will not send a chosen Host or Origin. */
function call(port: number, method: string, path: string, options: { token?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  return new Promise((done, reject) => {
    const request = httpRequest({ host: '127.0.0.1', port, method, path, agent: false,
      headers: { ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}), ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...options.headers },
    }, response => {
      let text = ''
      response.on('data', chunk => { text += chunk })
      response.on('end', () => done({ status: response.statusCode!, body: JSON.parse(text) }))
    })
    request.on('error', reject)
    request.end(options.body)
  })
}
async function waitFor<T>(what: string, check: () => T | undefined | Promise<T | undefined>, timeout = 20_000): Promise<T> {
  for (const until = Date.now() + timeout; Date.now() < until; await new Promise(done => setTimeout(done, 50))) {
    const value = await check()
    if (value !== undefined) return value
  }
  throw new Error(`Timed out waiting for ${what}`)
}
function events(port: number, token: string) {
  const received: ServiceEvent[] = []
  let open = false
  const request = httpRequest({ host: '127.0.0.1', port, path: '/v1/events', agent: false, headers: { Authorization: `Bearer ${token}` } }, response => {
    let buffer = ''
    response.on('data', chunk => {
      open = true
      buffer += chunk
      for (let end; (end = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(end + 2)) {
        const data = buffer.slice(0, end).split('\n').find(line => line.startsWith('data: '))
        if (data) received.push(JSON.parse(data.slice(6)))
      }
    })
    response.on('close', () => { open = false })
  })
  request.on('error', () => {})
  request.end()
  return { received, isOpen: () => open, close: () => request.destroy() }
}

try {
  // 1. Nothing the host loads may need Electron.
  const seen = new Set<string>()
  const pending = [join(desktop, 'electron/headless/serve.ts')]
  while (pending.length) {
    const file = pending.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    for (const [, type, , name] of source.matchAll(/^(?:import|export)\s+(type\s+)?([^'"]*?from\s+)?'([^']+)'/gm)) {
      if (type) continue
      assert.notEqual(name, 'electron', `${file} imports Electron`)
      if (name.startsWith('.') && name.endsWith('.js')) pending.push(join(dirname(file), name.replace(/\.js$/, '.ts')))
    }
    // serve.ts imports the rest only after it holds the data session.
    if (file.endsWith('serve.ts')) for (const [, name] of source.matchAll(/import\('(\.[^']+)\.js'\)/g)) pending.push(join(dirname(file), `${name}.ts`))
  }
  assert(seen.size > 100, 'The import walk must reach the services')

  // 2. Every operation offered can be validated, and Electron-only ones are not offered.
  for (const name of HEADLESS_SERVICE_OPERATIONS) assert(hasRequestSchema(name), `${name} has no request schema`)
  for (const name of ['appMetrics', 'marketApiKeys', 'mutateMarketApiKeys', 'browserStatus', 'browserResearch', 'configureCache'] as const) {
    assert(!HEADLESS_SERVICE_OPERATIONS.includes(name), `${name} needs the desktop app`)
  }

  // 3. The HTTP boundary, against a fake core.
  const invoked: Array<[string, unknown]> = []
  let publish!: (event: ServiceEvent) => void
  let unsubscribed = 0
  let release!: () => void
  const core = {
    invoke: async (operation: string, request: unknown) => {
      invoked.push([operation, request])
      if (operation === 'news') throw new Error('private provider detail')
      if (operation === 'targets') await new Promise<void>(done => { release = done })
      return { data: { sourcePath: '/home/someone/portfolio.json', automaticBackup: {}, operation }, meta: { source: 'fixture', freshness: 'fresh', fetchedAt: 1 }, errors: [] }
    },
    subscribe: (listener: (event: ServiceEvent) => void) => { publish = listener; return () => { unsubscribed++ } },
  } as unknown as Parameters<typeof startHeadlessServer>[0]['core']
  const server = await startHeadlessServer({ core })
  const { port, token } = server
  const quotes = { token, body: JSON.stringify({ holdings: ['AAPL'] }) }
  const status = async (...args: Parameters<typeof call>) => { const { status, body } = await call(...args); return [status, body.error?.code] }

  assert.deepEqual(await status(port, 'GET', '/v1/contract'), [401, 'UNAUTHORIZED'])
  assert.deepEqual(await status(port, 'GET', '/v1/contract', { token: token.replace(/./, '-') }), [401, 'UNAUTHORIZED'])
  assert.deepEqual(await status(port, 'GET', '/v1/contract', { token, headers: { Origin: 'http://127.0.0.1' } }), [403, 'FORBIDDEN'], 'Web pages must be refused')
  assert.deepEqual(await status(port, 'GET', '/v1/contract', { token, headers: { Host: `attacker.example:${port}` } }), [403, 'FORBIDDEN'], 'A rebound hostname must be refused')
  assert.deepEqual(await status(port, 'GET', '/v1/missing', { token }), [404, 'NOT_FOUND'])
  assert.deepEqual(await status(port, 'GET', '/v1/operations/quotes', { token }), [405, 'METHOD_NOT_ALLOWED'])
  for (const name of ['appMetrics', 'marketApiKeys', 'constructor', '__proto__']) {
    assert.deepEqual(await status(port, 'POST', `/v1/operations/${name}`, { token }), [404, 'NOT_FOUND'], name)
  }
  assert.deepEqual(await status(port, 'POST', '/v1/operations/quotes', { token, body: '{' }), [400, 'INVALID_REQUEST'])
  assert.deepEqual(await status(port, 'POST', '/v1/operations/quotes', { token, body: JSON.stringify({ holdings: 'AAPL' }) }), [400, 'INVALID_REQUEST'])
  assert.deepEqual(await status(port, 'POST', '/v1/operations/quotes', { ...quotes, headers: { 'Content-Type': 'text/plain' } }), [415, 'INVALID_REQUEST'])
  assert.deepEqual(await status(port, 'POST', '/v1/operations/quotes', { token, body: ' '.repeat(2 * 1024 * 1024 + 1) }), [413, 'TOO_LARGE'])
  assert.deepEqual(await status(port, 'POST', '/v1/operations/mutatePortfolio', { token, body: JSON.stringify({ type: 'setCash', portfolioId: 'p', cashBalance: 1 }) }), [403, 'READ_ONLY'])
  assert.equal(invoked.length, 0, 'Refused calls must never reach a service')

  const failure = await call(port, 'POST', '/v1/operations/news', { token, body: JSON.stringify({ tickers: ['AAPL'] }) })
  assert.equal(failure.status, 500)
  assert(!JSON.stringify(failure.body).includes('private'), 'Service errors must not reach the client')
  const answer = await call(port, 'POST', '/v1/operations/quotes', quotes)
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.body.data, { sourcePath: '', operation: 'quotes' }, 'Local paths must be removed')
  assert.deepEqual(invoked.at(-1), ['quotes', { holdings: ['AAPL'] }])
  await call(port, 'POST', '/v1/operations/portfolio', { token, body: JSON.stringify({ unexpected: true }) })
  assert.deepEqual(invoked.at(-1), ['portfolio', undefined])

  const contract = (await call(port, 'GET', '/v1/contract', { token })).body as HeadlessContract
  assert.equal(contract.readOnly, true)
  assert(contract.operations.some(entry => entry.name === 'quotes'))
  assert(!contract.operations.some(entry => entry.kind === 'mutation'), 'A read-only host must not offer edits')
  assert(contract.events.includes('portfolio.updated') && contract.events.includes('watchlist.updated'))

  const stream = events(port, token)
  await waitFor('the event stream', () => stream.isOpen() || undefined)
  publish({ type: 'cards.updated', sequence: 7, at: 1 })
  await waitFor('an event', () => stream.received.length || undefined)
  assert.deepEqual(stream.received, [{ type: 'cards.updated', sequence: 7, at: 1 }])

  // Stopping ends the streams and lets a running call finish.
  const slow = call(port, 'POST', '/v1/operations/targets', { token, body: JSON.stringify({ tickers: ['AAPL'] }) })
  await waitFor('the slow call', () => release)
  const stopped = server.stop()
  release()
  assert.equal((await slow).status, 200)
  await stopped
  await waitFor('the stream to end', () => stream.isOpen() ? undefined : true)
  assert.equal(unsubscribed, 1)
  await assert.rejects(call(port, 'GET', '/v1/contract', { token }), 'The port must be closed')

  const writable = await startHeadlessServer({ core, allowWrites: true })
  const edit = await call(writable.port, 'POST', '/v1/operations/mutatePortfolio', { token: writable.token, body: JSON.stringify({ type: 'setCash', portfolioId: 'p', cashBalance: 1 }) })
  assert.equal(edit.status, 200)
  assert.notEqual(writable.token, token, 'Every run must have a new token')
  await writable.stop()

  // 4. The real command, on real (fixture) records.
  await mkdir(dataDirectory, { recursive: true })
  const book = { order: ['portfolio_1'], mainId: 'portfolio_1', activeId: 'portfolio_1', portfolios: { portfolio_1: { id: 'portfolio_1', name: 'Fixture book', tickers: ['AAPL'], holdings: { AAPL: { shares: 3, avgCost: 100 } }, cashBalance: 250, marginDebt: 0, options: [] } } }
  const bookPath = join(dataDirectory, 'portfolio.json')
  await writeFile(bookPath, JSON.stringify(book))
  const serveEnv: NodeJS.ProcessEnv = { ...process.env }
  if (process.platform === 'win32') {
    // Another whoami first on PATH, as in Git Bash, must not stop the host from starting.
    const decoys = join(directory, 'decoys')
    await mkdir(decoys)
    await copyFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'hostname.exe'), join(decoys, 'whoami.exe'))
    const pathKey = Object.keys(serveEnv).find(key => key.toLowerCase() === 'path') ?? 'PATH'
    serveEnv[pathKey] = `${decoys};${serveEnv[pathKey] ?? ''}`
  }
  const serve = (...args: string[]) => {
    // Without the tsx command in between, stopping the child stops the host itself.
    const child = spawn(process.execPath, ['--import', 'tsx', join(desktop, 'electron/headless/serve.ts'), ...args], { cwd: desktop, env: serveEnv })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    const exit = new Promise<number | null>(done => child.on('close', done))
    return { child, exit, output: () => output }
  }
  const host = serve('--port', '0')
  const runtimePath = join(dataDirectory, '.headless', 'runtime.json')
  try {
    const runtime = await waitFor('the headless host', async () => {
      if (host.child.exitCode !== null) throw new Error(`The host stopped: ${host.output()}`)
      return existsSync(runtimePath) ? JSON.parse(await readFile(runtimePath, 'utf8')) as HeadlessRuntime : undefined
    })
    if (process.platform !== 'win32') {
      assert.equal((await stat(runtimePath)).mode & 0o777, 0o600)
      assert.equal((await stat(dirname(runtimePath))).mode & 0o777, 0o700)
    }
    await waitFor('the ready message', () => host.output().includes('read only') || undefined)
    assert(!host.output().includes(runtime.token), 'The token must not be printed')

    const saved = await call(runtime.port, 'POST', '/v1/operations/portfolio', { token: runtime.token })
    assert.equal(saved.status, 200)
    const payload = saved.body.data as SavedPortfolio
    assert.equal(payload.portfolios[0].name, 'Fixture book')
    assert.equal(payload.portfolios[0].cashBalance, 250)
    assert.equal(payload.sourcePath, '')

    // A second host, like the desktop app, cannot open the same records.
    const second = serve('--port', '0')
    assert.equal(await second.exit, 1)
    assert.match(second.output(), /already using this data folder/)
    assert(existsSync(runtimePath), 'A refused host must leave the running one alone')

    const live = events(runtime.port, runtime.token)
    await waitFor('the event stream', () => live.isOpen() || undefined)
    book.portfolios.portfolio_1.cashBalance = 900
    await writeFile(bookPath, JSON.stringify(book))
    await waitFor('portfolio.updated', () => live.received.find(event => event.type === 'portfolio.updated'))
    live.close()

    // Windows has no signals to send, so only its abrupt stop can be exercised here.
    host.child.kill('SIGTERM')
    const code = await host.exit
    if (process.platform !== 'win32') {
      assert.equal(code, 0, host.output())
      assert(!existsSync(runtimePath), 'The token file must be removed on exit')
    }
  } finally { host.child.kill('SIGKILL') }

  // With edits allowed, a change is saved to the same file and announced.
  if (process.platform !== 'win32') {
    const editor = serve('--port', '0', '--allow-writes')
    try {
      const runtime = await waitFor('the editing host', async () => existsSync(runtimePath) ? JSON.parse(await readFile(runtimePath, 'utf8')) as HeadlessRuntime : undefined)
      const live = events(runtime.port, runtime.token)
      await waitFor('the event stream', () => live.isOpen() || undefined)
      const send = (mutation: unknown) => call(runtime.port, 'POST', '/v1/operations/mutatePortfolio', { token: runtime.token, body: JSON.stringify(mutation) })
      assert.equal((await send({ type: 'rename', id: 'portfolio_1', name: 'Renamed book' })).status, 200)
      await waitFor('the rename event', () => live.received.find(event => event.type === 'portfolio.updated' && event.metadataOnly))
      assert(!live.received.some(event => event.type === 'watchlist.updated'), 'A rename must not announce a watchlist change')
      await send({ type: 'setChartsWatchlists', value: { watchlist: ['AAPL'], multiCustomSymbols: [], multiOrder: [] } })
      await waitFor('watchlist.updated', () => live.received.find(event => event.type === 'watchlist.updated'))
      live.close()
      assert.equal(JSON.parse(await readFile(bookPath, 'utf8')).portfolios.portfolio_1.name, 'Renamed book')
    } finally { editor.child.kill('SIGTERM'); await editor.exit }
  }

  console.log(`PASS: headless host without Electron (${seen.size} modules), token and local-only access, read-only default, request validation, error privacy, saved records, events, single owner and shutdown`)
} finally {
  closeYahooWorker()
  await cache.close()
  await rm(directory, { recursive: true, force: true })
}
