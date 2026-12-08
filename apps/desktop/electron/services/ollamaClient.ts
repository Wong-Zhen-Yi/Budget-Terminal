import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { CliStatus } from '../shared/agents.js'
import type { AgentPacket, AgentResult, AgentTransport } from './agentTransport.js'
import { hasDiscreteGpu, listDisplayGpus, type GpuCheck } from './discreteGpu.js'

/**
 * Agents on a local Ollama server. Chat and tool calls go only to a loopback HTTP endpoint.
 * Nothing is bundled, no API key is read or sent, and Ollama's shell and files are not used.
 * When the binary is installed and this computer has a discrete GPU, `ollama serve` is started
 * if the server is not already up. That start does not load a model or wait for terminal input.
 * A reply loads the model and unloads it when the reply finishes.
 * The picker offers one suitable model that is already pulled: tool-capable, preferring about 7B–14B.
 */

export const OLLAMA_RUNTIME = 'ollama'
const STATUS_TTL = 30_000
const LIST_LIMIT = 80
const RESULT_TEXT = 80_000
/** Refreshed on each step of a turn, then cleared by an unload. A failed unload still drops the model. */
const TURN_KEEP_ALIVE = '2m'
const SERVER_WAIT_MS = 8_000
/** Families that follow tool calls well enough to prefer when several models fit. Longer prefixes first. */
const TOOL_FAMILIES = ['qwen3', 'qwen2.5', 'qwen2', 'llama3.3', 'llama3.2', 'llama3.1', 'gemma3', 'mistral', 'granite', 'phi4', 'phi3', 'gpt-oss', 'command-r']
/**
 * Everyday tools only. Ollama has no tool search, and the full MCP catalog (~100 tools) crowds out
 * an 8B model's context so it skips tools or invents names. Keep this close to Claude Code's always-loaded set,
 * plus Agents navigation, portfolio review and the quick-prompt research reads.
 */
export const ollamaCoreTools = new Set([
  'budget_terminal_connection_status', 'budget_terminal_company_overview', 'budget_terminal_portfolio_briefing',
  'budget_terminal_portfolio', 'budget_terminal_quotes', 'budget_terminal_stocks', 'budget_terminal_news',
  'budget_terminal_news_page', 'budget_terminal_screenshot', 'budget_terminal_settings', 'budget_terminal_operation_status',
  'budget_terminal_global_markets', 'budget_terminal_economic', 'budget_terminal_calendar_month', 'budget_terminal_analytics',
  'terminal_pages', 'terminal_show_page', 'terminal_propose_portfolio_update', 'terminal_notify',
])

export function filterOllamaTools<T extends { name: string }>(tools: readonly T[]): T[] {
  return tools.filter(tool => ollamaCoreTools.has(tool.name))
}

const ollamaInstructions = 'You are running as a local Ollama model on this computer. No account is billed. Call only the provided functions for Budget Terminal data; MCP tools need a request object (often {}). For portfolio news or a daily brief: call budget_terminal_portfolio with request {}, take activeId or the only portfolio id, then budget_terminal_portfolio_briefing with request: { "portfolioId": "<id>" }. Do not call portfolio_briefing with an empty request. You have no web search, web fetch, shell or file tools, and no tool search for the rest of the catalog. Do not invent tool names or results. Do not claim that you searched the web. If a question needs a public web page or a tool that is not listed, say that Claude Code or Codex can handle it and this local model cannot.'

export interface OllamaCandidate {
  name: string
  family: string
  parameterSize: string
  capabilities: string[]
  contextLength: number | null
}
interface DynamicTool { name: string; description?: string; inputSchema: unknown }
interface ChatMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; images?: string[]; tool_name?: string; tool_calls?: { type: 'function'; function: { name: string; arguments: unknown } }[] }
interface Session { id: string; model: string; effort: string; vision: boolean; context: number; tools: DynamicTool[]; messages: ChatMessage[] }
interface Turn { id: string; session: Session; steer: string[]; stopped: boolean; messageId: string }
interface ToolCall { name: string; arguments: unknown; raw: string }

