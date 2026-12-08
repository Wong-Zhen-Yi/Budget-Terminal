import { spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { access, chmod, cp, mkdir, mkdtemp, rename, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { GpuCheck, GpuDevice } from './discreteGpu.js'
import { hasDiscreteGpu, isDiscreteGpu, listDisplayGpus } from './discreteGpu.js'
import { findOllama, launchOllamaServe, ollamaEndpoint, ollamaGpuUnreadable, ollamaNeedsGpu, ollamaNoModel, ollamaNotRunning } from './ollamaClient.js'
import type { LocalAgentSetupStatus } from '../shared/contract.js'

/**
 * Settings → Labs installs Ollama and downloads one local model without a terminal.
 * The bytes come from Ollama's own download host (or the GitHub release it redirects to).
 * Nothing is bundled, no installer script is piped into a shell, and the model name is fixed.
 */

export const LOCAL_AGENT_MODEL = 'qwen3:8b' as const
const MAX_DOWNLOAD_BYTES = 4 * 1024 * 1024 * 1024
const RELEASE_HOSTS = new Set([
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
])

export interface LocalAgentPackage { url: string; kind: 'archive' | 'zip' | 'installer'; label: string }

type DownloadFetch = (url: string, init: { signal: AbortSignal; redirect: 'follow' }) => Promise<{
  ok: boolean
  status: number
  url: string
  headers: { get(name: string): string | null }
  body: ReadableStream<Uint8Array> | null
}>

export interface LocalAgentSetupOptions {
  platform?: NodeJS.Platform
  arch?: string
  home?: string
  gpus?: () => Promise<GpuCheck>
  locate?: () => string | null
  endpoint?: () => URL
  ping?: (endpoint: URL, signal: AbortSignal) => Promise<boolean>
  tags?: (endpoint: URL, signal: AbortSignal) => Promise<string[]>
  download?: (url: string, dest: string, signal: AbortSignal, onProgress: (received: number, total: number | null) => void) => Promise<void>
  listArchive?: (archive: string, kind: 'archive' | 'zip') => Promise<string[]>
  extract?: (archive: string, dest: string, kind: 'archive' | 'zip', signal: AbortSignal) => Promise<void>
  verifyInstaller?: (file: string) => Promise<void>
  runInstaller?: (file: string, signal: AbortSignal) => Promise<void>
  startServer?: (binary: string, endpoint: URL) => void
  /** Downloads qwen3:8b from the loopback server. Tests substitute this so a probe never pulls a real model. */
  pullModel?: (endpoint: URL, signal: AbortSignal, onProgress: (text: string) => void) => Promise<void>
}

/** Official Ollama downloads, including the GitHub release redirect. Any other host is refused. */
export function isOfficialOllamaDownload(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return false
    const host = url.hostname.toLowerCase()
    if (host === 'ollama.com') return url.pathname.startsWith('/download/')
    if (host === 'github.com') return /^\/ollama\/ollama\/releases\/download\/[^/]+\/[^/]+$/.test(url.pathname)
    return RELEASE_HOSTS.has(host)
  } catch {
    return false
  }
}

/** Linux AMD cards need the extra ROCm archive. NVIDIA and Intel Arc use the main package. */
export function ollamaNeedsRocm(devices: readonly GpuDevice[]): boolean {
  return devices.some(device => isDiscreteGpu(device) && /radeon|\bamd\b/i.test(device.name))
}

/** The files Settings downloads for this computer. Null when the platform has no official build we can install. */
export function localAgentPackagePlan(platform: NodeJS.Platform, arch: string, amd: boolean): LocalAgentPackage[] | null {
  const cpu = arch === 'x64' ? 'amd64' : arch === 'arm64' ? 'arm64' : ''
  if (!cpu) return null
  if (platform === 'linux') {
    const plan: LocalAgentPackage[] = [{ url: `https://ollama.com/download/ollama-linux-${cpu}.tar.zst`, kind: 'archive', label: 'Ollama' }]
    if (amd) plan.push({ url: `https://ollama.com/download/ollama-linux-${cpu}-rocm.tar.zst`, kind: 'archive', label: 'AMD GPU support' })
    return plan
  }
  if (platform === 'win32') return [{ url: 'https://ollama.com/download/OllamaSetup.exe', kind: 'installer', label: 'Ollama' }]
  if (platform === 'darwin') return [{ url: 'https://ollama.com/download/Ollama-darwin.zip', kind: 'zip', label: 'Ollama' }]
  return null
}

/** Archive members we are willing to unpack. Anything else is refused before extract. */
export function ollamaArchiveEntryAllowed(name: string, kind: 'archive' | 'zip'): boolean {
  const cleaned = name.replace(/^\.\//, '').replace(/\/+$/, '').trim()
  if (!cleaned || cleaned.startsWith('/') || cleaned.includes('\\') || cleaned.includes('\0')) return false
  const parts = cleaned.split('/')
  if (parts.some(part => !part || part === '.' || part === '..')) return false
  if (kind === 'zip') return parts[0] === 'Ollama.app'
  return parts[0] === 'bin' || parts[0] === 'lib'
}

/** One line of Ollama's pull stream, shown while Download model is working. */
export function describeOllamaPull(event: { status?: string; completed?: number; total?: number }): string {
  if (event.total && event.total > 0 && event.completed != null) {
    const percent = Math.max(0, Math.min(100, Math.round((event.completed / event.total) * 100)))
    return `Downloading Qwen3 8B… ${percent}%`
  }
  if (/success/i.test(event.status ?? '')) return 'Qwen3 8B is on this computer.'
  const status = (event.status ?? '').replace(/[_-]+/g, ' ').trim()
  return status ? `Downloading Qwen3 8B… ${status.charAt(0).toUpperCase()}${status.slice(1)}` : 'Downloading Qwen3 8B…'
}

export function hasRecommendedModel(names: readonly string[]): boolean {
  return names.some(name => name === LOCAL_AGENT_MODEL || name.startsWith(`${LOCAL_AGENT_MODEL}-`))
}

export async function downloadOfficialFile(url: string, dest: string, signal: AbortSignal, onProgress: (received: number, total: number | null) => void, fetchImpl: DownloadFetch = globalThis.fetch): Promise<void> {
  if (!isOfficialOllamaDownload(url)) throw new Error('Ollama can only be downloaded from its official site.')
  const response = await fetchImpl(url, { signal, redirect: 'follow' })
  if (!isOfficialOllamaDownload(response.url)) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error('The download left the official Ollama site.')
  }
  if (!response.ok || !response.body) throw new Error(`The Ollama download failed (HTTP ${response.status}).`)
  const advertised = Number(response.headers.get('content-length'))
  const total = Number.isFinite(advertised) && advertised > 0 ? advertised : null
  if (total !== null && total > MAX_DOWNLOAD_BYTES) throw new Error('The Ollama download is larger than expected.')
  await mkdir(path.dirname(dest), { recursive: true })
  const partial = `${dest}.partial`
  let received = 0
  const stream = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>)
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length
      if (received > MAX_DOWNLOAD_BYTES) callback(new Error('The Ollama download is larger than expected.'))
      else { onProgress(received, total); callback(null, chunk) }
    },
  })
  try {
    await pipeline(stream, counter, createWriteStream(partial))
    await rename(partial, dest)
  } catch (error) {
    await rm(partial, { force: true }).catch(() => undefined)
    throw error
  }
}

