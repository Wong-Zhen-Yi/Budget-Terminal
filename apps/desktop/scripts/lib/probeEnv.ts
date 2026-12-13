import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'

export async function withTempAppData<T>(prefix: string, run: (scratch: string) => Promise<T>): Promise<T> {
  const scratch = await mkdtemp(join(tmpdir(), prefix))
  const prevAppData = process.env.APPDATA
  const prevLocalAppData = process.env.LOCALAPPDATA
  const prevDataDir = process.env.BUDGET_TERMINAL_DATA_DIR
  process.env.APPDATA = scratch
  process.env.LOCALAPPDATA = scratch
  process.env.BUDGET_TERMINAL_DATA_DIR = scratch
  try {
    return await run(scratch)
  } finally {
    if (prevAppData === undefined) delete process.env.APPDATA; else process.env.APPDATA = prevAppData
    if (prevLocalAppData === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = prevLocalAppData
    if (prevDataDir === undefined) delete process.env.BUDGET_TERMINAL_DATA_DIR; else process.env.BUDGET_TERMINAL_DATA_DIR = prevDataDir
    const location = relative(tmpdir(), scratch)
    assert(location && !location.startsWith('..') && resolve(tmpdir(), location) === scratch)
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
