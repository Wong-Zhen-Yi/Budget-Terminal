import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { CliStatus } from '../shared/agents.js'
import type { AgentPacket, AgentResult, AgentTransport } from './agentTransport.js'

/**
 * Agents on the user's own Grok Build CLI (`grok agent stdio`). Grok speaks ACP version 1 on
 * stdin and stdout and advertises HTTP MCP, not an in-process server. Each conversation gets a
 * loopback MCP endpoint that only that process can call. Sign-in stays in the CLI: this reads
 * `grok models` and never `~/.grok/auth.json` or an API key.
 *
 * `grok agent` does not accept the headless `--tools` allowlist. Shell, file and edit tools are
 * refused when Grok asks permission. Web search and fetch are allowed. MCP servers saved in the
 * user's `~/.grok/config.toml` can still start; their permission requests are refused too.
 */

export const GROK_RUNTIME = 'grok'
const STATUS_TTL = 30_000
const CONTROL_TIMEOUT = 30_000
const MAX_RESULT_TEXT = 200_000
const MAX_MCP_BODY = 2_000_000
const SERVER = 'budget_terminal'
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const SIGNED_OUT = /not authenticated|not logged in|not signed in|please (?:log|sign) in|run [`']?grok login/i
const BLOCKED_ENVIRONMENT = new Set(['XAI_API_KEY', 'ELECTRON_RUN_AS_NODE'])
const EFFORTS: Record<string, string> = {
  low: 'Fastest replies with the fewest tool calls.',
  medium: 'Balanced depth and usage.',
  high: 'Deeper research for complex questions.',
  xhigh: 'Extended reasoning for long multi-step research.',
}
const grokInstructions = 'You are running on the user\'s signed-in Grok Build CLI. Budget Terminal tools are provided through the budget_terminal MCP server. Grok\'s web_search and web_fetch tools are available for public sources; fetch only URLs returned by search, linked from a fetched page or supplied by the user. File, shell and coding tools are not available.'

type ImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
type Content = { type: 'text'; text: string } | { type: 'image'; mimeType: ImageType; data: string }
interface DynamicTool { name: string; description?: string; inputSchema: unknown }
interface ToolResult { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError: boolean }
type Command = { file: string; args: string[] }
type Rpc = Record<string, any>

/** Resolve the user's Grok Build CLI. Desktop launches may not have ~/.local/bin on PATH. */
export function findGrok({ platform = process.platform, environment = process.env, exists = existsSync }: { platform?: NodeJS.Platform; environment?: NodeJS.ProcessEnv; exists?: (file: string) => boolean } = {}): string | null {
  const windows = platform === 'win32'
  const paths = windows ? path.win32 : path.posix
  const value = (name: string) => Object.entries(environment).find(([key]) => windows ? key.toUpperCase() === name.toUpperCase() : key === name)?.[1]
  const binary = windows ? 'grok.exe' : 'grok'
  const candidates: (string | undefined)[] = [value('BUDGET_TERMINAL_GROK_PATH')]
  for (const directory of (value('PATH') || '').split(windows ? ';' : ':').filter(Boolean)) candidates.push(paths.join(directory.replace(/^"|"$/g, ''), binary))
  const home = windows ? value('USERPROFILE') : value('HOME')
  if (home) candidates.push(paths.join(home, '.local', 'bin', binary), paths.join(home, '.grok', 'bin', binary))
  if (!windows) candidates.push('/opt/homebrew/bin/grok', '/usr/local/bin/grok', '/usr/bin/grok')
  return candidates.find((candidate): candidate is string => !!candidate && exists(candidate)) ?? null
}

/** Drop API-key billing and turn off memory, update checks and foreign MCP scans for this process. */
export function grokEnvironment(environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(environment)) if (!BLOCKED_ENVIRONMENT.has(key.toUpperCase())) result[key] = value
  result.GROK_DISABLE_AUTOUPDATER = '1'
  result.GROK_MEMORY = '0'
  result.GROK_CURSOR_MCPS_ENABLED = '0'
  result.GROK_CLAUDE_MCPS_ENABLED = '0'
  return result
}

/** Model ids from `grok models`. Only bullet lines under "Available models" count, so an account email is never a model. */
export function grokModelCatalog(text: string): string[] {
  const ids: string[] = []
  let listing = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\u001b\[[0-9;]*m/g, '').trim()
    if (!line) continue
    if (/^available models\b/i.test(line)) { listing = true; continue }
    if (!listing) continue
    if (line.endsWith(':') && !/^[-*•]|\d+[.)]/.test(line)) break
    const marked = /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(line)
    if (!marked) continue
    const token = marked[1].trim().split(/\s+/)[0].replace(/[(),]$/g, '')
    if (MODEL_ID.test(token) && !token.includes('@') && !ids.includes(token)) ids.push(token)
  }
  return ids
}

/** grok-4-1-fast → Grok 4.1 Fast. Coding models are filtered out separately by the low-tier picker. */
export function grokDisplayName(id: string): string {
  const rest = id.replace(/^grok-?/i, '').replace(/(\d+)-(\d+)/, '$1.$2')
  const text = rest.split('-').filter(Boolean).map(word => /^\d/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
  return `Grok ${text}`.slice(0, 100)
}

export function grokModelRows(ids: readonly string[]): NonNullable<AgentResult['data']> {
  return ids.filter(id => MODEL_ID.test(id)).map(id => ({
    model: id, displayName: grokDisplayName(id), inputModalities: ['text', 'image'], defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: Object.entries(EFFORTS).map(([reasoningEffort, description]) => ({ reasoningEffort, description })),
  }))
}

/** Explain failures without echoing prompts, tool input or account details. */
export function grokFailure(text: string): string {
  const clean = text.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').replace(/\s+/g, ' ').trim()
  if (/ENOENT|was not found/i.test(clean)) return 'Grok was not found. Install Grok Build, run `grok login` in a terminal, then select Check again.'
  if (SIGNED_OUT.test(clean)) return 'Grok is not signed in. Run `grok login` in a terminal, then select Check again.'
  if (/usage limit|rate limit|\b429\b/i.test(clean)) return `Grok reported a usage limit: ${clean.slice(0, 200)}`
  return clean.slice(0, 400) || 'Grok stopped without a reply.'
}

/** Allow Budget Terminal tools and Grok's own web search. Refuse shell, file and any other MCP server. */
export function grokPermissionAllowed(params: Rpc | null | undefined): boolean {
  const tool = params?.toolCall ?? params?.subject?.toolCall ?? {}
  const name = [tool.title, tool.toolName, tool.name, params?.title].filter((value): value is string => typeof value === 'string').join(' ')
  return /budget_terminal/i.test(name) || /\bweb[_ -]?search\b|\bweb[_ -]?fetch\b/i.test(name)
}

export function grokPermissionResult(params: Rpc | null | undefined): { outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' } } {
  const allowed = grokPermissionAllowed(params)
  const options = Array.isArray(params?.options) ? params.options : []
  const kinds = allowed ? ['allow_once', 'allow_always'] : ['reject_once', 'reject_always']
  const option = options.find(entry => kinds.includes(entry?.kind)) ?? options.find(entry => allowed ? /allow/i.test(String(entry?.kind ?? '')) : /reject/i.test(String(entry?.kind ?? '')))
  return option?.optionId ? { outcome: { outcome: 'selected', optionId: String(option.optionId) } } : { outcome: { outcome: 'cancelled' } }
}

/** Models occasionally send an object argument as JSON text; accept it only when it parses to an object. */
export function grokArguments(args: unknown): Record<string, unknown> {
  const result: Record<string, unknown> = args && typeof args === 'object' && !Array.isArray(args) ? { ...args as Record<string, unknown> } : {}
  for (const key of ['request', 'response']) {
    const value = result[key]
    if (typeof value !== 'string' || !value.trim().startsWith('{')) continue
    try {
      const parsed: unknown = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) result[key] = parsed
    } catch { /* Leave it for validation to reject. */ }
  }
  return result
}

function imageBlock(url: string): Content | null {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(url)
  return match ? { type: 'image', mimeType: match[1] as ImageType, data: match[2] } : null
}
function clip(text: string) {
  return text.length <= MAX_RESULT_TEXT ? text : `${text.slice(0, MAX_RESULT_TEXT)}\n[Result truncated at ${MAX_RESULT_TEXT} characters. Narrow the request with response fields, summaries or pagination before drawing conclusions.]`
}
function sameSecret(actual: string, expected: string) {
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}
function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(textOf).join('')
  if (content && typeof content === 'object' && typeof (content as { text?: unknown }).text === 'string') return (content as { text: string }).text
  return ''
}
function toolName(update: Rpc): string {
  return [update.title, update.toolName, update.name].filter((value): value is string => typeof value === 'string').join(' ')
}

/** Grok's sign-in state from `grok models`, cached briefly. A listed model means signed in. The account email is never kept. */
export class GrokAccount {
  private cached: { at: number; status: CliStatus } | null = null
  private pending: Promise<CliStatus> | null = null
  private ids: string[] = []
  constructor(private locate: () => string | Command | null = () => findGrok()) {}

  /** Model ids from the last `grok models` read. Empty until `status` resolves. */
  listed() { return this.ids.slice() }

  command(): Command | null {
    const found = this.locate()
    return !found ? null : typeof found === 'string' ? { file: found, args: [] } : found
  }

  status(refresh = false): Promise<CliStatus> {
    if (!refresh && this.cached && Date.now() - this.cached.at < STATUS_TTL) return Promise.resolve(this.cached.status)
    return this.pending ??= this.read().then(status => { this.cached = { at: Date.now(), status }; return status }).finally(() => { this.pending = null })
  }

  forget() { this.cached = null; this.ids = [] }

  private read(): Promise<CliStatus> {
    const command = this.command()
    if (!command) return Promise.resolve({ installed: false, signedIn: false })
    return new Promise(resolve => {
      execFile(command.file, [...command.args, 'models'], { env: grokEnvironment(), timeout: 15_000, windowsHide: true, maxBuffer: 256 * 1024 }, (error, stdout, stderr) => {
        if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') { resolve({ installed: false, signedIn: false }); return }
        const text = `${stdout ?? ''}\n${stderr ?? ''}`
        const ids = grokModelCatalog(String(stdout ?? ''))
        this.ids = ids
        if (SIGNED_OUT.test(text) && !ids.length) { resolve({ installed: true, signedIn: false }); return }
        if (ids.length) { resolve({ installed: true, signedIn: true }); return }
        resolve({ installed: true, signedIn: false, error: error ? 'Grok could not list its models. Update Grok, then select Check again.' : 'Grok did not list any models for this account. Run `grok login` in a terminal, then select Check again.' })
      })
    })
  }
}

interface McpEndpoint { url: string; token: string; close: () => void; setTools: (tools: DynamicTool[]) => void }
/** One loopback MCP server for one Grok conversation. A wrong token, host or Origin is rejected. */
export function startGrokMcp(onCall: (name: string, args: unknown) => Promise<ToolResult>): Promise<McpEndpoint> {
  const token = randomBytes(32).toString('hex')
  const expected = `Bearer ${token}`
  const tools: DynamicTool[] = []
  const server = createServer(async (request, response) => {
    const denied = (status: number) => { request.resume(); if (!response.headersSent) response.writeHead(status); response.end() }
    if (request.headers.origin !== undefined) return denied(403)
    if (request.method !== 'POST' || request.url !== '/mcp') return denied(404)
    let body = ''
    try { body = await readBody(request) } catch { return denied(413) }
    const host = request.headers.host
    const port = (request.socket.localPort ?? 0)
    if (host !== `127.0.0.1:${port}` || !sameSecret(String(request.headers.authorization ?? ''), expected)) return denied(403)
    let message: Rpc
    try { message = JSON.parse(body) } catch { return sendRpc(response, null, { error: { code: -32700, message: 'Parse error' } }) }
    if (Array.isArray(message) || !message || typeof message !== 'object') return sendRpc(response, null, { error: { code: -32600, message: 'Invalid request' } })
    if (message.id === undefined || String(message.method ?? '').startsWith('notifications/')) { response.writeHead(202); response.end(); return }
    if (message.method === 'initialize') return sendRpc(response, message.id, { result: { protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SERVER, version: '0.1.0' } } })
    if (message.method === 'ping') return sendRpc(response, message.id, { result: {} })
    if (message.method === 'tools/list') return sendRpc(response, message.id, { result: { tools: tools.map(tool => ({ name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema })) } })
    if (message.method === 'tools/call') {
      const name = String(message.params?.name ?? '')
      if (!tools.some(tool => tool.name === name)) return sendRpc(response, message.id, { result: { content: [{ type: 'text', text: 'Only Budget Terminal tools are available.' }], isError: true } })
      try { return sendRpc(response, message.id, { result: await onCall(name, message.params?.arguments) }) }
      catch (error) { return sendRpc(response, message.id, { result: { content: [{ type: 'text', text: error instanceof Error ? error.message : 'Tool call failed.' }], isError: true } }) }
    }
    return sendRpc(response, message.id, { error: { code: -32601, message: 'Method not found' } })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = address && typeof address === 'object' ? address.port : 0
      resolve({ url: `http://127.0.0.1:${port}/mcp`, token, close: () => { server.close() }, setTools(next) { tools.splice(0, tools.length, ...next) } })
    })
  })
}
function readBody(request: IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const finish = (error?: Error) => { if (settled) return; settled = true; if (error) reject(error); else resolve(Buffer.concat(chunks).toString('utf8')) }
    request.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_MCP_BODY) { request.destroy(); finish(new Error('too large')) } else chunks.push(chunk) })
    request.on('end', () => finish())
    request.on('error', () => finish(new Error('closed')))
  })
}
function sendRpc(response: ServerResponse, id: unknown, body: Rpc) {
  if (response.destroyed) return
  response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify({ jsonrpc: '2.0', id, ...body }))
}