type Fetch = typeof globalThis.fetch
interface AccountOptions {
  locate?: () => string | null
  endpoint?: () => URL
  fetch?: Fetch
  /** Display adapters. Tests pass a fixed list so readiness does not depend on this computer. */
  gpus?: () => Promise<GpuCheck>
  /** Starts `ollama serve` when the loopback API is down. Tests substitute this so a probe never launches the real binary. */
  serve?: (binary: string, endpoint: URL) => Promise<void> | void
}

/** Loopback only. A remote OLLAMA_HOST is ignored so prompts and tool results stay on this computer. */
export function ollamaEndpoint(environment: NodeJS.ProcessEnv = process.env): URL {
  const fallback = new URL('http://127.0.0.1:11434/')
  const raw = environment.OLLAMA_HOST?.trim()
  if (!raw) return fallback
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`)
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1'
    if (!loopback || url.protocol !== 'http:') return fallback
    url.pathname = '/'
    url.search = ''
    url.hash = ''
    url.username = ''
    url.password = ''
    return url
  } catch {
    return fallback
  }
}

/** Resolve the user's Ollama binary. The server can still be used when only the loopback API is up. */
export function findOllama({ platform = process.platform, environment = process.env, exists = existsSync }: { platform?: NodeJS.Platform; environment?: NodeJS.ProcessEnv; exists?: (file: string) => boolean } = {}): string | null {
  const windows = platform === 'win32'
  const paths = windows ? path.win32 : path.posix
  const value = (name: string) => Object.entries(environment).find(([key]) => windows ? key.toUpperCase() === name.toUpperCase() : key === name)?.[1]
  const binary = windows ? 'ollama.exe' : 'ollama'
  const candidates: (string | undefined)[] = [value('BUDGET_TERMINAL_OLLAMA_PATH')]
  for (const directory of (value('PATH') || '').split(windows ? ';' : ':').filter(Boolean)) candidates.push(paths.join(directory.replace(/^"|"$/g, ''), binary))
  const home = windows ? value('USERPROFILE') : value('HOME')
  const local = windows ? value('LOCALAPPDATA') : undefined
  if (local) candidates.push(paths.join(local, 'Programs', 'Ollama', binary))
  if (home) candidates.push(paths.join(home, '.local', 'bin', binary))
  if (!windows) candidates.push('/opt/homebrew/bin/ollama', '/usr/local/bin/ollama', '/usr/bin/ollama')
  return candidates.find((candidate): candidate is string => !!candidate && exists(candidate)) ?? null
}

/** `host:port` for the loopback server this app talks to. */
export function ollamaServeHost(endpoint: URL): string {
  const host = endpoint.hostname.includes(':') ? `[${endpoint.hostname}]` : endpoint.hostname
  return `${host}:${endpoint.port || '11434'}`
}

const HIDDEN_FROM_OLLAMA = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'OPENAI_API_KEY'])

/** The spawned server listens on this app's loopback endpoint and does not keep models loaded. Account keys are not copied in. */
export function ollamaServeEnvironment(endpoint: URL, environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(environment)) if (!HIDDEN_FROM_OLLAMA.has(key.toUpperCase())) result[key] = value
  result.OLLAMA_HOST = ollamaServeHost(endpoint)
  result.OLLAMA_KEEP_ALIVE = '0'
  return result
}

/** A user-folder install keeps its libraries beside the binary. System installs already do. */
export function ollamaServeLaunchEnv(binary: string, endpoint: URL, environment: NodeJS.ProcessEnv = process.env, exists: (file: string) => boolean = existsSync): NodeJS.ProcessEnv {
  const env = ollamaServeEnvironment(endpoint, environment)
  const lib = path.resolve(path.dirname(binary), '..', 'lib', 'ollama')
  if (!exists(lib)) return env
  const current = env.LD_LIBRARY_PATH
  if (!current) env.LD_LIBRARY_PATH = lib
  else if (!current.split(path.delimiter).includes(lib)) env.LD_LIBRARY_PATH = `${lib}${path.delimiter}${current}`
  return env
}

/** Start `ollama serve` with no model and no terminal prompt. Detached so quitting the app leaves the server process alone. */
export function launchOllamaServe(binary: string, endpoint: URL, environment: NodeJS.ProcessEnv = process.env): void {
  const child = spawn(binary, ['serve'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: ollamaServeLaunchEnv(binary, endpoint, environment),
  })
  child.on('error', () => {})
  child.unref()
}

let pendingBoot: Promise<void> | null = null

function bootOllama(binary: string, endpoint: URL, ping: () => Promise<boolean>): Promise<void> {
  return pendingBoot ??= (async () => {
    try { launchOllamaServe(binary, endpoint) } catch { /* The status read reports that the server did not start. */ }
    const deadline = Date.now() + SERVER_WAIT_MS
    while (Date.now() < deadline) {
      if (await ping()) return
      await new Promise(resolve => setTimeout(resolve, 200))
    }
  })().finally(() => { pendingBoot = null })
}

function billions(size: string): number | null {
  const match = /([\d.]+)\s*([mbt])/i.exec(size)
  if (!match) return null
  const value = Number(match[1])
  if (!Number.isFinite(value)) return null
  const unit = match[2].toLowerCase()
  return unit === 'm' ? value / 1000 : unit === 't' ? value * 1000 : value
}

/** 7B–14B first (small enough to run here, large enough to call tools), then nearby sizes. */
function sizeBand(size: number): number {
  if (size >= 7 && size <= 14) return 0
  if (size > 14 && size <= 34) return 1
  if (size >= 3 && size < 7) return 2
  if (size > 34) return 3
  return 4
}

function familyRank(model: OllamaCandidate): number {
  const fields = [model.family, model.name.split(':')[0]].map(value => value.toLowerCase())
  const index = TOOL_FAMILIES.findIndex(family => fields.some(field => field === family || field.startsWith(`${family}`)))
  return index === -1 ? TOOL_FAMILIES.length : index
}

/** Vision twins of the same size are heavier and weaker at tools; prefer a text model when both fit. */
function visionRank(model: OllamaCandidate): number {
  if (model.capabilities.includes('vision')) return 1
  return /\bvl\b|[-_]vl\b|[-_]vl:|qwen3vl|llava|minicpm-v/i.test(`${model.name} ${model.family}`) ? 1 : 0
}

/** One installed model: it can call tools, and it is the smallest reasonable fit on this computer. */
export function suitableOllamaModel(models: readonly OllamaCandidate[]): OllamaCandidate | null {
  const usable = models.filter(model => model.capabilities.includes('tools') && !/embed/i.test(`${model.name} ${model.family}`))
  if (!usable.length) return null
  return [...usable].sort((a, b) => {
    const sizeA = billions(a.parameterSize) ?? 999
    const sizeB = billions(b.parameterSize) ?? 999
    const rank = (model: OllamaCandidate, size: number) => sizeBand(size) + ((model.contextLength ?? 16384) < 8192 ? 1 : 0)
    return rank(a, sizeA) - rank(b, sizeB) || visionRank(a) - visionRank(b) || sizeA - sizeB || familyRank(a) - familyRank(b) || a.name.length - b.name.length || a.name.localeCompare(b.name)
  })[0]
}

export function ollamaDisplayName(model: OllamaCandidate): string {
  const raw = model.family || model.name.split(':')[0] || model.name
  const titled = raw.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase())
  const size = model.parameterSize.trim().replace(/\s+/g, '')
  return size ? `${titled} ${size}` : titled
}

export function ollamaContextTokens(model: OllamaCandidate): number {
  const reported = model.contextLength
  if (!reported || reported < 2048) return 16384
  return Math.min(reported, 32768)
}

function contextLength(info: unknown): number | null {
  if (!info || typeof info !== 'object') return null
  for (const [key, value] of Object.entries(info)) {
    if (/context_length$/i.test(key) && typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

function objectArguments(args: unknown): Record<string, unknown> {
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

function parameters(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return { type: 'object', properties: {} }
  const { $schema: _dropped, ...rest } = schema as Record<string, unknown>
  return rest
}

function imageData(url: string): string | null {
  const match = /^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(url)
  return match ? match[1] : null
}

function clip(text: string) {
  return text.length <= RESULT_TEXT ? text : `${text.slice(0, RESULT_TEXT)}\n[Result truncated at ${RESULT_TEXT} characters. Narrow the request with response fields, summaries or pagination before drawing conclusions.]`
}

function connectionFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true
  const text = error instanceof Error ? error.message : String(error)
  return /ECONNREFUSED|ECONNRESET|fetch failed|network/i.test(text)
}

export const ollamaNotFound = 'Ollama was not found. Open Settings → Labs → Local agent and select Install Ollama.'
export const ollamaNotRunning = 'Ollama is installed but did not start. Select Check again in Settings → Labs → Local agent.'
export const ollamaNoModel = 'Ollama is running but has no tool-capable model. Open Settings → Labs → Local agent and select Download model.'
export const ollamaNeedsGpu = 'Ollama needs a discrete GPU. Integrated graphics and virtual displays cannot run the local agent.'
export const ollamaGpuUnreadable = 'Ollama needs a discrete GPU. The graphics adapters on this computer could not be read, so the local agent stays off.'
const notFound = ollamaNotFound
const notRunning = ollamaNotRunning
const noModel = ollamaNoModel
const needsGpu = ollamaNeedsGpu
const gpuUnreadable = ollamaGpuUnreadable

/** Whether the local server is up, and which pulled model is suitable. No account and no API key. Starts `ollama serve` when the binary is installed and a discrete GPU is present. */
export class OllamaAccount {
  private cached: { at: number; status: CliStatus } | null = null
  private pending: Promise<CliStatus> | null = null
  private starting: Promise<void> | null = null
  private listed: OllamaCandidate[] = []
  private readonly locate: () => string | null
  private readonly endpoint: () => URL
  private readonly fetch: Fetch
  private readonly gpus: () => Promise<GpuCheck>
  private readonly serve?: (binary: string, endpoint: URL) => Promise<void> | void

  constructor(options: AccountOptions = {}) {
    this.locate = options.locate ?? (() => findOllama())
    this.endpoint = options.endpoint ?? (() => ollamaEndpoint())
    this.fetch = options.fetch ?? globalThis.fetch
    this.gpus = options.gpus ?? (() => listDisplayGpus())
    this.serve = options.serve
  }

  status(refresh = false): Promise<CliStatus> {
    if (!refresh && this.cached && Date.now() - this.cached.at < STATUS_TTL) return Promise.resolve(this.cached.status)
    return this.pending ??= this.read().then(status => { this.cached = { at: Date.now(), status }; return status }).finally(() => { this.pending = null })
  }

  forget() { this.cached = null }

  selected(): OllamaCandidate | null { return suitableOllamaModel(this.listed) }

  catalog(): NonNullable<AgentResult['data']> {
    const model = suitableOllamaModel(this.listed)
    if (!model) return []
    const thinking = model.capabilities.includes('thinking')
    return [{
      model: model.name,
      displayName: ollamaDisplayName(model),
      inputModalities: model.capabilities.includes('vision') ? ['text', 'image'] : ['text'],
      defaultReasoningEffort: 'off',
      supportedReasoningEfforts: thinking
        ? [{ reasoningEffort: 'off', description: 'Direct answers.' }, { reasoningEffort: 'on', description: 'Think before answering. Slower on this computer.' }]
        : [{ reasoningEffort: 'off', description: 'Direct answers.' }],
    }]
  }

  origin(): string { return this.endpoint().origin }

  async request(pathname: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<Response> {
    const endpoint = this.endpoint()
    const url = new URL(pathname, endpoint)
    if (url.origin !== endpoint.origin) throw new Error('Ollama requests stay on this computer.')
    return this.fetch(url, {
      method: init.body === undefined ? (init.method ?? 'GET') : 'POST',
      headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
      redirect: 'error',
    })
  }

  private unloading: Promise<void> | null = null

  /** Drop a model from memory. An empty generate with keep_alive 0 does not run a prompt. Overlapping unloads run in order. */
  async unload(model: string): Promise<void> {
    const run = (this.unloading ?? Promise.resolve()).then(async () => {
      try {
        const response = await this.request('/api/generate', { body: { model, keep_alive: 0, stream: false }, signal: AbortSignal.timeout(4_000) })
        await response.text()
      } catch { /* The chat request's keep_alive still drops the model. */ }
    })
    this.unloading = run
    try { await run } finally { if (this.unloading === run) this.unloading = null }
  }

  /** Resolves when a stop or finished reply has finished unloading, so the next reply cannot be unloaded with it. */
  unloaded(): Promise<void> {
    return this.unloading ?? Promise.resolve()
  }

  private async read(): Promise<CliStatus> {
    const binary = this.locate()
    let listed = false
    let listError = false
    const list = async () => {
      this.listed = await this.loadModels()
      listed = true
    }
    try {
      await list()
    } catch (error) {
      this.listed = []
      if (!connectionFailure(error)) listError = true
      else if (!binary) return { installed: false, signedIn: false, local: true }
    }
    const gpu = await this.gpus()
    if (gpu.failed) return { installed: true, signedIn: false, local: true, error: gpuUnreadable }
    if (!hasDiscreteGpu(gpu.devices)) return { installed: true, signedIn: false, local: true, error: needsGpu }
    if (!listed && !listError && binary) {
      try { await this.ensureServer(binary) } catch { /* Treated as did not start. */ }
      try { await list() } catch (error) {
        this.listed = []
        if (!connectionFailure(error)) listError = true
      }
    }
    if (listError) return { installed: true, signedIn: false, local: true, error: 'Ollama did not list models. Start Ollama again, then select Check again.' }
    if (!listed) return { installed: true, signedIn: false, local: true, error: notRunning }
    if (!suitableOllamaModel(this.listed)) return { installed: true, signedIn: false, local: true, error: noModel }
    return { installed: true, signedIn: true, local: true }
  }

  private ensureServer(binary: string): Promise<void> {
    const serve = this.serve
    const run = serve
      ? Promise.resolve(serve(binary, this.endpoint()))
      : bootOllama(binary, this.endpoint(), () => this.reachable())
    return this.starting ??= run.finally(() => { this.starting = null })
  }

  private async reachable(): Promise<boolean> {
    try {
      const response = await this.request('/api/tags', { signal: AbortSignal.timeout(700) })
      return response.ok
    } catch {
      return false
    }
  }

  private async loadModels(): Promise<OllamaCandidate[]> {
    const tags = await this.json('/api/tags')
    const rows = Array.isArray((tags as { models?: unknown }).models) ? (tags as { models: unknown[] }).models : []
    const known = (name: string, family: string) => TOOL_FAMILIES.some(entry => name.toLowerCase().startsWith(entry) || family.toLowerCase().startsWith(entry))
    const brief = rows.flatMap(row => {
      if (!row || typeof row !== 'object') return []
      const record = row as { name?: unknown; details?: { family?: unknown; parameter_size?: unknown } }
      const name = typeof record.name === 'string' ? record.name : ''
      if (!name || name.length > 200) return []
      return [{ name, family: typeof record.details?.family === 'string' ? record.details.family : '', parameterSize: typeof record.details?.parameter_size === 'string' ? record.details.parameter_size : '' }]
    }).sort((a, b) => Number(known(b.name, b.family)) - Number(known(a.name, a.family))).slice(0, LIST_LIMIT)
    const loaded: OllamaCandidate[] = []
    let next = 0
    const worker = async () => {
      while (next < brief.length) {
        const row = brief[next++]
        try {
          const show = await this.json('/api/show', { model: row.name }) as { capabilities?: unknown; model_info?: unknown }
          const reported = Array.isArray(show.capabilities) ? show.capabilities.filter((item): item is string => typeof item === 'string') : null
          const capabilities = reported ?? (TOOL_FAMILIES.some(family => `${row.family} ${row.name}`.toLowerCase().startsWith(family)) ? ['completion', 'tools'] : [])
          loaded.push({ ...row, capabilities, contextLength: contextLength(show.model_info) })
        } catch { /* Skip a model the server will not describe. */ }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, brief.length) }, () => worker()))
    return loaded
  }

  private async json(pathname: string, body?: unknown): Promise<unknown> {
    const response = await this.request(pathname, { body, signal: AbortSignal.timeout(8_000) })
    if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}.`)
    return response.json()
  }
}

