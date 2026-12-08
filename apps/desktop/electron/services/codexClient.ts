import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { CliStatus } from '../shared/agents.js'
import type { AgentPacket, AgentResult, AgentTransport } from './agentTransport.js'

/**
 * Agents on the user's own Codex CLI. `codex app-server` speaks the JSON-RPC protocol the Agents
 * service was written against, so requests pass through. Codex signs in with its own `codex login`;
 * Budget Terminal never reads, stores or forwards that credential.
 */

const STATUS_TTL = 30_000
const codexInstructions = 'You are running on the user\'s signed-in Codex CLI. Budget Terminal tools are provided directly. Native web search is available for public sources. Shell, file and coding tools, plugins and the user\'s own MCP servers are off.'

/** Resolve a native Codex executable; never a Windows npm shell shim. Desktop launches may not have the user's PATH. */
export function findCodex({ platform = process.platform, architecture = process.arch, environment = process.env, exists = existsSync }: { platform?: NodeJS.Platform; architecture?: string; environment?: NodeJS.ProcessEnv; exists?: (file: string) => boolean } = {}): string | null {
  const windows = platform === 'win32'
  const paths = windows ? path.win32 : path.posix
  const value = (name: string) => Object.entries(environment).find(([key]) => windows ? key.toUpperCase() === name.toUpperCase() : key === name)?.[1]
  const binary = windows ? 'codex.exe' : 'codex'
  const candidates: (string | undefined)[] = [value('BUDGET_TERMINAL_CODEX_PATH')]
  for (const raw of (value('PATH') || '').split(windows ? ';' : ':').filter(Boolean)) {
    const directory = raw.replace(/^"|"$/g, '')
    candidates.push(paths.join(directory, binary))
    if (windows) {
      // npm installs a .cmd shim; run the native binary it wraps instead.
      const target = architecture === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc'
      const packageName = `codex-win32-${architecture === 'arm64' ? 'arm64' : 'x64'}`
      const npmPackage = paths.join(directory, 'node_modules', '@openai', 'codex')
      for (const layout of ['bin', 'codex']) {
        candidates.push(paths.join(npmPackage, 'vendor', target, layout, binary),
          paths.join(npmPackage, 'node_modules', '@openai', packageName, 'vendor', target, layout, binary),
          paths.join(directory, 'node_modules', '@openai', packageName, 'vendor', target, layout, binary))
      }
    }
  }
  if (windows && value('LOCALAPPDATA')) candidates.push(paths.join(value('LOCALAPPDATA')!, 'Programs', 'OpenAI', 'Codex', 'bin', binary))
  if (!windows) {
    if (value('HOME')) candidates.push(paths.join(value('HOME')!, '.local', 'bin', binary))
    candidates.push('/opt/homebrew/bin/codex', '/usr/local/bin/codex', '/usr/bin/codex')
  }
  return candidates.find((candidate): candidate is string => !!candidate && exists(candidate)) ?? null
}

/** Codex's sign-in state from `codex login status`, cached briefly. Only the sign-in method is kept. */
export class CodexAccount {
  private cached: { at: number; status: CliStatus } | null = null
  private pending: Promise<CliStatus> | null = null
  /** `locate` may return a launcher with leading arguments, which probes use to run a stand-in CLI through Node. */
  constructor(private locate: () => string | { file: string; args: string[] } | null = () => findCodex()) {}

  command(): { file: string; args: string[] } | null {
    const found = this.locate()
    return !found ? null : typeof found === 'string' ? { file: found, args: [] } : found
  }

  status(refresh = false): Promise<CliStatus> {
    if (!refresh && this.cached && Date.now() - this.cached.at < STATUS_TTL) return Promise.resolve(this.cached.status)
    return this.pending ??= this.read().then(status => { this.cached = { at: Date.now(), status }; return status }).finally(() => { this.pending = null })
  }

  forget() { this.cached = null }

  private read(): Promise<CliStatus> {
    const command = this.command()
    if (!command) return Promise.resolve({ installed: false, signedIn: false })
    return new Promise(resolve => {
      execFile(command.file, [...command.args, 'login', 'status'], { timeout: 15_000, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout, stderr) => {
        const text = `${stdout}\n${stderr}`
        if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') { resolve({ installed: false, signedIn: false }); return }
        if (!error && /logged in/i.test(text) && !/not logged in/i.test(text)) {
          const plan = /chatgpt/i.test(text) ? 'ChatGPT' : /api key/i.test(text) ? 'API key' : undefined
          resolve({ installed: true, signedIn: true, ...(plan ? { plan } : {}) })
        } else resolve({ installed: true, signedIn: false, ...(/not logged in/i.test(text) ? {} : { error: 'Codex could not report its sign-in status. Update Codex, then select Check again.' }) })
      })
    })
  }
}