/** Convert the Agents service's dynamic tool reply into an MCP tool result. */
export function grokToolResult(packet: { result?: unknown; error?: { message?: string } }): ToolResult {
  if (packet.error) return { content: [{ type: 'text', text: packet.error.message || 'Tool call failed.' }], isError: true }
  const result = packet.result as { contentItems?: { type: string; text?: string; imageUrl?: string }[]; success?: boolean } | undefined
  const content: ToolResult['content'] = []
  for (const item of result?.contentItems ?? []) {
    if (item.type === 'inputText' && typeof item.text === 'string') content.push({ type: 'text', text: clip(item.text) })
    else if (item.type === 'inputImage' && typeof item.imageUrl === 'string') {
      const image = imageBlock(item.imageUrl)
      if (image?.type === 'image') content.push({ type: 'image', data: image.data, mimeType: image.mimeType })
    }
  }
  if (!content.length) content.push({ type: 'text', text: '(no output)' })
  return { content, isError: result?.success === false }
}

class GrokProcess {
  readonly child: ChildProcessWithoutNullStreams
  readonly exited: Promise<void>
  stderr = ''
  spawnError: NodeJS.ErrnoException | null = null
  private buffer = ''
  private nextId = 1
  private pending = new Map<number, { resolve: (value: Rpc) => void; reject: (error: Error) => void; timer?: NodeJS.Timeout }>()