/**
 * The Agents transport for Ollama. It speaks the same app-server subset as the other runtimes,
 * so tool permissions, approvals and run limits stay in the Agents service.
 */
export class OllamaClient implements AgentTransport {
  private models: NonNullable<AgentResult['data']> = []
  private session: Session | null = null
  private turn: Turn | null = null
  private calls = new Map<string, (packet: { result?: unknown; error?: { message?: string } }) => void>()
  private abort: AbortController | null = null
  private closed = false
  /** Model loaded by the current turn. Cleared when that turn unloads it. */
  private held: string | null = null

  constructor(private account: OllamaAccount, private receive: (packet: AgentPacket) => void, private disconnected: (error: string) => void) {}

  async start() { if (this.closed) throw new Error('Ollama connection closed.') }

  async request(method: string, params: unknown): Promise<AgentResult> {
    if (this.closed) throw new Error('Ollama is not connected.')
    const input = (params ?? {}) as Record<string, unknown>
    if (method === 'account/read') {
      const status = await this.account.status()
      if (!status.installed) throw new Error(notFound)
      if (!status.signedIn) throw new Error(status.error ?? notRunning)
      this.models = this.account.catalog()
      if (!this.models.length) throw new Error(noModel)
      return { account: { provider: OLLAMA_RUNTIME } }
    }
    if (method === 'model/list') return { data: this.models, nextCursor: null }
    if (method === 'modelProvider/capabilities/read') return { imageGeneration: false }
    if (method === 'thread/start') return Promise.resolve(this.startSession(input))
    if (method === 'turn/start') return this.startTurn(input)
    if (method === 'turn/steer') {
      const turn = this.turn
      if (!turn || turn.id !== input.expectedTurnId) throw new Error('No active Ollama turn to steer.')
      const text = ((input.input as { type?: string; text?: string }[] | undefined) ?? []).filter(item => item.type === 'text' && item.text).map(item => item.text).join('\n')
      if (text) turn.steer.push(text)
      return {}
    }
    throw new Error(`Ollama does not support ${method}.`)
  }

