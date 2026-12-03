/**
 * Local test backend for the CLI harness.
 *
 * Starts the app's real loopback bridge and MCP dispatcher in an isolated profile.
 * Only the portfolio read and portfolio edit routes reach a backend: the app's own
 * portfolio store, which writes under the temporary APPDATA. Every other route fails
 * closed, so no provider, browser, Electron window or real profile is touched.
 *
 * Usage (cwd apps/desktop): tsx portfolio_bridge.mts <repo> <read-only|writable>
 * The caller must point APPDATA, LOCALAPPDATA and BUDGET_TERMINAL_DATA_DIR at
 * temporary directories. Prints one READY line, then runs until stdin closes.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [repo, mode] = process.argv.slice(2)
if (!repo || (mode !== 'read-only' && mode !== 'writable')) {
  throw new Error('Usage: portfolio_bridge.mts <repo> <read-only|writable>')
}
for (const name of ['APPDATA', 'LOCALAPPDATA', 'BUDGET_TERMINAL_DATA_DIR']) {
  if (!process.env[name]) throw new Error(`${name} must point at a temporary directory.`)
}

const desktop = join(repo, 'apps', 'desktop')
const load = (path: string) => import(pathToFileURL(join(desktop, path)).href)

const { catalog } = await load('mcp/catalog.ts')
const { runtimePath } = await load('mcp/runtime.ts')
const { startBridge } = await load('electron/mcp/bridge.ts')
const { McpDispatcher } = await load('electron/mcp/dispatcher.ts')
const { ok } = await load('electron/shared/envelope.ts')
const store = await load('electron/services/portfolioStore.ts')

// Seed a synthetic portfolio through the store itself, before MCP is reachable.
const seeded = await store.readPortfolios()
const id: string = seeded.portfolios[0].id
await store.mutatePortfolios({ type: 'rename', id, name: 'Harness Fixture' })
await store.mutatePortfolios({ type: 'addPosition', portfolioId: id, ticker: 'SYNTH' })
await store.mutatePortfolios({ type: 'setPosition', portfolioId: id, ticker: 'SYNTH', shares: 10, avgPrice: 5 })
await store.mutatePortfolios({ type: 'setCash', portfolioId: id, cashBalance: 1000 })

const disabled = () => { throw new Error('Route disabled in the CLI harness fixture.') }
const routes = new Map<string, (request: unknown) => unknown>()
for (const entry of catalog as { operation: string }[]) routes.set(entry.operation, disabled)
routes.set('portfolio', async () => ok(await store.readPortfolios(), 'portfolio store'))
routes.set('mutatePortfolio', async (mutation: unknown) => ok(await store.mutatePortfolios(mutation), 'portfolio store'))

const descriptorPath: string = runtimePath()
const dispatcher = new McpDispatcher({
  routes,
  journalPath: join(process.env.BUDGET_TERMINAL_DATA_DIR!, '.mcp', 'write-journal.json'),
  policy: { readOnly: mode === 'read-only', requireApproval: false },
})
const bridge = await startBridge({ dispatcher, descriptorPath, onChanged: () => {} })
process.stdout.write(`READY ${JSON.stringify({ portfolioId: id, storePath: store.storePath(), descriptorPath })}\n`)

let stopping = false
const stop = async () => {
  if (stopping) return
  stopping = true
  await bridge.stop()
  process.exit(0)
}
process.stdin.on('end', stop)
process.stdin.on('close', stop)
process.stdin.resume()
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