  constructor(command: Command, args: string[], cwd: string, private onMessage: (message: Rpc) => void) {
    this.child = spawn(command.file, [...command.args, ...args], { cwd, env: grokEnvironment(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    this.child.stdin.on('error', () => { /* Reported through the exit. */ })
    this.child.stderr.on('data', chunk => { this.stderr = (this.stderr + String(chunk)).slice(-4000) })
    this.child.stdout.on('data', chunk => {
      this.buffer += String(chunk)
      let newline: number
      while ((newline = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, newline).trim()
        this.buffer = this.buffer.slice(newline + 1)
        if (line) this.line(line)
      }
    })
    this.exited = new Promise<void>(resolve => {
      this.child.once('error', error => { this.spawnError = error as NodeJS.ErrnoException; resolve() })
      this.child.once('close', () => resolve())
    }).then(() => {
      for (const pending of this.pending.values()) { if (pending.timer) clearTimeout(pending.timer); pending.reject(new Error(this.failureText() || 'Grok exited.')) }
      this.pending.clear()
    })
  }

  failureText() {
    if (this.spawnError) return this.spawnError.code === 'ENOENT' ? 'Grok was not found.' : this.spawnError.message
    return this.stderr.replace(/\s+/g, ' ').trim()
  }

  send(value: unknown) { if (!this.child.stdin.destroyed && this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(value)}\n`) }

  request(method: string, params: unknown, timeout = CONTROL_TIMEOUT): Promise<Rpc> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = timeout > 0 ? setTimeout(() => { this.pending.delete(id); reject(new Error(`Grok did not answer ${method}.`)) }, timeout) : undefined
      this.pending.set(id, { resolve, reject, timer })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: unknown) { this.send({ jsonrpc: '2.0', method, params }) }

  kill() { try { this.child.kill() } catch { /* Already stopped. */ } }

  private line(raw: string) {
    let message: Rpc
    try { message = JSON.parse(raw) } catch { return }
    if (!message || typeof message !== 'object' || Array.isArray(message)) return
    if (message.id !== undefined && message.method === undefined) {
      const pending = this.pending.get(Number(message.id))
      if (!pending) return
      if (pending.timer) clearTimeout(pending.timer)
      this.pending.delete(Number(message.id))
      if (message.error) pending.reject(new Error(typeof message.error.message === 'string' ? message.error.message : 'Grok refused the request.'))
      else pending.resolve(message.result ?? {})
      return
    }
    this.onMessage(message)
  }
}

interface Session { id: string; model: string; effort?: string; images: boolean; process: GrokProcess; mcp: McpEndpoint & { setTools?: (tools: DynamicTool[]) => void }; tools: DynamicTool[] }
interface Turn { id: string; session: Session; text: string; itemId: string; thought: boolean; web: Set<string>; awaiting: boolean }

export class GrokAuthError extends Error {}

/**
 * The Agents transport for Grok Build. It implements the subset of the app-server protocol the
 * Agents service uses, so tool permissions, approvals, run limits and history stay in the service.
 */
export class GrokClient implements AgentTransport {
  private models: NonNullable<AgentResult['data']> = []
  private session: Session | null = null
  private turn: Turn | null = null
  private calls = new Map<string, (result: ToolResult) => void>()
  private closed = false

  constructor(private account: GrokAccount, private directory: string, private receive: (packet: AgentPacket) => void, private disconnected: (error: string) => void) {}

  async start() { if (this.closed) throw new Error('Grok connection closed.') }

  async request(method: string, params: unknown): Promise<AgentResult> {
    if (this.closed) throw new Error('Grok is not connected.')
    const input = (params ?? {}) as Record<string, unknown>
    if (method === 'account/read') {
      const status = await this.account.status()
      if (!status.installed) throw new GrokAuthError('Grok was not found. Install Grok Build, run `grok login` in a terminal, then select Check again.')
      if (!status.signedIn) throw new GrokAuthError(status.error ?? 'Grok is not signed in. Run `grok login` in a terminal, then select Check again.')
      this.models = await this.listModels()
      if (!this.models.length) throw new Error('Grok did not list any models for this account. Update Grok, then select Check again.')
      return { account: { provider: GROK_RUNTIME } }
    }
    if (method === 'model/list') return { data: this.models, nextCursor: null }
    if (method === 'modelProvider/capabilities/read') return { imageGeneration: false }
    if (method === 'thread/start') return this.startSession(input)
    if (method === 'turn/start') return this.startTurn(input)
    if (method === 'turn/steer') return this.steer(input)
    throw new Error(`Grok does not support ${method}.`)
  }

  write(packet: unknown) {
    if (this.closed) throw new Error('Grok is not connected.')
    const reply = packet as { id?: unknown; result?: unknown; error?: { message?: string } }
    if (typeof reply.id !== 'string') return
    const resolve = this.calls.get(reply.id)
    if (!resolve) return
    this.calls.delete(reply.id)
    resolve(grokToolResult(reply))
  }

  endThread() {
    const turn = this.turn
    if (turn) this.finish(turn, 'failed', 'The run stopped.')
    this.closeSession()
  }

  close() {
    this.closed = true
    this.turn = null
    this.closeSession()
  }

  private effort(model: string, requested: unknown) {
    const levels = this.models.find(entry => entry.model === model)?.supportedReasoningEfforts.map(mode => mode.reasoningEffort) ?? []
    return typeof requested === 'string' && levels.includes(requested) ? requested : undefined
  }

  private async listModels() {
    const status = await this.account.status()
    if (!status.installed) throw new GrokAuthError('Grok was not found. Install Grok Build, run `grok login` in a terminal, then select Check again.')
    if (!status.signedIn) throw new GrokAuthError(status.error ?? 'Grok is not signed in. Run `grok login` in a terminal, then select Check again.')
    const rows = grokModelRows(this.account.listed())
    if (!rows.length) throw new Error('Grok did not list any models for this account. Update Grok, then select Check again.')
    return rows
  }

  private async startSession(input: Record<string, unknown>): Promise<AgentResult> {
    const command = this.account.command()
    if (!command) throw new GrokAuthError('Grok was not found. Install Grok Build, run `grok login` in a terminal, then select Check again.')
    const model = typeof input.model === 'string' && this.models.some(entry => entry.model === input.model) ? input.model : this.models[0]?.model
    if (!model || !MODEL_ID.test(model)) throw new Error('Connect Grok before starting a conversation.')
    const effort = this.effort(model, input.effort) ?? this.effort(model, this.models.find(entry => entry.model === model)?.defaultReasoningEffort)
    this.endThread()
    mkdirSync(this.directory, { recursive: true, mode: 0o700 })
    const tools = ((input.dynamicTools as DynamicTool[] | undefined) ?? []).filter(tool => typeof tool?.name === 'string')
    let mcp: McpEndpoint
    try { mcp = await startGrokMcp((name, args) => this.callTool(name, args)) }
    catch (error) { throw new Error(grokFailure(error instanceof Error ? error.message : 'Grok could not open its tool server.')) }
    mcp.setTools(tools)
    let session: Session | null = null
    const cli = new GrokProcess(command, ['agent', '--model', model, 'stdio'], this.directory, message => { if (session) this.message(session, message) })
    session = { id: '', model, effort, images: true, process: cli, mcp, tools }
    this.session = session
    const started = session
    void cli.exited.then(() => this.ended(started))
    const failed = (error: unknown): never => {
      if (this.session === started) this.closeSession()
      else { started.mcp.close(); started.process.kill() }
      throw new Error(grokFailure(error instanceof Error ? error.message : String(error)))
    }
    try {
      const initialized = await Promise.race([cli.request('initialize', { protocolVersion: 1, clientInfo: { name: 'budget-terminal', version: '1.0.0' }, clientCapabilities: {} }), cli.exited.then(() => { throw new Error(cli.failureText() || 'Grok exited while starting.') })])
      if (initialized.protocolVersion !== undefined && initialized.protocolVersion !== 1 && initialized.protocolVersion !== '1') throw new Error('Grok spoke an unsupported agent protocol. Update Grok, then select Check again.')
      const capabilities = initialized.capabilities ?? {}
      const http = capabilities.mcpCapabilities?.http ?? capabilities.mcp?.http ?? capabilities.session?.mcp?.http
      if (http === false) throw new Error('This Grok version cannot connect to Budget Terminal tools. Update Grok, then select Check again.')
      const promptCapabilities = capabilities.promptCapabilities ?? {}
      started.images = promptCapabilities.image !== false
      const created = await cli.request('session/new', {
        cwd: this.directory,
        mcpServers: [{ type: 'http', name: SERVER, url: mcp.url, headers: [{ name: 'Authorization', value: `Bearer ${mcp.token}` }] }],
        _meta: { systemPromptOverride: `${String(input.baseInstructions ?? '')}\n\n${grokInstructions}` },
      })
      const id = typeof created.sessionId === 'string' ? created.sessionId : typeof created.session_id === 'string' ? created.session_id : ''
      if (!id) throw new Error('Grok did not return a conversation ID.')
      started.id = id
      if (effort) await this.applyEffort(started, effort)
    } catch (error) { failed(error) }
    return { thread: { id: started.id }, model, reasoningEffort: started.effort ?? null }
  }

  private async applyEffort(session: Session, effort: string) {
    const params = { sessionId: session.id, configId: 'reasoning_effort' }
    try { await session.process.request('session/set_config_option', { ...params, value: { value: effort } }) }
    catch { await session.process.request('session/set_config_option', { ...params, value: effort }) }
    session.effort = effort
  }

  private async startTurn(input: Record<string, unknown>): Promise<AgentResult> {
    const session = this.session
    if (!session || session.id !== input.threadId) throw new Error('The Grok conversation expired. Start a new chat.')
    if (this.turn) throw new Error('Grok is already working on this conversation.')
    const items = (input.input as { type: string; text?: string; url?: string }[] | undefined) ?? []
    const content: Content[] = []
    for (const item of items) {
      if (item.type !== 'image' || !item.url) continue
      const image = imageBlock(item.url)
      if (!image) throw new Error('Grok accepts PNG, JPEG, WebP or GIF images.')
      if (!session.images) throw new Error('This Grok session does not accept images.')
      content.push(image)
    }
    for (const item of items) if (item.type === 'text' && item.text) content.push({ type: 'text', text: item.text })
    if (!content.length) throw new Error('Enter a message or attach an image.')
    const effort = this.effort(session.model, input.effort)
    if (effort && effort !== session.effort) await this.applyEffort(session, effort)
    const turn: Turn = { id: randomUUID(), session, text: '', itemId: '', thought: false, web: new Set(), awaiting: true }
    this.turn = turn
    setImmediate(() => { if (this.turn === turn) this.prompt(turn, content) })
    return { turn: { id: turn.id } }
  }

  private async steer(input: Record<string, unknown>): Promise<AgentResult> {
    const turn = this.turn
    if (!turn || turn.id !== input.expectedTurnId) throw new Error('No active Grok turn to steer.')
    const text = ((input.input as { type: string; text?: string }[] | undefined) ?? []).filter(item => item.type === 'text' && item.text).map(item => item.text).join('\n')
    if (text) void turn.session.process.request('session/prompt', { sessionId: turn.session.id, prompt: [{ type: 'text', text }] }, 0).catch(() => { /* The running prompt still ends the turn. */ })
    return {}
  }

  private prompt(turn: Turn, content: Content[]) {
    void turn.session.process.request('session/prompt', { sessionId: turn.session.id, prompt: content }, 0).then(result => {
      if (this.turn !== turn) return
      const finalText = typeof result.output === 'string' ? result.output : typeof result.text === 'string' ? result.text : ''
      if (finalText && !turn.text) { turn.itemId = `${turn.id}:answer`; turn.text = finalText; this.emit(turn, 'item/agentMessage/delta', { itemId: turn.itemId, delta: finalText }) }
      const reason = String(result.stopReason ?? result.stop_reason ?? '')
      if (!reason && result.messageId) { turn.awaiting = true; return }
      this.complete(turn, reason || 'end_turn')
    }).catch(error => {
      if (this.turn === turn) this.finish(turn, 'failed', grokFailure(error instanceof Error ? error.message : String(error)))
    })
  }

  private callTool(name: string, args: unknown): Promise<ToolResult> {
    const turn = this.turn
    const session = this.session
    if (!turn || !session || turn.session !== session || !session.tools.some(tool => tool.name === name)) {
      return Promise.resolve({ content: [{ type: 'text', text: 'No active Budget Terminal run.' }], isError: true })
    }
    const id = `grok-${randomUUID()}`
    return new Promise(resolve => {
      this.calls.set(id, resolve)
      this.receive({ id, method: 'item/tool/call', params: { threadId: session.id, turnId: turn.id, tool: name, arguments: grokArguments(args) } })
    })
  }

  private closeSession() {
    for (const resolve of this.calls.values()) resolve({ content: [{ type: 'text', text: 'The run stopped.' }], isError: true })
    this.calls.clear()
    const session = this.session
    this.session = null
    if (!session) return
    if (session.id) this.forgetSession(session.id)
    session.mcp.close()
    session.process.kill()
  }

  /** Grok writes the ACP session under the user's config. Delete that one session and leave the rest alone. */
  private forgetSession(id: string) {
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(id)) return
    const command = this.account.command()
    if (!command) return
    execFile(command.file, [...command.args, 'sessions', 'delete', id], { env: grokEnvironment(), timeout: 8_000, windowsHide: true, cwd: this.directory }, () => { /* Best effort. The process is already stopping. */ })
  }

  private ended(session: Session) {
    session.mcp.close()
    if (this.session !== session) return
    this.session = null
    const turn = this.turn
    const reason = grokFailure(session.process.failureText() || 'Grok ended the session. Select Connect to continue.')
    if (turn) this.finish(turn, 'failed', reason)
    if (!this.closed) this.disconnected(reason)
  }

  private emit(turn: Turn, method: string, params: NonNullable<AgentPacket['params']>) {
    if (this.turn !== turn) return
    this.receive({ method, params: { threadId: turn.session.id, turnId: turn.id, ...params } })
  }

  private finish(turn: Turn, status: 'completed' | 'failed', message?: string) {
    if (this.turn !== turn) return
    if (turn.text) this.emit(turn, 'item/completed', { item: { id: turn.itemId, type: 'agentMessage', text: turn.text } })
    for (const id of turn.web) this.emit(turn, 'item/completed', { item: { id, type: 'webSearch', status: 'completed' } })
    turn.web.clear()
    this.emit(turn, 'turn/completed', { turn: { id: turn.id, status, ...(message ? { error: { message } } : {}) } })
    this.turn = null
  }

  private complete(turn: Turn, reason: string) {
    if (reason === 'cancelled') this.finish(turn, 'failed', 'The run stopped.')
    else if (reason === 'refusal') this.finish(turn, 'failed', 'Grok declined this request.')
    else this.finish(turn, 'completed')
  }

  private message(session: Session, message: Rpc) {
    if (message.method === 'session/request_permission') {
      session.process.send({ jsonrpc: '2.0', id: message.id, result: grokPermissionResult(message.params) })
      return
    }
    if (message.id !== undefined && message.method && message.method !== 'session/update') {
      session.process.send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Budget Terminal does not support this request.' } })
      return
    }
    if (message.method !== 'session/update' || this.session !== session) return
    const turn = this.turn
    if (!turn || turn.session !== session) return
    const update = message.params?.update ?? {}
    if (update.sessionUpdate === 'agent_thought_chunk') {
      if (!turn.thought) { turn.thought = true; this.emit(turn, 'item/started', { item: { id: `${turn.id}:thought`, type: 'reasoning' } }) }
      return
    }
    if (update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'agent_message') {
      const next = textOf(update.content)
      if (!next) return
      if (!turn.itemId) turn.itemId = `${turn.id}:answer`
      const delta = update.sessionUpdate === 'agent_message' && next.startsWith(turn.text) ? next.slice(turn.text.length) : next
      turn.text = update.sessionUpdate === 'agent_message' ? next : turn.text + next
      if (delta) this.emit(turn, 'item/agentMessage/delta', { itemId: turn.itemId, delta })
      return
    }
    if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      const name = toolName(update)
      if (!/\bweb[_ -]?search\b|\bweb[_ -]?fetch\b/i.test(name) || /budget_terminal/i.test(name)) return
      const id = String(update.toolCallId ?? `${turn.id}:web`)
      const status = String(update.status ?? '')
      if (!turn.web.has(id)) { turn.web.add(id); this.emit(turn, 'item/started', { item: { id, type: 'webSearch' } }) }
      if (status === 'completed' || status === 'failed') {
        turn.web.delete(id)
        this.emit(turn, 'item/completed', { item: { id, type: 'webSearch', status: status === 'failed' ? 'failed' : 'completed' } })
      }
      return
    }
    if (update.sessionUpdate === 'state_update' && turn.awaiting && (update.state === 'idle' || update.stopReason || update.stop_reason)) {
      turn.awaiting = false
      this.complete(turn, String(update.stopReason ?? update.stop_reason ?? 'end_turn'))
    }
  }
}