function summarize(status: LocalAgentSetupStatus): string {
  if (!status.supported) return status.reason ?? 'Local agent setup is not available on this computer.'
  if (status.gpu === 'unreadable') return ollamaGpuUnreadable
  if (status.gpu === 'missing') return ollamaNeedsGpu
  if (status.phase === 'installing') return 'Installing Ollama on this computer.'
  if (status.phase === 'pulling') return 'Downloading Qwen3 8B onto this computer.'
  if (!status.installed) return 'Ollama is not installed.'
  if (!status.running) return 'Ollama is installed. Select Check again to start it.'
  if (!status.model) return 'Ollama is running. Select Download model to add Qwen3 8B.'
  return 'Ready. Qwen3 8B is on this computer. Select Use local model on the Agents page.'
}

function withSummary(status: Omit<LocalAgentSetupStatus, 'summary'> & { summary?: string }): LocalAgentSetupStatus {
  const next = { ...status, summary: '' }
  next.summary = summarize(next)
  return next
}

function abortError(): Error {
  const error = new Error('The download was cancelled.')
  error.name = 'AbortError'
  return error
}

function isAbort(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError'
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = () => { clearTimeout(timer); reject(abortError()) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function waitChild(child: ChildProcess, signal: AbortSignal, failure: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => { child.kill('SIGTERM') }
    if (signal.aborted) { stop(); reject(abortError()); return }
    signal.addEventListener('abort', stop, { once: true })
    child.once('error', error => { signal.removeEventListener('abort', stop); reject(error) })
    child.once('exit', code => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(abortError())
      else if (code === 0) resolve()
      else reject(new Error(failure))
    })
  })
}

