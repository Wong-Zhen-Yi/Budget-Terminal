import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CliStatus } from '../shared/agents.js'
import type { AgentPacket, AgentResult, AgentTransport } from './agentTransport.js'

/**
 * Agents on the user's own Claude Code CLI. Each conversation runs one unmodified `claude` process
 * in print mode with stream-json input and output, so Claude Code signs in with its own login and
 * the user's plan limits apply. Budget Terminal never reads, stores or forwards that credential.
 *
 * The process runs with the user's settings, plugins, hooks, skills, CLAUDE.md files and MCP
 * servers off, and only web search and fetch as built-in tools. Budget Terminal tools are served to
 * it as an in-process MCP server over the same stdio stream (Claude Code's `sdk` server type), and
 * every call is routed back to the Agents service, which validates it.
 */

export const CLAUDE_CODE_RUNTIME = 'claude-code'
const STATUS_TTL = 30_000
const CONTROL_TIMEOUT = 30_000
const SERVER = 'budget_terminal'
const WEB_TOOLS = ['WebSearch', 'WebFetch']
const MAX_RESULT_TEXT = 200_000
/** Enough for MAX_RESULT_TEXT characters of dense JSON, at about 2.5 characters per token. */
const MCP_OUTPUT_TOKENS = 80_000
/** Credentials meant for the Anthropic API must not silently bill the user's API account. */
const BLOCKED_ENVIRONMENT = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ELECTRON_RUN_AS_NODE'])
const efforts: Record<string, string> = {
  low: 'Fastest replies with the fewest tool calls.',
  medium: 'Balanced depth and usage.',
  high: 'Deeper research for complex questions.',
  xhigh: 'Extended reasoning for long multi-step research.',
  max: 'Maximum depth; slowest and uses the most of your plan limits.',
}
/** Everyday tools stay loaded; Claude Code's tool search loads the rest of the catalog on demand. */
const coreTools = new Set([
  'budget_terminal_connection_status', 'budget_terminal_company_overview', 'budget_terminal_portfolio_briefing',
  'budget_terminal_portfolio', 'budget_terminal_quotes', 'budget_terminal_stocks', 'budget_terminal_news',
  'budget_terminal_news_page', 'budget_terminal_screenshot', 'budget_terminal_settings', 'budget_terminal_operation_status',
])
const claudeCodeInstructions = 'You are running on the user\'s signed-in Claude Code CLI. Budget Terminal tools are provided through the budget_terminal MCP server; when a tool you need is not loaded, use tool search with a short topic query to load it, then call it. Claude Code\'s WebSearch and WebFetch tools are available for public sources; fetch only URLs returned by search, linked from a fetched page or supplied by the user. File, shell and coding tools are not available.'

type ImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
type Content = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: ImageType; data: string } }
interface DynamicTool { name: string; description?: string; inputSchema: unknown }
interface ToolResult { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError: boolean }
type Command = { file: string; args: string[] }

/** Resolve the user's Claude Code CLI. Desktop launches may not have ~/.local/bin on PATH. */
export function findClaude({ platform = process.platform, environment = process.env, exists = existsSync }: { platform?: NodeJS.Platform; environment?: NodeJS.ProcessEnv; exists?: (file: string) => boolean } = {}): string | null {
  const windows = platform === 'win32'
  const paths = windows ? path.win32 : path.posix
  const value = (name: string) => Object.entries(environment).find(([key]) => windows ? key.toUpperCase() === name.toUpperCase() : key === name)?.[1]
  const binary = windows ? 'claude.exe' : 'claude'
  const candidates: (string | undefined)[] = [value('BUDGET_TERMINAL_CLAUDE_PATH')]
  for (const directory of (value('PATH') || '').split(windows ? ';' : ':').filter(Boolean)) candidates.push(paths.join(directory.replace(/^"|"$/g, ''), binary))
  const home = windows ? value('USERPROFILE') : value('HOME')
  if (home) candidates.push(paths.join(home, '.local', 'bin', binary), paths.join(home, '.claude', 'local', binary))
  if (!windows) candidates.push('/opt/homebrew/bin/claude', '/usr/local/bin/claude', '/usr/bin/claude')
  return candidates.find((candidate): candidate is string => !!candidate && exists(candidate)) ?? null
}

