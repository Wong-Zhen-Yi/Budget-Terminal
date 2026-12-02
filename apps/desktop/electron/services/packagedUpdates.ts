// Updates for packaged builds (an installed .exe or an AppImage), which have no Git checkout or Node.js.
// Each build embeds its commit. A release pipeline publishes the newest main build to the rolling
// `latest-build` GitHub release with a manifest naming its commit and one package per platform; see
// docs/updates.md. This module has no Electron imports so probe-app-updates can drive it offline.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const UPDATE_REPOSITORY = 'Wong-Zhen-Yi/Budget-Terminal-2.0'
export const RELEASE_TAG = 'latest-build'
export const MANIFEST_NAME = 'budget-terminal-update.json'
const releaseBase = `https://github.com/${UPDATE_REPOSITORY}/releases/download/${RELEASE_TAG}/`
export const MANIFEST_URL = releaseBase + MANIFEST_NAME

const COMMIT = /^[a-f0-9]{40}$/
const SHA256 = /^[a-f0-9]{64}$/
const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_PACKAGE_BYTES = 2 * 1024 ** 3
const REQUEST_TIMEOUT_MS = 30_000
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000

/** nsis: a Windows installer that supports silent install. appimage: a Linux AppImage that replaces the running one. */
export type PackageKind = 'nsis' | 'appimage'
const KIND_PLATFORM: Record<PackageKind, NodeJS.Platform> = { nsis: 'win32', appimage: 'linux' }

export interface PackageAsset {
  name: string
  kind: PackageKind
  sha256: string
  size: number
}

export interface UpdateManifest {
  schema: 1
  commit: string
  publishedAt: string
  /** Keyed by `${process.platform}-${process.arch}`, such as win32-x64 or linux-x64. */
  assets: Record<string, PackageAsset>
}

export type PackagedCheck =
  | { status: 'current'; commit: string }
  | { status: 'ahead' | 'diverged'; commit: string }
  | { status: 'unsupported'; commit: string }
  | { status: 'available'; commit: string; asset: PackageAsset }

export type Fetcher = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>

export class PackagedUpdateError extends Error {}

export function platformKey(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
  return `${platform}-${arch}`
}

export function parseManifest(value: unknown): UpdateManifest {
  const fail = (reason: string): never => { throw new PackagedUpdateError(`The update manifest is invalid: ${reason}.`) }
  if (!value || typeof value !== 'object') fail('not an object')
  const manifest = value as Record<string, unknown>
  if (manifest.schema !== 1) fail('unsupported schema')
  if (typeof manifest.commit !== 'string' || !COMMIT.test(manifest.commit)) fail('commit')
  if (typeof manifest.publishedAt !== 'string' || Number.isNaN(Date.parse(manifest.publishedAt))) fail('publishedAt')
  if (!manifest.assets || typeof manifest.assets !== 'object' || Array.isArray(manifest.assets)) fail('assets')
  const assets: Record<string, PackageAsset> = {}
  for (const [key, raw] of Object.entries(manifest.assets as Record<string, unknown>)) {
    if (!/^[a-z0-9]+-[a-z0-9]+$/.test(key) || !raw || typeof raw !== 'object') fail(`asset ${key}`)
    const asset = raw as Record<string, unknown>
    const kind = asset.kind as PackageKind
    if (typeof asset.name !== 'string' || !ASSET_NAME.test(asset.name)) fail(`asset ${key} name`)
    if (!(kind in KIND_PLATFORM) || !key.startsWith(`${KIND_PLATFORM[kind]}-`)) fail(`asset ${key} kind`)
    if (typeof asset.sha256 !== 'string' || !SHA256.test(asset.sha256)) fail(`asset ${key} sha256`)
    if (typeof asset.size !== 'number' || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_PACKAGE_BYTES) fail(`asset ${key} size`)
    assets[key] = { name: asset.name as string, kind, sha256: asset.sha256 as string, size: asset.size as number }
  }
  return { schema: 1, commit: manifest.commit as string, publishedAt: manifest.publishedAt as string, assets }
}

const headers = { 'User-Agent': 'Budget-Terminal-Updater', Accept: 'application/json' }
const rateLimitMessage = 'GitHub has reached its update request rate limit. Try again later.'