function commandText(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => { out += chunk })
    child.once('error', reject)
    child.once('exit', code => code === 0 ? resolve(out) : reject(new Error(`${command} exited with code ${code ?? 'unknown'}.`)))
  })
}

async function defaultPing(endpoint: URL, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(new URL('/api/tags', endpoint), { signal: AbortSignal.any([signal, AbortSignal.timeout(700)]), redirect: 'error' })
    return response.ok
  } catch {
    return false
  }
}

async function defaultTags(endpoint: URL, signal: AbortSignal): Promise<string[]> {
  const response = await fetch(new URL('/api/tags', endpoint), { signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]), redirect: 'error' })
  if (!response.ok) throw new Error('Ollama did not list models.')
  const body = await response.json() as { models?: { name?: unknown }[] }
  return (body.models ?? []).flatMap(model => typeof model?.name === 'string' ? [model.name] : [])
}

async function defaultPull(endpoint: URL, signal: AbortSignal, onProgress: (text: string) => void): Promise<void> {
  const response = await fetch(new URL('/api/pull', endpoint), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: LOCAL_AGENT_MODEL, stream: true }),
    signal,
    redirect: 'error',
  })
  if (!response.ok || !response.body) throw new Error(`Ollama could not download the model (HTTP ${response.status}).`)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const apply = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let event: { status?: string; error?: string; completed?: number; total?: number }
    try { event = JSON.parse(trimmed) as { status?: string; error?: string; completed?: number; total?: number } }
    catch { throw new Error('Ollama sent an unreadable download update.') }
    if (event.error) throw new Error('Ollama could not download the model.')
    onProgress(describeOllamaPull(event))
  }
  for (;;) {
    const step = await reader.read()
    if (step.done) break
    buffer += decoder.decode(step.value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) apply(line)
  }
  if (buffer.trim()) apply(buffer)
}

async function placeLinux(unpacked: string, home: string): Promise<void> {
  const binary = path.join(unpacked, 'bin', 'ollama')
  await access(binary)
  const root = path.join(home, '.local')
  await mkdir(path.join(root, 'bin'), { recursive: true })
  await cp(binary, path.join(root, 'bin', 'ollama'))
  await chmod(path.join(root, 'bin', 'ollama'), 0o755)
  const lib = path.join(unpacked, 'lib', 'ollama')
  try {
    await access(lib)
    const dest = path.join(root, 'lib', 'ollama')
    await rm(dest, { recursive: true, force: true })
    await cp(lib, dest, { recursive: true })
  } catch { /* The binary can still start when this build ships its libraries inside itself. */ }
}