export function claudeCodeEnvironment(environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(environment)) if (!BLOCKED_ENVIRONMENT.has(key.toUpperCase()) && key.toUpperCase() !== 'MAX_MCP_OUTPUT_TOKENS') result[key] = value
  result.DISABLE_AUTOUPDATER = '1'
  // Claude Code keeps MCP results over its default 25,000-token cap out of the conversation (it saves them to
  // a file this agent cannot read), so the model fetches the same tool again. Allow the app's own result budget.
  result.MAX_MCP_OUTPUT_TOKENS = String(MCP_OUTPUT_TOKENS)
  return result
}

/** Claude Code's sign-in state from `claude auth status`, cached briefly. Only the plan is kept; never the account email. */
export class ClaudeCodeAccount {
  private cached: { at: number; status: CliStatus } | null = null
  private pending: Promise<CliStatus> | null = null
  /** `locate` may return a launcher with leading arguments, which probes use to run a stand-in CLI through Node. */
  constructor(private locate: () => string | Command | null = () => findClaude()) {}

  command(): Command | null {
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
      execFile(command.file, [...command.args, 'auth', 'status', '--json'], { env: claudeCodeEnvironment(), timeout: 15_000, windowsHide: true, maxBuffer: 256 * 1024 }, (error, stdout) => {
        if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') { resolve({ installed: false, signedIn: false }); return }
        try {
          const value = JSON.parse(String(stdout)) as { loggedIn?: unknown; authMethod?: unknown; subscriptionType?: unknown }
          const plan = typeof value.subscriptionType === 'string' && /^[a-z0-9 _-]{1,32}$/i.test(value.subscriptionType) ? value.subscriptionType
            : typeof value.authMethod === 'string' && /^[a-z0-9._-]{1,32}$/i.test(value.authMethod) && value.authMethod !== 'none' ? value.authMethod : undefined
          resolve({ installed: true, signedIn: value.loggedIn === true, ...(plan ? { plan } : {}) })
        } catch {
          resolve({ installed: true, signedIn: false, error: error ? 'Claude Code could not report its sign-in status. Update Claude Code, then select Check again.' : 'Claude Code reported an unreadable sign-in status.' })
        }
      })
    })
  }
}

/** Explain failures without echoing prompts, tool input or account details. */
export function claudeCodeFailure(text: string, kind?: string): string {
  if (/ENOENT|was not found/i.test(text)) return 'Claude Code was not found. Install Claude Code, run `claude` in a terminal and sign in with /login, then select Check again.'
  if (kind === 'authentication_failed' || /not logged in|please run \/login|oauth token (?:has )?expired|invalid api key|authentication/i.test(text)) return 'Claude Code is not signed in. Run `claude` in a terminal, sign in with /login, then select Check again.'
  if (kind === 'rate_limit' || /usage limit|rate limit|limit reached|\b429\b/i.test(text)) return `Claude Code reported a usage limit: ${text.slice(0, 200)}`
  return text.slice(0, 400) || 'Claude Code stopped without a reply.'
}

/** Models occasionally send an object argument as JSON text; accept it only when it parses to an object. */
export function claudeCodeArguments(args: unknown): Record<string, unknown> {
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
  return match ? { type: 'image', source: { type: 'base64', media_type: match[1] as ImageType, data: match[2] } } : null
}
function clip(text: string) {
  return text.length <= MAX_RESULT_TEXT ? text : `${text.slice(0, MAX_RESULT_TEXT)}\n[Result truncated at ${MAX_RESULT_TEXT} characters. Narrow the request with response fields, summaries or pagination before drawing conclusions.]`
}

