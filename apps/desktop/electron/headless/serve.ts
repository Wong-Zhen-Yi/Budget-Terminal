/**
 * The services without Electron: `npm run serve`. See docs/architecture-headless.md.
 *
 * Services read their data paths when first imported, so the data session comes first and
 * everything else is imported after it.
 */
import { rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { assertPrivateBrowserStorage } from '../services/browserStorage.js'
import { acquireDataSession, configureDataPaths } from '../services/dataSession.js'

const DEFAULT_PORT = 4390
const USAGE = `Usage: npm run serve -- [--port <number>] [--allow-writes]

  --port <number>   Local port (default ${DEFAULT_PORT}; 0 picks a free one)
  --allow-writes    Let clients edit saved records (off by default)`

function options() {
  const { values } = parseArgs({ options: { port: { type: 'string' }, 'allow-writes': { type: 'boolean' }, help: { type: 'boolean' } } })
  if (values.help) { console.log(USAGE); process.exit(0) }
  const port = Number(values.port ?? process.env.BUDGET_TERMINAL_SERVE_PORT ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Choose a port between 0 and 65535.')
  return { port, allowWrites: values['allow-writes'] ?? false }
}

async function main() {
  const { port: requested, allowWrites } = options()
  configureDataPaths()
  const dataDirectory = process.env.BUDGET_TERMINAL_DATA_DIR ?? join(process.env.APPDATA!, 'BudgetTerminalElectron')
  assertPrivateBrowserStorage(dataDirectory, resolve(import.meta.dirname, '../..'))
  const runtimeFile = join(dataDirectory, '.headless', 'runtime.json')
  // Held until the process exits, so the desktop app and this host never write the same records.
  const releaseDataSession = acquireDataSession()
  process.once('exit', releaseDataSession)

  const [{ recoverSyncData }, { flushAutomaticBackup, withSavedDataLock }] = await Promise.all([
    import('../services/cloudSyncData.js'), import('../services/automaticBackup.js'),
  ])
  // A clear or restore that was interrupted must be undone before anything reads the records.
  await withSavedDataLock(recoverSyncData)
  const [{ startServiceCore }, { startHeadlessServer }, { preparePrivateDirectory, writeRuntimeDescriptor }, { HEADLESS_API_VERSION }] = await Promise.all([
    import('../services/core.js'), import('./server.js'), import('../services/localHttp.js'), import('../shared/contracts/index.js'),
  ])
  const core = startServiceCore()
  const server = await startHeadlessServer({ core, port: requested, allowWrites })
  await preparePrivateDirectory(dirname(runtimeFile))
  await writeRuntimeDescriptor(runtimeFile, { version: HEADLESS_API_VERSION, port: server.port, token: server.token, pid: process.pid })
  console.log(`Budget Terminal services are running at http://127.0.0.1:${server.port} (${allowWrites ? 'edits allowed' : 'read only'}).`)
  console.log(`The access token is in ${runtimeFile}`)

  let stopping = false
  const stop = async () => {
    // A second signal means the user does not want to wait for running calls.
    if (stopping) process.exit(1)
    stopping = true
    await rm(runtimeFile, { force: true })
    await server.stop()
    core.stop()
    await flushAutomaticBackup()
    const [{ cache }, { closeYahooWorker }, { closeQuantWorker }, { closeDefeatBetaDecoder }] = await Promise.all([
      import('../services/cache.js'), import('../services/yahoo/client.js'), import('../services/quantWorker.js'), import('../services/defeatbeta/decoder.js'),
    ])
    closeYahooWorker()
    closeQuantWorker()
    closeDefeatBetaDecoder()
    await cache.close()
    process.exit(0)
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => { stop().catch(error => { console.error('Shutdown failed:', error); process.exit(1) }) })
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
