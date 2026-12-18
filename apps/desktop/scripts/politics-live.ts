import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Envelope, PoliticsPagePayload } from '../electron/shared/contract.js'

// Capitol Trades can return 429 to Node even when the desktop Chromium request succeeds.
export async function probePoliticsLive(): Promise<Envelope<PoliticsPagePayload>> {
  const temporary = await mkdtemp(join(tmpdir(), 'budget-terminal-politics-'))
  try {
    const electron = createRequire(import.meta.url)('electron') as string
    const env: NodeJS.ProcessEnv = {
      ...process.env, APPDATA: temporary, LOCALAPPDATA: temporary, BUDGET_TERMINAL_DATA_DIR: temporary,
    }
    delete env.ELECTRON_RUN_AS_NODE
    const helper = join(import.meta.dirname, 'probe-politics-electron.cjs')
    const { stdout } = await promisify(execFile)(electron, [helper], { env, timeout: 60_000 })
    process.stdout.write(stdout)
    return JSON.parse(await readFile(join(temporary, 'result.json'), 'utf8'))
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
