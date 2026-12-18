import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import type { AutomaticBackupStatus, Envelope } from '../shared/contract.js'
import { describeError, err, partial } from '../shared/envelope.js'
import { archiveVersion } from './backupHistory.js'
import { captureSavedData, readLocalSyncData } from './cloudSyncData.js'

export const AUTOMATIC_BACKUP_FILENAME = 'budget-terminal-backup.json'
export const EXPORT_SAVED_DATA_TITLE = 'Export saved data'
export const IMPORT_SAVED_DATA_TITLE = 'Import saved data'

let downloads: string | undefined
let status: AutomaticBackupStatus | undefined
let queue: Promise<void> = Promise.resolve()
let pending = 0

/** The desktop supplies its actual Downloads folder; standalone probes opt in explicitly. */
export function configureAutomaticBackup(directory: string): void {
  downloads = directory
  status = { path: join(directory, AUTOMATIC_BACKUP_FILENAME) }
}

export function automaticBackupStatus(): AutomaticBackupStatus | undefined {
  return status ? { ...status } : undefined
}

function enqueue<T>(run: () => Promise<T>): Promise<T> {
  pending += 1
  const task = queue.then(run)
  queue = task.then(() => {}, () => {}).finally(() => { pending -= 1 })
  return task
}

/** Cloud snapshots share the edit queue; callers must not re-enter backup helpers. */
export const withSavedDataLock = enqueue

async function backupDocument(captured?: Awaited<ReturnType<typeof captureSavedData>>) {
  return {
    app: 'budget-terminal-electron',
    ...(captured ?? await captureSavedData()).data,
    exportedAt: new Date().toISOString(),
  }
}

export function readUserDataBackup() {
  return enqueue(() => backupDocument())
}

async function writeSnapshot(target: string, captured?: Awaited<ReturnType<typeof captureSavedData>>) {
  const directory = dirname(target)
  const temporary = join(directory, `.${basename(target)}.${process.pid}.tmp`)
  try {
    const bundle = await backupDocument(captured)
    await mkdir(directory, { recursive: true })
    await writeFile(temporary, JSON.stringify(bundle, null, 2), 'utf8')
    await rename(temporary, target)
    return bundle
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

async function save(captured?: Awaited<ReturnType<typeof captureSavedData>>): Promise<void> {
  if (!status) return
  try {
    const bundle = await writeSnapshot(status.path, captured)
    status = { path: status.path, savedAt: Date.now() }
    await archiveVersion(bundle)
  } catch (error) {
    status = { ...status, error: describeError(error) }
    throw error
  }
}

/** Manual exports share the queue so they cannot overwrite a newer automatic snapshot. */
export function writeUserDataBackup(target: string): Promise<void> {
  return enqueue(async () => {
    if (target === status?.path) await save()
    else await writeSnapshot(target)
  })
}

export function writeAutomaticBackup(): Promise<void> {
  return enqueue(save)
}

/** Preserve the last backup on launch, including when a local store has gone missing. */
export function initializeAutomaticBackup(): Promise<void> {
  return enqueue(async () => {
    if (!status) return
    try {
      const existing = JSON.parse(await readFile(status.path, 'utf8')) as { app?: string; version?: number; userData?: unknown }
      if (existing.app !== 'budget-terminal-electron' || existing.version !== 1 || !existing.userData) {
        throw new Error('The existing automatic backup is not a valid Budget Terminal backup.')
      }
      status = { path: status.path, savedAt: (await stat(status.path)).mtimeMs }
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        await save()
      } else {
        status = { ...status, error: describeError(error) }
        throw error
      }
    }
  })
}

/** Serialize edits and their complete snapshots, including multi-store import and clear. */
export function withAutomaticBackup<T>(run: () => Promise<Envelope<T>>): Promise<Envelope<T>> {
  return enqueue(async () => {
    const result = await run()
    if (result.errors.length) return result
    let timestampFailure = false
    let captured: Awaited<ReturnType<typeof captureSavedData>> | undefined
    try { captured = await captureSavedData(); await readLocalSyncData(captured) } catch { timestampFailure = true }
    try {
      if (downloads) await save(captured)
      return timestampFailure ? partial(result.data, [err('cloud sync', 'Saved locally, but the local edit timestamp could not be recorded.', 'timestamp')], result.meta.source,
        'Saved locally, but the local edit timestamp could not be recorded.') : result
    } catch (error) {
      const reason = `Saved locally, but the automatic backup could not be updated: ${describeError(error)}`
      return partial(result.data, [err('automatic backup', reason, 'backup')], result.meta.source, reason)
    }
  })
}

export function automaticBackupPending(): boolean {
  return pending > 0
}

export async function flushAutomaticBackup(): Promise<void> {
  let current: Promise<void>
  do {
    current = queue
    await current
  } while (current !== queue)
}
