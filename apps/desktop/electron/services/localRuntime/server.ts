import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { mkdir, readdir, readFile, readlink, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { engineEnvironment } from './engine.js'

/**
 * One llama-server in router mode, owned by this app. It listens on this computer only, behind a key made for this
 * launch, and it never loads a model until one is asked for. Ported from Hermes Agent (supervisor.py; see NOTICE).
 */

const START_MS = 120_000
export interface ServerOptions { binary: string; runRoot: string; presets: string; residents: number }

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => address && typeof address === 'object' ? resolve(address.port) : reject(new Error('No local port is free.')))
    })
  })
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' } }

/** The server leads its own process group, so its model processes stop with it. */
function killTree(pid: number, signal: NodeJS.Signals) {
  if (process.platform === 'win32') { spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}) ; return }
  try { process.kill(-pid, signal) } catch { /* Already gone. */ }
}

async function executable(pid: number): Promise<string> {
  if (process.platform === 'linux') return readlink(`/proc/${pid}/exe`).catch(() => '')
  const [program, args] = process.platform === 'darwin' ? ['ps', ['-p', String(pid), '-o', 'comm=']] as const : ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).Path`]] as const
  return new Promise(resolve => {
    const child = spawn(program, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    let text = ''
    child.stdout.on('data', chunk => { text += String(chunk) })
    child.once('error', () => resolve(''))
    child.once('close', () => resolve(text.trim()))
  })
}

/** Stop servers left behind by an app that crashed. A server whose owner is still running is never touched. */
export async function cleanOrphans(runRoot: string, engineRoots: readonly string[]): Promise<void> {
  for (const entry of await readdir(runRoot).catch(() => [] as string[])) {
    const owner = Number(entry)
    if (!owner || owner === process.pid || alive(owner)) continue
    const directory = path.join(runRoot, entry)
    const { pid } = JSON.parse(await readFile(path.join(directory, 'server.json'), 'utf8').catch(() => '{}')) as { pid?: number }
    // Only servers this app started are listed here, so a Hermes engine running for Hermes is never stopped.
    const program = pid && alive(pid) ? await executable(pid) : ''
    if (program && engineRoots.some(root => program.startsWith(root + path.sep))) killTree(pid!, 'SIGKILL')
    await rm(directory, { recursive: true, force: true }).catch(() => undefined)
  }
}

export class LlamaServer {
  private child: ChildProcess | null = null
  private key = randomBytes(24).toString('base64url')
  private origin = ''
  private readonly directory: string
  private readonly onExit = () => { if (this.child?.pid) killTree(this.child.pid, 'SIGKILL') }

  constructor(private options: ServerOptions) { this.directory = path.join(options.runRoot, String(process.pid)) }

  get running(): boolean { return !!this.child && this.child.exitCode === null && this.child.signalCode === null }
  private get presetFile(): string { return path.join(this.directory, 'presets.ini') }

  async start(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const keyFile = path.join(this.directory, 'key')
    await rm(keyFile, { force: true })
    await writeFile(keyFile, this.key, { mode: 0o600 })
    await writeFile(this.presetFile, this.options.presets, { mode: 0o600 })
    const port = await freePort()
    this.origin = `http://127.0.0.1:${port}`
    const log = openSync(path.join(this.directory, 'llama-server.log'), 'w', 0o600)
    let failure = ''
    const child = spawn(this.options.binary, [
      '--host', '127.0.0.1', '--port', String(port), '--api-key-file', keyFile, '--models-max', String(this.options.residents), '--models-autoload',
      '--slots', '--no-ui', '--jinja', '--load-mode', 'dio', '--models-preset', this.presetFile,
    ], { cwd: path.dirname(this.options.binary), env: engineEnvironment(), stdio: ['ignore', log, log], detached: process.platform !== 'win32', windowsHide: true })
    closeSync(log)
    this.child = child
    child.once('error', error => { failure = error.message })
    process.once('exit', this.onExit)
    if (child.pid) await writeFile(path.join(this.directory, 'server.json'), JSON.stringify({ pid: child.pid }), { mode: 0o600 })
    const deadline = Date.now() + START_MS
    while (Date.now() < deadline) {
      if (failure || !this.running) break
      try { if ((await fetch(`${this.origin}/health`, { signal: AbortSignal.timeout(3_000), redirect: 'error' })).ok) return } catch { /* Still starting. */ }
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    await this.stop()
    throw new Error('The local model server did not start. Select Check again in Settings → Labs → Local agent.')
  }

  request(route: string, init: { body?: unknown; signal?: AbortSignal } = {}): Promise<Response> {
    if (!this.running) throw new TypeError('fetch failed: the local model server is not running')
    return fetch(`${this.origin}${route}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${this.key}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
      redirect: 'error',
    })
  }

  /** Model id → status, such as `loaded` or `unloaded`. */
  async models(): Promise<Map<string, string>> {
    const response = await this.request('/models', { signal: AbortSignal.timeout(8_000) })
    const body = await response.json() as { data?: { id?: string; status?: { value?: string } }[] }
    return new Map((body.data ?? []).flatMap(model => model.id ? [[model.id, model.status?.value ?? 'unknown'] as const] : []))
  }
  async loaded(): Promise<string[]> {
    return [...await this.models()].filter(([, status]) => ['loaded', 'loading', 'ready', 'sleeping'].includes(status)).map(([id]) => id)
  }

  /** Give the router new presets. It unloads any loaded model whose settings changed. */
  async reload(presets: string): Promise<void> {
    if (presets === this.options.presets) return
    await writeFile(this.presetFile, presets, { mode: 0o600 })
    this.options.presets = presets
    const response = await this.request('/models?reload=1', { signal: AbortSignal.timeout(30_000) })
    await response.text()
    if (!response.ok) throw new Error('The local model server could not read its new settings.')
  }

  async unload(model: string): Promise<void> {
    const response = await this.request('/models/unload', { body: { model }, signal: AbortSignal.timeout(30_000) })
    await response.text()
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      if (!(await this.loaded()).includes(model) && (await this.models()).get(model) !== 'unloading') return
      await new Promise(resolve => setTimeout(resolve, 300))
    }
  }

  async stop(): Promise<void> {
    const child = this.child
    process.removeListener('exit', this.onExit)
    if (child?.pid && this.running) {
      const ended = new Promise<void>(resolve => child.once('exit', () => resolve()))
      killTree(child.pid, 'SIGTERM')
      await Promise.race([ended, new Promise(resolve => setTimeout(resolve, 5_000))])
    }
    if (child?.pid) killTree(child.pid, 'SIGKILL')
    this.child = null
    await rm(this.directory, { recursive: true, force: true }).catch(() => undefined)
  }
}
