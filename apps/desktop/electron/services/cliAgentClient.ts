import { agentRuntimeLabels, agentRuntimeOf, type AgentRuntime } from '../shared/agents.js'
import type { AgentPacket, AgentResult, AgentTransport } from './agentTransport.js'

type Model = NonNullable<AgentResult['data']>[number]
type Factory = (receive: (packet: AgentPacket) => void, disconnected: (error: string) => void) => AgentTransport & { endThread?: () => void }
interface Backend { runtime: AgentRuntime; transport: ReturnType<Factory>; models: Model[]; ready: boolean }

/** Version numbers in a model id, ignoring a dated snapshot suffix: claude-haiku-4-5-20251001 → [4, 5], gpt-6.1-luna → [6, 1]. */
export function modelVersion(id: string): number[] {
  return (id.replace(/-\d{8}$/, '').match(/\d+/g) ?? []).map(Number)
}
/** Newest first. At equal versions the undated id wins over a dated snapshot. */
export function compareModelVersions(a: { model: string }, b: { model: string }): number {
  const [left, right] = [modelVersion(a.model), modelVersion(b.model)]
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (right[index] ?? -1) - (left[index] ?? -1)
    if (difference) return difference
  }
  return a.model.length - b.model.length
}

/** Agents offer each CLI's newest low-cost model only. Every downloaded local model is offered. Grok's coding models are excluded. */
const LOW_TIER: Record<AgentRuntime, RegExp> = { 'claude-code': /^claude-haiku-\d/i, codex: /^gpt-\d+(?:\.\d+)*-luna$/i, grok: /^grok-(?!code(?:-|$)).*(?:fast|mini)(?:-|$)/i, local: /.+/ }
const MISSING_MODEL: Record<AgentRuntime, string> = {
  'claude-code': 'Claude Code did not list a Haiku model for this account. Update Claude Code, then select Check again.',
  codex: 'Codex did not list a Luna model for this account. Update Codex, then select Check again.',
  grok: 'Grok did not list a fast or mini model for this account. Update Grok, then select Check again.',
  local: 'There is no local model on this computer yet. Open Settings → Labs → Local agent and download one.',
}
export function cliAgentModels(runtime: AgentRuntime, models: readonly Model[]): Model[] {
  if (runtime === 'local') return models.filter(model => !model.hidden)
  const newest = models.filter(model => !model.hidden && LOW_TIER[runtime].test(model.model)).sort(compareModelVersions)[0]
  return newest ? [newest] : []
}

/** The order runtimes are offered in. With no saved choice, Agents start on the first one connected: Claude Haiku, then Codex Luna, then Grok, then a local model. */
const RUNTIMES: AgentRuntime[] = ['claude-code', 'codex', 'grok', 'local']

/**
 * One Agents transport over Claude Code, Codex, Grok Build and local models. Model ids carry their runtime
 * (`claude-code/claude-haiku-5-5`, `codex/gpt-6-luna`, `grok/grok-4-1-fast`, `local/Qwen3.5-9B-Q4_K_M`), a conversation runs on
 * the runtime of its model, and tool-call replies are routed back to the runtime that asked.
 * A runtime that is missing or signed out is skipped; Agents connect as long as one of them is
 * ready. The Agents service starts a new conversation when the selected model moves to another runtime.
 */
export class CliAgentClient implements AgentTransport {
  private backends: Backend[]
  private active: Backend | null = null
  private calls = new Map<string, Backend>()
  private closed = false

  constructor(factories: Record<AgentRuntime, Factory>, private receive: (packet: AgentPacket) => void, private disconnected: (error: string) => void) {
    this.backends = RUNTIMES.map(runtime => {
      const backend = { runtime, models: [], ready: false } as unknown as Backend
      backend.transport = factories[runtime](packet => this.forward(backend, packet), error => this.lost(backend, error))
      return backend
    })
  }

  async start() { if (this.closed) throw new Error('Agents connection closed.') }