async function fetchJson(fetcher: Fetcher, url: string, accept?: string): Promise<unknown> {
  const response = await fetcher(url, { headers: accept ? { ...headers, Accept: accept } : headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    .catch(() => { throw new PackagedUpdateError('Could not reach the Budget Terminal update source. Check your internet connection.') })
  if (response.status === 404) {
    throw new PackagedUpdateError(url === MANIFEST_URL
      ? 'No Budget Terminal build has been published yet.'
      : 'GitHub could not compare the installed and published revisions.')
  }
  if (response.status === 429) throw new PackagedUpdateError(rateLimitMessage)
  if (response.status === 403) {
    const rateLimited = response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after') ||
      /rate limit/i.test(await response.text().catch(() => ''))
    throw new PackagedUpdateError(rateLimited
      ? rateLimitMessage
      : 'GitHub denied the update request (HTTP 403). Try again later.')
  }
  if (!response.ok) throw new PackagedUpdateError(`The update source answered with HTTP ${response.status}. Try again later.`)
  return response.json().catch(() => { throw new PackagedUpdateError('The update source returned unreadable data.') })
}

/**
 * Compares this build with the published one. An unknown build commit counts as older, so a build made
 * without Git still finds its first update. Never offers a published commit that is behind this build.
 */
export async function checkPackagedUpdate({ currentCommit, platform = process.platform, arch = process.arch, fetcher = fetch }: {
  currentCommit: string | null
  platform?: NodeJS.Platform
  arch?: string
  fetcher?: Fetcher
}): Promise<PackagedCheck> {
  const manifest = parseManifest(await fetchJson(fetcher, MANIFEST_URL))
  const commit = manifest.commit
  if (commit === currentCommit) return { status: 'current', commit }
  if (currentCommit) {
    const comparison = await fetchJson(fetcher, `https://api.github.com/repos/${UPDATE_REPOSITORY}/compare/${currentCommit}...${commit}`, 'application/vnd.github+json')
    const relation = (comparison as { status?: unknown })?.status
    if (relation === 'identical') return { status: 'current', commit }
    if (relation === 'behind') return { status: 'ahead', commit }
    if (relation !== 'ahead') return { status: 'diverged', commit }
  }
  const asset = manifest.assets[platformKey(platform, arch)]
  return asset ? { status: 'available', commit, asset } : { status: 'unsupported', commit }
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

async function verified(file: string, asset: PackageAsset): Promise<boolean> {
  const info = await stat(file).catch(() => null)
  return Boolean(info?.isFile() && info.size === asset.size && await sha256File(file) === asset.sha256)
}

/**
 * Downloads the package for `commit` into `directory/<commit>/`, verifying its size and SHA-256, and removes
 * packages of older commits. Returns the verified file; a file that does not match is never kept.
 */
export async function downloadPackagedUpdate({ commit, asset, directory, fetcher = fetch }: {
  commit: string
  asset: PackageAsset
  directory: string
  fetcher?: Fetcher
}): Promise<string> {
  if (!COMMIT.test(commit) || !ASSET_NAME.test(asset.name)) throw new PackagedUpdateError('The update package is invalid.')
  const folder = join(directory, commit)
  const target = join(folder, asset.name)
  const cleanOldPackages = async () => {
    for (const entry of await readdir(directory).catch(() => [] as string[])) {
      if (entry !== commit && COMMIT.test(entry)) await rm(join(directory, entry), { recursive: true, force: true }).catch(() => {})
    }
  }
  if (await verified(target, asset)) {
    await cleanOldPackages()
    return target
  }
  await mkdir(folder, { recursive: true })
  const partial = `${target}.partial`
  try {
    const response = await fetcher(releaseBase + encodeURIComponent(asset.name), {
      headers: { ...headers, Accept: 'application/octet-stream' }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    }).catch(() => { throw new PackagedUpdateError('Could not download the update. Check your internet connection.') })
    if (!response.ok || !response.body) throw new PackagedUpdateError(`The update download answered with HTTP ${response.status}.`)
    let received = 0
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length
        callback(received > asset.size ? new PackagedUpdateError('The update download is larger than published.') : null, chunk)
      },
    })
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), limit, createWriteStream(partial, { mode: 0o600 }))
    if (!await verified(partial, asset)) throw new PackagedUpdateError('The downloaded update did not match its published checksum, so it was discarded.')
    await rename(partial, target)
    await cleanOldPackages()
    return target
  } catch (error) {
    await rm(partial, { force: true })
    if (error instanceof PackagedUpdateError) throw error
    throw new PackagedUpdateError('The update download did not finish. It will be retried.')
  }
}

export type InstallPlan =
  | { type: 'run'; command: string; args: string[] }
  | { type: 'replace'; from: string; to: string }

/** How a verified package installs on this platform, or why it cannot. */
export function installPlan({ kind, file, platform = process.platform, appImage }: {
  kind: PackageKind
  file: string
  platform?: NodeJS.Platform
  /** process.env.APPIMAGE: the AppImage file this process runs from. */
  appImage?: string
}): InstallPlan {
  if (KIND_PLATFORM[kind] !== platform) throw new PackagedUpdateError('This update package is for another operating system.')
  // Silent install, then start the installed app (electron-builder NSIS options).
  if (kind === 'nsis') return { type: 'run', command: file, args: ['/S', '--updated', '--force-run'] }
  if (!appImage) throw new PackagedUpdateError('Budget Terminal is not running from an AppImage, so it cannot replace itself.')
  return { type: 'replace', from: file, to: appImage }
}