/** Convert the Agents service's dynamic tool reply into an MCP tool result. */
export function claudeCodeToolResult(packet: { result?: unknown; error?: { message?: string } }): ToolResult {
  if (packet.error) return { content: [{ type: 'text', text: packet.error.message || 'Tool call failed.' }], isError: true }
  const result = packet.result as { contentItems?: { type: string; text?: string; imageUrl?: string }[]; success?: boolean } | undefined
  const content: ToolResult['content'] = []
  for (const item of result?.contentItems ?? []) {
    if (item.type === 'inputText' && typeof item.text === 'string') content.push({ type: 'text', text: clip(item.text) })
    else if (item.type === 'inputImage' && typeof item.imageUrl === 'string') {
      const image = imageBlock(item.imageUrl)
      if (image?.type === 'image') content.push({ type: 'image', data: image.source.data, mimeType: image.source.media_type })
    }
  }
  if (!content.length) content.push({ type: 'text', text: '(no output)' })
  return { content, isError: result?.success === false }
}

/** Map the model rows Claude Code reports on initialize to the Agents catalog, one row per resolved model. */
export function claudeCodeModels(rows: unknown): NonNullable<AgentResult['data']> {
  const models: NonNullable<AgentResult['data']> = []
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue
    const { value, resolvedModel, displayName, supportedEffortLevels } = row as Record<string, unknown>
    if (value === 'default' || typeof displayName !== 'string') continue
    const id = typeof resolvedModel === 'string' && resolvedModel ? resolvedModel : typeof value === 'string' ? value : ''
    if (!/^[a-z0-9][a-z0-9.-]{0,99}$/i.test(id) || models.some(model => model.model === id)) continue
    const levels = Array.isArray(supportedEffortLevels) ? supportedEffortLevels.filter((level): level is string => typeof level === 'string' && level in efforts) : []
    models.push({ model: id, displayName: `Claude ${displayName.replace(/^Claude\s+/i, '')}`.slice(0, 100), inputModalities: ['text', 'image'],
      defaultReasoningEffort: levels.includes('medium') ? 'medium' : levels[0] ?? 'medium',
      supportedReasoningEfforts: levels.map(level => ({ reasoningEffort: level, description: efforts[level] })) })
  }
  return models
}

/** Print-mode flags shared by every Claude Code process: no user settings, plugins, skills, MCP servers or saved transcript. */
function printArguments(extra: string[]) {
  return ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--setting-sources', '', '--strict-mcp-config',
    '--no-session-persistence', '--disable-slash-commands', ...extra]
}