  write(packet: unknown) {
    if (this.closed) throw new Error('Ollama is not connected.')
    const reply = packet as { id?: unknown; result?: unknown; error?: { message?: string } }
    if (typeof reply.id !== 'string') return
    const resolve = this.calls.get(reply.id)
    if (!resolve) return
    this.calls.delete(reply.id)
    resolve(reply)
  }

  endThread() {
    const turn = this.turn
    if (turn) this.finish(turn, 'failed', 'The run stopped.')
    this.session = null
  }

  close() {
    this.closed = true
    const turn = this.turn
    if (turn) this.finish(turn, 'failed', 'The run stopped.')
    this.session = null
  }

  private startSession(input: Record<string, unknown>): AgentResult {
    const model = typeof input.model === 'string' && this.models.some(entry => entry.model === input.model) ? input.model : this.models[0]?.model
    if (!model) throw new Error('Connect Ollama before starting a conversation.')
    const described = this.models.find(entry => entry.model === model)!
    const effort = typeof input.effort === 'string' && described.supportedReasoningEfforts.some(mode => mode.reasoningEffort === input.effort) ? input.effort : 'off'
    this.endThread()
    const tools = filterOllamaTools(((input.dynamicTools as DynamicTool[] | undefined) ?? []).filter(tool => typeof tool?.name === 'string'))
    const selected = this.account.selected()
    const session: Session = {
      id: randomUUID(), model, effort, vision: described.inputModalities?.includes('image') ?? false,
      context: ollamaContextTokens(selected?.name === model ? selected : { name: model, family: '', parameterSize: '', capabilities: [], contextLength: null }),
      tools, messages: [{ role: 'system', content: `${String(input.baseInstructions ?? '')}\n\n${ollamaInstructions}` }],
    }
    this.session = session
    return { thread: { id: session.id }, model, reasoningEffort: effort }
  }