async function placeMac(unpacked: string, home: string): Promise<void> {
  const app = path.join(unpacked, 'Ollama.app')
  await access(app)
  const dest = path.join(home, 'Applications', 'Ollama.app')
  await mkdir(path.join(home, 'Applications'), { recursive: true })
  await rm(dest, { recursive: true, force: true })
  await cp(app, dest, { recursive: true })
  const binary = path.join(dest, 'Contents', 'Resources', 'ollama')
  await access(binary)
  const linkDir = path.join(home, '.local', 'bin')
  const link = path.join(linkDir, 'ollama')
  await mkdir(linkDir, { recursive: true })
  await rm(link, { force: true })
  await symlink(binary, link)
}

/** Reads and changes the local Ollama install for Settings → Labs. Each instance keeps its own job. */
export function createLocalAgentSetup(options: LocalAgentSetupOptions = {}) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const home = options.home ?? (platform === 'win32' ? process.env.USERPROFILE : process.env.HOME) ?? ''
  const gpus = options.gpus ?? (() => listDisplayGpus())
  const locate = options.locate ?? (() => findOllama())
  const endpoint = options.endpoint ?? (() => ollamaEndpoint())
  const ping = options.ping ?? defaultPing
  const tags = options.tags ?? defaultTags
  const download = options.download ?? ((url: string, dest: string, signal: AbortSignal, onProgress: (received: number, total: number | null) => void) => downloadOfficialFile(url, dest, signal, onProgress))
  const listArchive = options.listArchive ?? (async (archive: string, kind: 'archive' | 'zip') => {
    const text = kind === 'zip'
      ? await commandText('unzip', ['-Z1', archive])
      : await commandText('tar', ['--zstd', '-tf', archive])
    return text.split('\n').map(line => line.trim()).filter(Boolean)
  })
  const extract = options.extract ?? (async (archive: string, dest: string, kind: 'archive' | 'zip', signal: AbortSignal) => {
    await mkdir(dest, { recursive: true })
    const child = kind === 'zip'
      ? spawn('unzip', ['-q', archive, '-d', dest], { stdio: 'ignore' })
      : spawn('tar', ['--zstd', '--no-absolute-names', '-xf', archive, '-C', dest], { stdio: 'ignore' })
    await waitChild(child, signal, kind === 'zip'
      ? 'Ollama could not be unpacked.'
      : 'Ollama could not be unpacked. This computer needs the zstd package, then select Install Ollama again.')
  })
  const verifyInstaller = options.verifyInstaller ?? (async (file: string) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$s = Get-AuthenticodeSignature -FilePath $env:BT_OLLAMA_SETUP; if ($s.Status -ne 'Valid') { exit 1 }; if ($s.SignerCertificate.Subject -notmatch 'Ollama') { exit 2 }; exit 0"],
      { env: { ...process.env, BT_OLLAMA_SETUP: file }, windowsHide: true, stdio: 'ignore' })
    await waitChild(child, AbortSignal.timeout(60_000), 'The Ollama installer signature could not be verified, so it was not run.')
  })
  const runInstaller = options.runInstaller ?? (async (file: string, signal: AbortSignal) => {
    const child = spawn(file, ['/VERYSILENT', '/NORESTART', '/SUPPRESSMSGBOXES'], { windowsHide: true, stdio: 'ignore' })
    await waitChild(child, signal, 'The Ollama installer did not finish. Select Install Ollama to try again.')
  })
  const startServer = options.startServer ?? ((binary: string, target: URL) => launchOllamaServe(binary, target))
  const pullModel = options.pullModel ?? defaultPull
  let failure = ''
  let pending = false
  let settled: (() => void) | null = null
  let job: { phase: 'installing' | 'pulling'; progress: string; abort: AbortController; base: LocalAgentSetupStatus } | null = null

  async function inspect(): Promise<LocalAgentSetupStatus> {
    const gpu = await gpus()
    const gpuState = gpu.failed ? 'unreadable' : hasDiscreteGpu(gpu.devices) ? 'ready' : 'missing'
    const amd = gpuState === 'ready' && ollamaNeedsRocm(gpu.devices)
    const supported = localAgentPackagePlan(platform, arch, amd) !== null
    const binary = locate()
    const target = endpoint()
    let running = false
    let names: string[] = []
    if (binary && gpuState === 'ready') {
      const signal = AbortSignal.timeout(8_000)
      running = await ping(target, signal)
      if (running) {
        try { names = await tags(target, signal) } catch { names = [] }
      }
    }
    return withSummary({
      supported,
      gpu: gpuState,
      installed: !!binary,
      running,
      model: hasRecommendedModel(names) ? LOCAL_AGENT_MODEL : null,
      recommended: LOCAL_AGENT_MODEL,
      phase: 'idle',
      progress: '',
      error: failure || undefined,
      reason: supported ? undefined : 'Local agent setup from Settings is available on 64-bit Windows, Linux and macOS.',
    })
  }

  function view(): LocalAgentSetupStatus {
    if (!job) throw new Error('No local agent setup is running.')
    return withSummary({ ...job.base, phase: job.phase, progress: job.progress, error: undefined })
  }

  async function status(): Promise<LocalAgentSetupStatus> {
    if (job) return view()
    return inspect()
  }

  async function ensureServer(binary: string, signal: AbortSignal): Promise<void> {
    const target = endpoint()
    if (await ping(target, signal)) return
    startServer(binary, target)
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      if (await ping(target, signal)) return
      await delay(250, signal)
    }
    throw new Error(ollamaNotRunning)
  }

  async function install(signal: AbortSignal, progress: (text: string) => void): Promise<void> {
    const current = await inspect()
    if (!current.supported) throw new Error(current.reason ?? 'Local agent setup is not available on this computer.')
    if (current.gpu !== 'ready') throw new Error(current.summary)
    const gpu = await gpus()
    const plan = localAgentPackagePlan(platform, arch, ollamaNeedsRocm(gpu.devices))
    if (!plan) throw new Error('Local agent setup is not available on this computer.')
    let binary = locate()
    if (!binary) {
      const scratch = await mkdtemp(path.join(tmpdir(), 'budget-terminal-ollama-'))
      try {
        if (plan[0].kind === 'installer') {
          const file = path.join(scratch, 'OllamaSetup.exe')
          progress('Downloading Ollama…')
          await download(plan[0].url, file, signal, (received, total) => progress(`Downloading Ollama…${percent(received, total)}`))
          progress('Checking the Ollama installer…')
          await verifyInstaller(file)
          progress('Installing Ollama…')
          await runInstaller(file, signal)
        } else {
          if (!home) throw new Error('Ollama could not be installed in the user folder.')
          const unpack = path.join(scratch, 'unpack')
          await mkdir(unpack, { recursive: true })
          for (const file of plan) {
            if (file.kind === 'installer') throw new Error('Ollama could not be installed.')
            const kind = file.kind
            const archive = path.join(scratch, path.basename(new URL(file.url).pathname))
            progress(`Downloading ${file.label}…`)
            await download(file.url, archive, signal, (received, total) => progress(`Downloading ${file.label}…${percent(received, total)}`))
            progress(`Checking ${file.label}…`)
            const entries = await listArchive(archive, kind)
            if (entries.some(entry => !ollamaArchiveEntryAllowed(entry, kind))) throw new Error('The Ollama download contained an unexpected path.')
            const wanted = kind === 'zip' ? entries.some(entry => entry.replace(/^\.\//, '').startsWith('Ollama.app/')) : entries.some(entry => /(^|\/)bin\/ollama$/.test(entry.replace(/^\.\//, '')))
            if (!wanted) throw new Error('The Ollama download did not include the program.')
            progress(`Installing ${file.label}…`)
            await extract(archive, unpack, kind, signal)
          }
          if (platform === 'darwin') await placeMac(unpack, home)
          else await placeLinux(unpack, home)
        }
      } finally {
        await rm(scratch, { recursive: true, force: true }).catch(() => undefined)
      }
      binary = await waitForBinary(signal)
    }
    progress('Starting Ollama…')
    await ensureServer(binary, signal)
  }

  async function pull(signal: AbortSignal, progress: (text: string) => void): Promise<void> {
    const current = await inspect()
    if (current.gpu !== 'ready') throw new Error(current.summary)
    const binary = locate()
    if (!binary) throw new Error('Install Ollama first. Select Install Ollama.')
    progress('Starting Ollama…')
    await ensureServer(binary, signal)
    if (current.model) return
    progress('Downloading Qwen3 8B…')
    await pullModel(endpoint(), signal, progress)
  }

  async function waitForBinary(signal: AbortSignal): Promise<string> {
    const deadline = Date.now() + 20_000
    while (Date.now() <= deadline) {
      const found = locate()
      if (found) return found
      await delay(400, signal)
    }
    throw new Error('Ollama installed, but the program was not found. Select Check again.')
  }

  async function run(action: 'install' | 'pull' | 'check', signal: AbortSignal): Promise<void> {
    const progress = (text: string) => { if (job && !signal.aborted) job.progress = text }
    if (action === 'check') {
      const current = await inspect()
      if (current.gpu === 'ready' && current.installed && !current.running) {
        const binary = locate()
        if (binary) await ensureServer(binary, signal)
      }
      return
    }
    if (action === 'install') await install(signal, progress)
    else await pull(signal, progress)
  }

  async function configure(action: unknown): Promise<LocalAgentSetupStatus> {
    if (action === 'cancel') {
      const running = job
      if (!running) return status()
      failure = running.phase === 'pulling' ? 'The model download was cancelled.' : 'The Ollama install was cancelled.'
      running.abort.abort()
      return view()
    }
    if (action !== 'install' && action !== 'pull' && action !== 'check') throw new Error('Choose Install Ollama, Download model, Check again, or Cancel.')
    if (job || pending) return job ? view() : status()
    pending = true
    if (action === 'check') {
      try {
        failure = ''
        try { await run('check', AbortSignal.timeout(20_000)) } catch (error) { failure = message(error) }
        const next = await inspect()
        if (!next.error && next.model && next.running) settled?.()
        return next
      } finally { pending = false }
    }
    try {
      const base = await inspect()
      const abort = new AbortController()
      job = { phase: action === 'pull' ? 'pulling' : 'installing', progress: action === 'pull' ? 'Downloading Qwen3 8B…' : 'Installing Ollama…', abort, base }
      void run(action, abort.signal).then(() => { failure = '' }).catch(error => { failure = message(error, action) }).finally(() => {
        const finished = failure
        job = null
        pending = false
        if (!finished) settled?.()
      })
      return view()
    } catch (error) {
      pending = false
      failure = message(error, action)
      return inspect()
    }
  }

  return {
    status,
    configure,
    setSettled(listener: (() => void) | null) { settled = listener },
  }
}

function percent(received: number, total: number | null): string {
  if (!total) return ''
  return ` ${Math.max(0, Math.min(100, Math.round((received / total) * 100)))}%`
}

function message(error: unknown, action?: 'install' | 'pull'): string {
  if (isAbort(error)) return action === 'pull' ? 'The model download was cancelled.' : 'The Ollama install was cancelled.'
  if (error instanceof Error && error.message) return error.message
  return action === 'pull' ? ollamaNoModel : 'Ollama could not be installed.'
}

const shared = createLocalAgentSetup()

export function localAgentStatus(): Promise<LocalAgentSetupStatus> {
  return shared.status()
}

export function configureLocalAgent(action: unknown): Promise<LocalAgentSetupStatus> {
  return shared.configure(action)
}

export function setLocalAgentSettled(listener: (() => void) | null): void {
  shared.setSettled(listener)
}