  async request(method: string, params: unknown): Promise<AgentResult> {
    if (this.closed) throw new Error('Agents are not connected.')
    const input = (params ?? {}) as Record<string, unknown>
    if (method === 'account/read') {
      const failures = await Promise.all(this.backends.map(async backend => {
        try {
          await backend.transport.start()
          const account = await backend.transport.request('account/read', {})
          if (!account.account) throw new Error(`${agentRuntimeLabels[backend.runtime]} is not signed in.`)
          const listed: Model[] = []
          let cursor: string | null = null
          do {
            const page: AgentResult = await backend.transport.request('model/list', { limit: 50, includeHidden: false, cursor })
            listed.push(...page.data ?? [])
            cursor = page.nextCursor ?? null
          } while (cursor)
          backend.models = cliAgentModels(backend.runtime, listed)
          if (!backend.models.length) throw new Error(MISSING_MODEL[backend.runtime])
          backend.ready = true
          return ''
        } catch (error) {
          backend.ready = false
          backend.models = []
          return error instanceof Error ? error.message : String(error)
        }
      }))
      if (this.closed) throw new Error('Agents connection closed.')
      if (!this.backends.some(backend => backend.ready)) {
        throw new Error(`None of Claude Code, Codex, Grok or a local model is ready. ${failures.filter(Boolean).join(' ')}`.trim())
      }
      return { account: { provider: 'cli' } }
    }
    if (method === 'model/list') {
      return { data: this.backends.filter(backend => backend.ready).flatMap(backend => backend.models.map(model => ({
        ...model, model: `${backend.runtime}/${model.model}`, displayName: `${model.displayName} · ${agentRuntimeLabels[backend.runtime]}` }))), nextCursor: null }
    }
    if (method === 'modelProvider/capabilities/read') return { imageGeneration: false }
    if (method === 'thread/start') {
      const requested = typeof input.model === 'string' ? this.resolve(input.model) : null
      const backend = requested?.backend ?? this.backends.find(entry => entry.ready)
      if (!backend?.ready) throw new Error('Connect Claude Code, Codex, Grok or a local model before starting a conversation.')
      const model = requested?.model ?? backend.models[0]?.model
      for (const other of this.backends) if (other !== backend) other.transport.endThread?.()
      this.active = backend
      const result = await backend.transport.request('thread/start', { ...input, model })
      if (this.active !== backend) throw new Error('The conversation was replaced.')
      return { ...result, model: `${backend.runtime}/${result.model ?? model}` }
    }
    if (method === 'turn/start' || method === 'turn/steer') {
      const backend = this.active
      if (!backend) throw new Error('The conversation expired. Start a new chat.')
      const requested = typeof input.model === 'string' ? this.resolve(input.model) : null
      if (requested && requested.backend !== backend) throw new Error(`This conversation runs on ${agentRuntimeLabels[backend.runtime]}. Start a new chat to switch to ${agentRuntimeLabels[requested.backend.runtime]}.`)
      return backend.transport.request(method, { ...input, ...(requested ? { model: requested.model } : {}) })
    }
    throw new Error(`Agents do not support ${method}.`)
  }

  /** Replies to tool-call requests go back to the CLI that asked. */
  write(packet: unknown) {
    if (this.closed) throw new Error('Agents are not connected.')
    const id = (packet as { id?: unknown }).id
    const backend = id === undefined ? this.active : this.calls.get(String(id))
    if (id !== undefined) this.calls.delete(String(id))
    if (!backend) return
    backend.transport.write(packet)
  }

  endThread() {
    this.active = null
    for (const backend of this.backends) backend.transport.endThread?.()
  }

  close() {
    this.closed = true
    this.active = null
    this.calls.clear()
    for (const backend of this.backends) backend.transport.close()
  }

  private resolve(id: string) {
    const runtime = agentRuntimeOf(id)
    const backend = this.backends.find(entry => entry.runtime === runtime && entry.ready)
    if (!runtime || !backend) return null
    const model = id.slice(runtime.length + 1)
    return backend.models.some(entry => entry.model === model) ? { backend, model } : null
  }

  private forward(backend: Backend, packet: AgentPacket) {
    if (this.closed) return
    if (packet.id !== undefined && packet.method) this.calls.set(String(packet.id), backend)
    this.receive(packet)
  }

  /** A CLI that stops is dropped. Agents disconnect only when it was running the conversation. */
  private lost(backend: Backend, error: string) {
    backend.ready = false
    if (this.closed || this.active !== backend) return
    this.active = null
    this.disconnected(error)
  }
}