  private startTurn(input: Record<string, unknown>): AgentResult {
    const session = this.session
    if (!session || session.id !== input.threadId) throw new Error('The Ollama conversation expired. Start a new chat.')
    if (this.turn) throw new Error('Ollama is already working on this conversation.')
    const items = (input.input as { type?: string; text?: string; url?: string }[] | undefined) ?? []
    const images: string[] = []
    for (const item of items) {
      if (item.type !== 'image' || !item.url) continue
      if (!session.vision) throw new Error('This local model reads text only. Remove the image, or switch to Claude Code or Codex.')
      const data = imageData(item.url)
      if (!data) throw new Error('Ollama accepts PNG, JPEG, WebP or GIF images.')
      images.push(data)
    }
    const text = items.filter(item => item.type === 'text' && item.text).map(item => item.text).join('\n')
    if (!text && !images.length) throw new Error('Enter a message or attach an image.')
    if (typeof input.model === 'string' && input.model !== session.model && this.models.some(entry => entry.model === input.model)) session.model = input.model
    if (typeof input.effort === 'string' && this.models.find(entry => entry.model === session.model)?.supportedReasoningEfforts.some(mode => mode.reasoningEffort === input.effort)) session.effort = input.effort
    session.messages.push({ role: 'user', content: text, ...(images.length ? { images } : {}) })
    const turn: Turn = { id: randomUUID(), session, steer: [], stopped: false, messageId: '' }
    this.turn = turn
    setImmediate(() => { if (this.turn === turn) void this.loop(turn) })
    return { turn: { id: turn.id } }
  }

