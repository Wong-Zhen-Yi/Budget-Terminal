import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/** Resumable downloads for the local model runtime. A stopped transfer keeps its partial file and continues from there. */

const HOSTS = new Set(['github.com', 'huggingface.co', 'archive.ubuntu.com', 'ports.ubuntu.com', 'download.visualstudio.microsoft.com'])
const HOST_SUFFIXES = ['.githubusercontent.com', '.huggingface.co', '.hf.co']
const MAX_REDIRECTS = 6
const SPARE_BYTES = 2 ** 30

export interface DownloadFile { url: string; dest: string; bytes?: number; sha256?: string }
export interface DownloadOptions { signal: AbortSignal; partials: string; onProgress?: (done: number) => void; fetchImpl?: typeof fetch; freeBytes?: (directory: string) => Promise<number> }

export function allowedDownloadHost(value: string): boolean {
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase()
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && (HOSTS.has(host) || HOST_SUFFIXES.some(suffix => host.endsWith(suffix)))
  } catch { return false }
}

export function partialPath(partials: string, url: string): string {
  return path.join(partials, `${createHash('sha256').update(url).digest('hex').slice(0, 32)}.part`)
}

const size = (file: string) => stat(file).then(info => info.isFile() ? info.size : 0, () => 0)

async function fileSha256(file: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file, { signal, highWaterMark: 1 << 20 })) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Follow redirects one hop at a time, so every hop stays on an allowed host and Hugging Face's checksum header is seen. */
async function open(url: string, offset: number, signal: AbortSignal, fetchImpl: typeof fetch): Promise<{ response: Response; sha256: string | null }> {
  let current = url
  let sha256: string | null = null
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allowedDownloadHost(current)) throw new Error('The download left its official site, so it was stopped.')
    const response = await fetchImpl(current, { signal, redirect: 'manual', headers: offset ? { range: `bytes=${offset}-` } : {} })
    const tag = /^"?([0-9a-f]{64})"?$/.exec(response.headers.get('x-linked-etag') ?? '')
    if (tag && new URL(current).hostname === 'huggingface.co') sha256 = tag[1]
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || !location) return { response, sha256 }
    await response.body?.cancel().catch(() => undefined)
    current = new URL(location, current).href
  }
  throw new Error('The download redirected too many times.')
}

/** Download one file, or return at once when it is already complete. */
export async function downloadFile(file: DownloadFile, options: DownloadOptions): Promise<void> {
  const { signal, partials, onProgress = () => {}, fetchImpl = globalThis.fetch } = options
  const existing = await size(file.dest)
  if (existing && (!file.bytes || existing === file.bytes) && (!file.sha256 || await fileSha256(file.dest, signal) === file.sha256)) { onProgress(existing); return }
  await mkdir(partials, { recursive: true })
  await mkdir(path.dirname(file.dest), { recursive: true })
  const partial = partialPath(partials, file.url)
  let offset = await size(partial)
  const opened = await open(file.url, offset, signal, fetchImpl)
  const { response } = opened
  if (response.status === 416 && offset) {
    await response.body?.cancel().catch(() => undefined)
    // The partial already holds every byte, or belongs to a replaced file. The checks below decide.
    const total = Number(/\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1])
    if (total !== offset) { await rm(partial, { force: true }); return downloadFile(file, options) }
  } else {
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(response.status === 401 || response.status === 403 ? 'This download needs permission from its publisher.' : `The download failed (HTTP ${response.status}).`)
    }
    if (response.status !== 206) offset = 0
    const length = Number(response.headers.get('content-length'))
    const total = length > 0 ? offset + length : file.bytes ?? 0
    const free = await (options.freeBytes ?? (async directory => { const info = await statfs(directory); return info.bavail * info.bsize }))(partials)
    if (total && free < total - offset + SPARE_BYTES) {
      await response.body.cancel().catch(() => undefined)
      throw new Error(`Not enough disk space. This download needs ${((total - offset + SPARE_BYTES) / 2 ** 30).toFixed(1)} GB free.`)
    }
    let done = offset
    onProgress(done)
    const counter = new Transform({ transform(chunk: Buffer, _encoding, callback) { done += chunk.length; onProgress(done); callback(null, chunk) } })
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>), counter, createWriteStream(partial, { flags: offset ? 'a' : 'w' }), { signal })
    if (total && done !== total) throw new Error('The download stopped early. Try again to continue it.')
  }
  const expected = file.sha256 ?? opened.sha256
  if (expected && await fileSha256(partial, signal) !== expected) {
    await rm(partial, { force: true })
    throw new Error('The downloaded file did not match its checksum, so it was deleted. Try again.')
  }
  await rename(partial, file.dest)
}