type Event = Record<string, any>
/** One `claude` process speaking stream-json, with request/response control messages. */
class ClaudeProcess {
  readonly child: ChildProcessWithoutNullStreams
  readonly exited: Promise<void>
  stderr = ''
  spawnError: NodeJS.ErrnoException | null = null
  private buffer = ''
  private controls = new Map<string, { resolve: (value: Event) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()

  constructor(command: Command, args: string[], cwd: string, private onEvent: (event: Event) => void) {
    this.child = spawn(command.file, [...command.args, ...args], { cwd, env: claudeCodeEnvironment(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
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
      for (const control of this.controls.values()) { clearTimeout(control.timer); control.reject(new Error(this.failureText() || 'Claude Code exited.')) }
      this.controls.clear()
    })
  }

  failureText() {
    if (this.spawnError) return this.spawnError.code === 'ENOENT' ? 'Claude Code was not found.' : this.spawnError.message
    return this.stderr.replace(/\s+/g, ' ').trim()
  }

  send(value: unknown) { if (!this.child.stdin.destroyed && this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(value)}\n`) }

  control(request: Record<string, unknown>): Promise<Event> {
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.controls.delete(id); reject(new Error(`Claude Code did not answer ${String(request.subtype)}.`)) }, CONTROL_TIMEOUT)
      this.controls.set(id, { resolve, reject, timer })
      this.send({ type: 'control_request', request_id: id, request })
    })
  }

  kill() { try { this.child.kill() } catch { /* Already stopped. */ } }

  private line(raw: string) {
    let event: Event
    try { event = JSON.parse(raw) } catch { return }
    if (event?.type === 'control_response') {
      const response = event.response ?? {}
      const control = this.controls.get(response.request_id)
      if (!control) return
      clearTimeout(control.timer)
      this.controls.delete(response.request_id)
      if (response.subtype === 'success') control.resolve(response.response ?? {})
      else control.reject(new Error(typeof response.error === 'string' ? response.error : 'Claude Code refused the request.'))
      return
    }
    this.onEvent(event)
  }
}

interface Session { id: string; model: string; effort?: string; process: ClaudeProcess; tools: DynamicTool[]; promptFile: string; webTools: Set<string> }
interface Turn { id: string; session: Session; pending: Set<string>; message: number; texts: Map<number, { id: string; text: string }>; failure?: { text: string; kind?: string } }

export class ClaudeCodeAuthError extends Error {}

/**
 * The Agents transport for Claude Code. It implements the subset of the app-server protocol the
 * Agents service uses, so tool permissions, approvals, run limits and history stay in the service.
 */
export class ClaudeCodeClient implements AgentTransport {
  private models: NonNullable<AgentResult['data']> = []
  private session: Session | null = null
  private turn: Turn | null = null
  private calls = new Map<string, (result: ToolResult) => void>()
  private closed = false

  constructor(private account: ClaudeCodeAccount, private directory: string, private receive: (packet: AgentPacket) => void, private disconnected: (error: string) => void) {}

  async start() { if (this.closed) throw new Error('Claude Code connection closed.') }

  async request(method: string, params: unknown): Promise<AgentResult> {
    if (this.closed) throw new Error('Claude Code is not connected.')
    const input = (params ?? {}) as Record<string, unknown>
    if (method === 'account/read') {
      const status = await this.account.status()
      if (!status.installed) throw new ClaudeCodeAuthError('Claude Code was not found. Install Claude Code, run `claude` in a terminal and sign in with /login, then select Check again.')
      if (!status.signedIn) throw new ClaudeCodeAuthError(status.error ?? 'Claude Code is not signed in. Run `claude` in a terminal, sign in with /login, then select Check again.')
      this.models = await this.listModels()
      if (!this.models.length) throw new Error('Claude Code did not list any models for this account. Update Claude Code, then select Check again.')
      // Only a provider marker reaches the service; the account email and organization stay in the CLI.
      return { account: { provider: CLAUDE_CODE_RUNTIME } }
    }
    if (method === 'model/list') return { data: this.models, nextCursor: null }
    if (method === 'modelProvider/capabilities/read') return { imageGeneration: false }
    if (method === 'thread/start') return this.startSession(input)
    if (method === 'turn/start') {
      const session = this.session
      if (!session || session.id !== input.threadId) throw new Error('The Claude Code conversation expired. Start a new chat.')
      if (this.turn) throw new Error('Claude Code is already working on this conversation.')
      const items = (input.input as { type: string; text?: string; url?: string }[] | undefined) ?? []
      const content: Content[] = []
      for (const item of items) {
        if (item.type !== 'image' || !item.url) continue
        const image = imageBlock(item.url)
        if (!image) throw new Error('Claude accepts PNG, JPEG, WebP or GIF images.')
        content.push(image)
      }
      for (const item of items) if (item.type === 'text' && item.text) content.push({ type: 'text', text: item.text })
      if (!content.length) throw new Error('Enter a message or attach an image.')
      if (typeof input.model === 'string' && input.model !== session.model && this.models.some(model => model.model === input.model)) {
        await session.process.control({ subtype: 'set_model', model: input.model })
        session.model = input.model
      }
      const effort = this.effort(session.model, input.effort)
      if (effort && effort !== session.effort) {
        await session.process.control({ subtype: 'apply_flag_settings', settings: { effortLevel: effort } })
        session.effort = effort
      }
      const turn: Turn = { id: randomUUID(), session, pending: new Set(), message: 0, texts: new Map() }
      this.turn = turn
      // Let the caller record the turn id before the first event arrives.
      setImmediate(() => { if (this.turn === turn) this.send(turn, content) })
      return { turn: { id: turn.id } }
    }
    if (method === 'turn/steer') {
      const turn = this.turn
      if (!turn || turn.id !== input.expectedTurnId) throw new Error('No active Claude Code turn to steer.')
      const text = ((input.input as { type: string; text?: string }[] | undefined) ?? []).filter(item => item.type === 'text' && item.text).map(item => item.text).join('\n')
      if (text) this.send(turn, [{ type: 'text', text }], 'next')
      return {}
    }
    throw new Error(`Claude Code does not support ${method}.`)
  }

  /** Receives the Agents service's replies to tool-call requests. */
  write(packet: unknown) {
    if (this.closed) throw new Error('Claude Code is not connected.')
    const reply = packet as { id?: unknown; result?: unknown; error?: { message?: string } }
    if (typeof reply.id !== 'string') return
    const resolve = this.calls.get(reply.id)
    if (!resolve) return
    this.calls.delete(reply.id)
    resolve(claudeCodeToolResult(reply))
  }

  /** End the running conversation, for example when the chat moves to another CLI. */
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

  /** Read the account's models with control requests only: no prompt is sent and no inference runs. */
  private async listModels() {
    const command = this.account.command()
    if (!command) throw new ClaudeCodeAuthError('Claude Code was not found. Install Claude Code, run `claude` in a terminal and sign in with /login, then select Check again.')
    mkdirSync(this.directory, { recursive: true, mode: 0o700 })
    const probe = new ClaudeProcess(command, printArguments(['--tools', '']), this.directory, () => {})
    try {
      const response = await Promise.race([probe.control({ subtype: 'initialize' }), probe.exited.then(() => { throw new Error(probe.failureText() || 'Claude Code exited before listing models.') })])
      return claudeCodeModels(response.models)
    } catch (error) {
      throw new Error(claudeCodeFailure(error instanceof Error ? error.message : String(error)))
    } finally { probe.kill() }
  }

  private async startSession(input: Record<string, unknown>): Promise<AgentResult> {
    const command = this.account.command()
    if (!command) throw new ClaudeCodeAuthError('Claude Code was not found. Install Claude Code, run `claude` in a terminal and sign in with /login, then select Check again.')
    const model = typeof input.model === 'string' && this.models.some(entry => entry.model === input.model) ? input.model : this.models[0]?.model
    if (!model) throw new Error('Connect Claude Code before starting a conversation.')
    const effort = this.effort(model, input.effort) ?? this.effort(model, this.models.find(entry => entry.model === model)?.defaultReasoningEffort)
    this.endThread()
    mkdirSync(this.directory, { recursive: true, mode: 0o700 })
    const promptFile = path.join(this.directory, `system-${randomUUID()}.md`)
    await writeFile(promptFile, `${String(input.baseInstructions ?? '')}\n\n${claudeCodeInstructions}`, { mode: 0o600 })
    const tools = ((input.dynamicTools as DynamicTool[] | undefined) ?? []).filter(tool => typeof tool?.name === 'string')
    // Only web research and Budget Terminal tools exist and are pre-approved; dontAsk denies anything else.
    // The service still validates, permission-checks and (where needed) asks the user about every tool call.
    const args = printArguments(['--include-partial-messages', '--tools', WEB_TOOLS.join(','), '--allowedTools', [`mcp__${SERVER}`, ...WEB_TOOLS].join(','),
      '--permission-mode', 'dontAsk', '--mcp-config', JSON.stringify({ mcpServers: { [SERVER]: { type: 'sdk', name: SERVER } } }),
      '--model', model, ...(effort ? ['--effort', effort] : []), '--system-prompt-file', promptFile])
    let session: Session | null = null
    const cli = new ClaudeProcess(command, args, this.directory, event => { if (session) this.event(session, event) })
    session = { id: randomUUID(), model, effort, process: cli, tools, promptFile, webTools: new Set() }
    this.session = session
    const started = session
    void cli.exited.then(() => this.ended(started))
    try {
      await Promise.race([cli.control({ subtype: 'initialize' }), cli.exited.then(() => { throw new Error(cli.failureText() || 'Claude Code exited while starting.') })])
    } catch (error) {
      if (this.session === started) this.closeSession()
      throw new Error(claudeCodeFailure(error instanceof Error ? error.message : String(error)))
    }
    return { thread: { id: started.id }, model, reasoningEffort: effort ?? null }
  }

  private closeSession() {
    for (const resolve of this.calls.values()) resolve({ content: [{ type: 'text', text: 'The run stopped.' }], isError: true })
    this.calls.clear()
    const session = this.session
    this.session = null
    if (!session) return
    session.process.kill()
    void rm(session.promptFile, { force: true }).catch(() => {})
  }

  private ended(session: Session) {
    void rm(session.promptFile, { force: true }).catch(() => {})
    if (this.session !== session) return
    this.session = null
    const turn = this.turn
    const failure = turn?.failure
    const reason = failure ? claudeCodeFailure(failure.text, failure.kind) : claudeCodeFailure(session.process.failureText() || 'Claude Code ended the session. Select Connect to continue.')
    if (turn) this.finish(turn, 'failed', reason)
    if (!this.closed) this.disconnected(reason)
  }

  private send(turn: Turn, content: Content[], priority?: 'next') {
    const uuid = randomUUID()
    turn.pending.add(uuid)
    turn.session.process.send({ type: 'user', uuid, session_id: '', parent_tool_use_id: null, message: { role: 'user', content }, ...(priority ? { priority } : {}) })
  }

  private emit(turn: Turn, method: string, params: NonNullable<AgentPacket['params']>) {
    if (this.turn !== turn) return
    this.receive({ method, params: { threadId: turn.session.id, turnId: turn.id, ...params } })
  }

  private finish(turn: Turn, status: 'completed' | 'failed', message?: string) {
    if (this.turn !== turn) return
    for (const id of turn.session.webTools) this.emit(turn, 'item/completed', { item: { id, type: 'webSearch', status: 'completed' } })
    turn.session.webTools.clear()
    this.emit(turn, 'turn/completed', { turn: { id: turn.id, status, ...(message ? { error: { message } } : {}) } })
    this.turn = null
  }

  private event(session: Session, event: Event) {
    if (event.type === 'control_request') { this.control(session, event); return }
    if (this.session !== session) return
    const turn = this.turn
    if (!turn || turn.session !== session) return
    // Sub-agents are off; ignore anything nested defensively.
    if (event.parent_tool_use_id) return
    if (event.type === 'stream_event') {
      const value = event.event ?? {}
      const key = (index: number) => `${turn.id}:${turn.message}:${index}`
      if (value.type === 'message_start') { turn.message++; turn.texts.clear() }
      else if (value.type === 'content_block_start') {
        const block = value.content_block ?? {}
        if (block.type === 'text') turn.texts.set(value.index, { id: key(value.index), text: '' })
        else if (block.type === 'thinking' || block.type === 'redacted_thinking') this.emit(turn, 'item/started', { item: { id: key(value.index), type: 'reasoning' } })
      } else if (value.type === 'content_block_delta' && value.delta?.type === 'text_delta' && typeof value.delta.text === 'string') {
        const entry = turn.texts.get(value.index)
        if (entry) { entry.text += value.delta.text; this.emit(turn, 'item/agentMessage/delta', { itemId: entry.id, delta: value.delta.text }) }
      } else if (value.type === 'content_block_stop') {
        const entry = turn.texts.get(value.index)
        if (entry) { turn.texts.delete(value.index); this.emit(turn, 'item/completed', { item: { id: entry.id, type: 'agentMessage', text: entry.text } }) }
      }
      return
    }
    if (event.type === 'assistant') {
      if (typeof event.error === 'string') {
        const content = event.message?.content
        turn.failure = { kind: event.error, text: Array.isArray(content) ? content.filter((part: Event) => part?.type === 'text').map((part: Event) => String(part.text)).join(' ') : event.error }
      }
      for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
        if (block?.type === 'tool_use' && WEB_TOOLS.includes(block.name) && !session.webTools.has(block.id)) {
          session.webTools.add(block.id)
          this.emit(turn, 'item/started', { item: { id: block.id, type: 'webSearch' } })
        }
      }
      return
    }
    if (event.type === 'user') {
      for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
        if (block?.type !== 'tool_result' || !session.webTools.has(block.tool_use_id)) continue
        session.webTools.delete(block.tool_use_id)
        this.emit(turn, 'item/completed', { item: { id: block.tool_use_id, type: 'webSearch', status: block.is_error ? 'failed' : 'completed' } })
      }
      return
    }
    if (event.type === 'result') {
      const consumed: unknown = event.user_message_uuids ?? (event.user_message_uuid ? [event.user_message_uuid] : null)
      if (Array.isArray(consumed)) for (const uuid of consumed) turn.pending.delete(String(uuid))
      // A steering message the CLI ran as its own turn produces a second result; wait for it.
      if (Array.isArray(consumed) && turn.pending.size && !event.is_error) return
      if (event.subtype === 'success' && !event.is_error && !turn.failure) { this.finish(turn, 'completed'); return }
      const detail = turn.failure?.text || (typeof event.result === 'string' && event.result) || (event.subtype === 'error_max_turns' ? 'Claude Code reached its turn limit. Use Continue research.' : Array.isArray(event.errors) ? event.errors.join(' ') : '')
      this.finish(turn, 'failed', claudeCodeFailure(detail || 'Claude Code could not complete this request.', turn.failure?.kind))
    }
  }

  /** Requests from the CLI. Only MCP messages for the Budget Terminal server are answered; anything else is refused. */
  private control(session: Session, event: Event) {
    const request = event.request ?? {}
    const respond = (response: Record<string, unknown>) => session.process.send({ type: 'control_response', response: { subtype: 'success', request_id: event.request_id, response } })
    if (request.subtype !== 'mcp_message' || request.server_name !== SERVER || !request.message || typeof request.message !== 'object') {
      session.process.send({ type: 'control_response', response: { subtype: 'error', request_id: event.request_id, error: 'Budget Terminal does not support this request.' } })
      return
    }
    const message = request.message as { id?: string | number; method?: string; params?: Record<string, any> }
    const reply = (body: Record<string, unknown>) => respond({ mcp_response: { jsonrpc: '2.0', id: message.id, ...body } })
    if (message.method === 'initialize') reply({ result: { protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SERVER, version: '0.1.0' } } })
    else if (message.id === undefined) respond({ mcp_response: {} })
    else if (message.method === 'ping') reply({ result: {} })
    else if (message.method === 'tools/list') reply({ result: { tools: session.tools.map(tool => ({
      name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema,
      ...(tool.name.startsWith('budget_terminal_') && !coreTools.has(tool.name) ? {} : { _meta: { 'anthropic/alwaysLoad': true } }),
    })) } })
    else if (message.method === 'tools/call') {
      const turn = this.turn
      const name = String(message.params?.name ?? '')
      if (this.session !== session || !turn || turn.session !== session || !session.tools.some(tool => tool.name === name)) {
        reply({ result: { content: [{ type: 'text', text: 'No active Budget Terminal run.' }], isError: true } })
        return
      }
      const id = `claude-code-${randomUUID()}`
      this.calls.set(id, result => reply({ result }))
      this.receive({ id, method: 'item/tool/call', params: { threadId: session.id, turnId: turn.id, tool: name, arguments: claudeCodeArguments(message.params?.arguments) } })
    } else reply({ error: { code: -32601, message: 'Method not found' } })
  }
}