  private emit(turn: Turn, method: string, params: NonNullable<AgentPacket['params']>) {
    if (this.turn !== turn || turn.stopped) return
    this.receive({ method, params: { threadId: turn.session.id, turnId: turn.id, ...params } })
  }

  private release(): Promise<void> {
    const model = this.held
    if (!model) return Promise.resolve()
    this.held = null
    return this.account.unload(model)
  }

  private finish(turn: Turn, status: 'completed' | 'failed', message?: string) {
    if (this.turn !== turn || turn.stopped) return
    turn.stopped = true
    this.turn = null
    this.abort?.abort()
    this.abort = null
    for (const resolve of this.calls.values()) resolve({ error: { message: message || 'The run stopped.' } })
    this.calls.clear()
    void this.release()
    this.receive({ method: 'turn/completed', params: { threadId: turn.session.id, turnId: turn.id, turn: { id: turn.id, status, ...(message ? { error: { message } } : {}) } } })
  }

  private async loop(turn: Turn) {
    try {
      while (!turn.stopped) {
        const reply = await this.complete(turn)
        if (turn.stopped) return
        if (reply.toolCalls.length || reply.content) {
          turn.session.messages.push({
            role: 'assistant', content: reply.content,
            ...(reply.toolCalls.length ? { tool_calls: reply.toolCalls.map(call => ({ type: 'function' as const, function: { name: call.name, arguments: call.arguments } })) } : {}),
          })
        }
        const steer = turn.steer.splice(0).join('\n')
        if (reply.toolCalls.length) {
          for (const call of reply.toolCalls) {
            if (turn.stopped) return
            turn.session.messages.push(await this.askTool(turn, call))
          }
          if (steer) turn.session.messages.push({ role: 'user', content: steer })
          continue
        }
        if (steer) { turn.session.messages.push({ role: 'user', content: steer }); continue }
        await this.release()
        if (!reply.content.trim()) this.finish(turn, 'failed', 'Ollama completed without an answer.')
        else this.finish(turn, 'completed')
        return
      }
    } catch (error) {
      if (turn.stopped || this.closed) return
      if ((error as { name?: string }).name === 'AbortError') return
      await this.release()
      const down = 'Ollama stopped responding. Select Check again.'
      if (connectionFailure(error)) { this.finish(turn, 'failed', down); if (!this.closed) this.disconnected(down); return }
      const text = error instanceof Error ? error.message : String(error)
      this.finish(turn, 'failed', text.slice(0, 400) || 'Ollama could not complete this request.')
    }
  }

