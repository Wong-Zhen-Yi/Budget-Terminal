import { randomUUID } from 'node:crypto'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { BackupVersion } from '../shared/contract.js'
import { atomicSyncFile, cloudDataPath, type captureSavedData } from './cloudSyncData.js'

const directory = () => cloudDataPath('backup-history')
const file = (id: string) => join(directory(), id + '.json')
const pattern = /^(\d{13})-(\d+)-(\d+)-[a-f0-9-]{36}\.json$/

export async function listVersions(): Promise<BackupVersion[]> {
  try {
    const files = await readdir(directory(), { withFileTypes: true })
    return files.flatMap(entry => {
      const match = entry.isFile() && pattern.exec(entry.name)
      if (!match) return []
      const [, timestamp, books, notes] = match
      return [{ id: entry.name.slice(0, -5), savedAt: Number(timestamp), portfolios: Number(books), articles: Number(notes) }]
    }).sort((a, b) => b.savedAt - a.savedAt)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

// Only accept opaque IDs still present in our own directory, never renderer paths.
export async function versionPath(id: string) {
  const version = (await listVersions()).find(entry => entry.id === id)
  return version && { path: file(id), savedAt: version.savedAt }
}

export function retainedVersions(versions: BackupVersion[]) {
  const keep = new Set(versions.slice(0, 8).map(entry => entry.id))
  const days = new Set<number>()
  const weeks = new Set<number>()
  const months = new Set<number>()
  for (const { id, savedAt } of versions) {
    const date = new Date(savedAt)
    const day = Math.floor(savedAt / 86400000)
    const week = Math.floor((day + 3) / 7)
    const month = date.getUTCFullYear() * 12 + date.getUTCMonth()
    if (days.size < 7 && !days.has(day)) keep.add(id)
    if (weeks.size < 4 && !weeks.has(week)) keep.add(id)
    if (months.size < 6 && !months.has(month)) keep.add(id)
    days.add(day)
    weeks.add(week)
    months.add(month)
  }
  return keep
}

export async function archiveVersion(bundle: Awaited<ReturnType<typeof captureSavedData>>['data'] & { exportedAt: string }) {
  const data = bundle.userData
  if (!data || typeof data !== 'object' || !('portfolios' in data) || !data.portfolios || typeof data.portfolios !== 'object') {
    throw new Error('Backup history requires a portfolio library.')
  }
  const books = Object.keys(data.portfolios).length
  const id = [Date.parse(bundle.exportedAt), books, bundle.articles.articles.length, randomUUID()].join('-')
  await atomicSyncFile(file(id), bundle)
  const versions = await listVersions()
  const keep = retainedVersions(versions)
  await Promise.all(versions.filter(entry => !keep.has(entry.id)).map(entry => rm(file(entry.id), { force: true })))
}