/** A private stdio JSON-RPC connection to `codex app-server`. No shell interpolation or renderer access to credentials. */
export class CodexClient {
  private process: ChildProcessWithoutNullStreams | null = null
  private sequence = 0
  private pending = new Map<number, { resolve: (value: AgentResult) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()

  constructor(private command: { file: string; args: string[] }, private cwd: string,
    private receive: (packet: AgentPacket) => void, private disconnected: (error: string) => void) {}

  async start() {
    const child = spawn(this.command.file, [...this.command.args, 'app-server', '--listen', 'stdio://',
      '-c', 'features.shell_tool=false', '-c', 'features.unified_exec=false',
      '-c', 'features.plugins=false', '-c', 'agents.enabled=false', '-c', 'web_search="live"'],
    { cwd: this.cwd, windowsHide: true, stdio: 'pipe' })
    this.process = child
    // Always drain stderr; it may contain runtime diagnostics, never expose credentials.
    child.stderr.resume()
    const lines = createInterface({ input: child.stdout })
    lines.on('line', line => {
      try {
        const packet = JSON.parse(line) as AgentPacket
        if (!packet.method && typeof packet.id === 'number') {
          const call = this.pending.get(packet.id)
          if (!call) return
          clearTimeout(call.timer)
          this.pending.delete(packet.id)
          if (packet.error) call.reject(new Error(packet.error.message))
          else call.resolve(packet.result ?? {})
        } else this.receive(packet)
      } catch { /* Ignore non-protocol diagnostic lines. */ }
    })
    const ended = (message: string) => {
      if (this.process !== child) return
      this.close()
      this.disconnected(message)
    }
    child.on('error', error => ended((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'Codex was not found. Install the Codex CLI, run `codex login`, then select Check again.' : 'Codex could not start. Check the installation, then select Connect.'))
    child.on('exit', (code, signal) => ended(`Codex exited (code ${code ?? 'unknown'}, signal ${signal ?? 'none'}). Use Continue research to recover.`))
    child.stdin.on('error', () => ended('The Codex connection was interrupted. Use Continue research to recover.'))
    await this.request('initialize', { clientInfo: { name: 'budget_terminal', title: 'Budget Terminal', version: '0.1.0' }, capabilities: { experimentalApi: true } })
    this.write({ method: 'initialized', params: {} })
  }

  request(method: string, params: unknown): Promise<AgentResult> {
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex ${method} timed out.`)) }, 30_000)
      this.pending.set(id, { resolve, reject, timer })
      try { this.write({ id, method, params }) } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error)
      }
    })
  }

  write(packet: unknown) {
    if (!this.process || this.process.stdin.destroyed) throw new Error('Codex is not connected.')
    this.process.stdin.write(`${JSON.stringify(packet)}\n`)
  }

  close() {
    const child = this.process
    this.process = null
    child?.kill()
    for (const call of this.pending.values()) { clearTimeout(call.timer); call.reject(new Error('Codex connection closed.')) }
    this.pending.clear()
  }
}

export class CodexAuthError extends Error {}

/**
 * The Agents transport for Codex. It adds Codex's own thread settings: an ephemeral, read-only
 * thread with shell, unified exec, plugins, sub-agents, image generation and every MCP server from
 * the user's Codex configuration off. Account details other than a provider marker stay here.
 */
export class CodexAgent implements AgentTransport {
  private client: CodexClient | null = null
  private closed = false

  constructor(private account: CodexAccount, private cwd: string, private receive: (packet: AgentPacket) => void, private disconnected: (error: string) => void) {}

  async start() { if (this.closed) throw new Error('Codex connection closed.') }

  async request(method: string, params: unknown): Promise<AgentResult> {
    if (this.closed) throw new Error('Codex is not connected.')
    if (method === 'account/read') {
      const command = this.account.command()
      if (!command) throw new CodexAuthError('Codex was not found. Install the Codex CLI, run `codex login`, then select Check again.')
      if (!this.client) {
        const client = new CodexClient(command, this.cwd, this.receive, error => { if (this.client === client) { this.client = null; this.disconnected(error) } })
        this.client = client
        try { await client.start() } catch (error) { this.client = null; client.close(); throw error }
      }
      const result = await this.client.request('account/read', {})
      if (!result.account) throw new CodexAuthError('Codex is not signed in. Run `codex login` in a terminal, then select Check again.')
      return { account: { provider: 'codex' } }
    }
    const client = this.client
    if (!client) throw new Error('Codex is not connected.')
    if (method === 'modelProvider/capabilities/read') return { imageGeneration: false }
    if (method === 'thread/start') {
      const input = (params ?? {}) as Record<string, unknown>
      // Budget Terminal supplies its own tools, so the user's configured MCP servers never start here.
      const configured = await client.request('config/read', { cwd: this.cwd, includeLayers: false })
      const config: Record<string, unknown> = { 'features.shell_tool': false, 'features.unified_exec': false, 'features.plugins': false, 'agents.enabled': false, 'features.image_generation': false, web_search: 'live' }
      for (const name of Object.keys(configured.config?.mcp_servers ?? {})) config[`mcp_servers.${name}.enabled`] = false
      if (typeof input.effort === 'string') config.model_reasoning_effort = input.effort
      return client.request('thread/start', { model: input.model, cwd: this.cwd, ephemeral: true, approvalPolicy: 'on-request', sandbox: 'read-only', environments: [], config,
        baseInstructions: `${String(input.baseInstructions ?? '')}\n\n${codexInstructions}`, dynamicTools: input.dynamicTools ?? [] })
    }
    return client.request(method, params)
  }

  write(packet: unknown) {
    if (!this.client) throw new Error('Codex is not connected.')
    this.client.write(packet)
  }

  close() {
    this.closed = true
    const client = this.client
    this.client = null
    client?.close()
  }
}