  private async complete(turn: Turn): Promise<{ content: string; toolCalls: { name: string; arguments: Record<string, unknown> }[] }> {
    await this.account.unloaded()
    if (turn.stopped) return { content: '', toolCalls: [] }
    this.abort?.abort()
    const abort = new AbortController()
    this.abort = abort
    this.held = turn.session.model
    const response = await this.account.request('/api/chat', {
      body: {
        model: turn.session.model,
        messages: turn.session.messages,
        tools: turn.session.tools.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description ?? '', parameters: parameters(tool.inputSchema) } })),
        stream: true,
        think: turn.session.effort === 'on',
        keep_alive: TURN_KEEP_ALIVE,
        options: { num_ctx: turn.session.context },
      },
      signal: abort.signal,
    })
    if (!response.ok || !response.body) throw new Error(`Ollama returned HTTP ${response.status}.`)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let content = ''
    let thinking = ''
    let reasoning = false
    const pending: ToolCall[] = []
    const messageId = randomUUID()
    turn.messageId = messageId
    const extend = (current: string, chunk: string) => {
      const delta = chunk.startsWith(current) ? chunk.slice(current.length) : chunk
      return { delta, next: chunk.startsWith(current) ? chunk : current + chunk }
    }
    while (!turn.stopped) {
      const step = await reader.read()
      if (step.done) break
      buffer += decoder.decode(step.value, { stream: true })
      let newline: number
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (!line) continue
        let event: { message?: { content?: unknown; thinking?: unknown; tool_calls?: unknown[] }; error?: unknown }
        try { event = JSON.parse(line) } catch { continue }
        if (typeof event.error === 'string' && event.error) throw new Error(event.error)
        const message = event.message ?? {}
        if (typeof message.thinking === 'string' && message.thinking) {
          const next = extend(thinking, message.thinking)
          if (next.delta) {
            if (!reasoning) { reasoning = true; this.emit(turn, 'item/started', { item: { id: `${messageId}:think`, type: 'reasoning' } }) }
            thinking = next.next
          }
        }
        if (typeof message.content === 'string' && message.content) {
          const next = extend(content, message.content)
          if (next.delta) {
            content = next.next
            this.emit(turn, 'item/agentMessage/delta', { itemId: messageId, delta: next.delta })
          }
        }
        if (Array.isArray(message.tool_calls)) message.tool_calls.forEach((call, index) => this.absorb(pending, call, index))
      }
    }
    if (content) this.emit(turn, 'item/completed', { item: { id: messageId, type: 'agentMessage', text: content } })
    return { content, toolCalls: pending.filter(call => call?.name).map(call => ({ name: call.name, arguments: this.finalize(call) })) }
  }

  private absorb(calls: ToolCall[], call: unknown, index: number) {
    const record = call as { function?: { name?: unknown; arguments?: unknown } }
    const name = typeof record.function?.name === 'string' ? record.function.name : ''
    const args = record.function?.arguments
    const existing = calls[index] ?? { name: '', arguments: {}, raw: '' }
    if (name) existing.name = name
    if (typeof args === 'string') existing.raw += args
    else if (args && typeof args === 'object') existing.arguments = args
    calls[index] = existing
  }

  private finalize(call: ToolCall): Record<string, unknown> {
    if (call.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)) return objectArguments(call.arguments)
    if (call.raw) {
      try {
        const parsed: unknown = JSON.parse(call.raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return objectArguments(parsed)
      } catch { /* The service rejects arguments that are not an object. */ }
    }
    return {}
  }

  private askTool(turn: Turn, call: { name: string; arguments: Record<string, unknown> }): Promise<ChatMessage> {
    const id = `ollama-${randomUUID()}`
    return new Promise(resolve => {
      this.calls.set(id, packet => {
        const result = packet.result as { contentItems?: { type?: string; text?: string }[] } | undefined
        const text = (result?.contentItems ?? []).flatMap(item => item.type === 'inputText' && item.text ? [item.text] : []).join('\n')
        const images = (result?.contentItems ?? []).filter(item => item.type === 'inputImage').length
        const note = images ? `\n[${images} image${images === 1 ? '' : 's'} omitted. This local model reads the text of tool results.]` : ''
        resolve({ role: 'tool', tool_name: call.name, content: clip(`${text}${note}`.trim() || packet.error?.message || '(no output)') })
      })
      this.receive({ id, method: 'item/tool/call', params: { threadId: turn.session.id, turnId: turn.id, tool: call.name, arguments: call.arguments } })
    })
  }
}
