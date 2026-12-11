import { z } from 'zod'
import { TelegramError } from './telegram.js'

export const agentToolRunSchema = z.object({
  name: z.string().max(120), startedAt: z.number().nonnegative(),
  durationMs: z.number().nonnegative().optional(), attempts: z.number().int().min(1).max(3),
  /** `rejected`: the tool refused the call's arguments before or after reading data, so the agent can correct and retry. */
  status: z.enum(['running', 'succeeded', 'partial', 'failed', 'rejected', 'timedOut', 'cancelled']),
  error: z.string().max(300).optional(),
}).strict()
export const agentRunSchema = z.object({
  id: z.string().max(100), startedAt: z.number().nonnegative(), endedAt: z.number().nonnegative().optional(),
  status: z.enum(['running', 'completed', 'partial', 'failed', 'stopped']),
  limitMinutes: z.number().int().min(5).max(30), wrappingUp: z.boolean(),
  error: z.string().max(300).optional(), runtimeRetries: z.number().int().nonnegative(),
  tools: z.array(agentToolRunSchema).max(80),
}).strict()
export type AgentRun = z.infer<typeof agentRunSchema>

/** Short runs stay in seconds. A leading "0m" makes a 12 second fetch look longer than it was. */
export function formatAgentDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  if (!minutes) return `${seconds}s`
  return `${minutes}m ${seconds % 60}s`
}
export type AgentToolRun = z.infer<typeof agentToolRunSchema>

// Checkpoints stay in the private workspace file, never in polled state/history summaries.
export const agentCheckpointSchema = z.object({
  runId: z.string().max(100), request: z.string().max(20_000),
  results: z.array(z.object({ tool: z.string().max(120), at: z.number().nonnegative(), json: z.string().max(16_000) }).strict()).max(8),
}).strict().refine(value => value.results.reduce((size, result) => size + result.json.length, 0) <= 48_000, 'Research checkpoint is too large.')
export type AgentCheckpoint = z.infer<typeof agentCheckpointSchema>

/**
 * The model sent arguments a tool refused: schema validation, unknown response fields or
 * collections, or an expired snapshot. Nothing is wrong with the provider; the model can retry.
 */
export function agentArgumentsRejected(error: unknown): boolean {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
  return code === 'INVALID_ARGUMENTS' || code === 'UNKNOWN_TOOL'
}

/**
 * A run covers everything it asked for unless a call ended without data. A rejected call no
 * longer counts once a later call to the same tool succeeded: the model corrected its arguments.
 */
export function agentRunIncomplete(tools: readonly AgentToolRun[]): boolean {
  return tools.some((tool, index) => tool.status !== 'succeeded' && !(tool.status === 'rejected'
    && tools.slice(index + 1).some(later => later.name === tool.name && (later.status === 'succeeded' || later.status === 'partial'))))
}

/** Persist fixed diagnostic categories, never arbitrary provider text, URLs, arguments or secrets. */
export function agentFailureReason(error: unknown): string {
  if (error instanceof TelegramError) return error.message.slice(0, 300)
  if (agentArgumentsRejected(error)) return 'The tool rejected these arguments. The agent can retry with corrected arguments.'
  const text = error instanceof Error ? error.message : String(error)
  // Keep the fixed local model status lines the local client already wrote (including HTTP codes it formats).
  // They name the next step without provider payloads; the generic fallback hid why a local run stopped.
  // Check before "stopped" / "without an answer" categories so local wording is not rewritten.
  if (/\blocal model\b/i.test(text) && !/https?:\/\/|api[_-]?key|token|authorization|bearer\s+\S+/i.test(text)) {
    return text.replace(/\s+/g, ' ').trim().slice(0, 300)
  }
  if (/run reached its .*minute limit/i.test(text)) return 'The run reached its time limit.'
  if (/80-tool limit/i.test(text)) return 'The run reached its tool limit.'
  if (/without (an answer|a response)/i.test(text)) return 'The provider completed without an answer.'
  if (/sign.in|unauthori[sz]ed|authentication|\b401\b|api.?key|credential/i.test(text)) return 'Sign in to Claude Code or Codex again in Agents, or choose a local model, then continue research.'
  if (/429|rate.?limit|quota|allowance|usage.?limit/i.test(text)) return 'The CLI plan rate or usage limit was reached.'
  if (/permission|denied|forbidden|\b403\b/i.test(text)) return 'Access was denied. Review local permissions.'
  if (/timed? ?out|timeout|deadline/i.test(text)) return 'The research request timed out.'
  if (/abort|cancel|stopped|budget ended/i.test(text)) return 'The research request was cancelled.'
  if (/disconnect|connection|ECONN|EPIPE|fetch failed|network|socket|process exited/i.test(text)) {
    const code = text.match(/process exited \(code (-?\d+)/i)?.[1]
    return code ? `The agent runtime disconnected (exit code ${code}).` : 'The connection was interrupted.'
  }
  if (/\b50[0234]\b|temporar|unavailable|overloaded/i.test(text)) return 'Claude Code, Codex, Grok or the local model is temporarily unavailable.'
  return 'The request failed. Continue research or check the Claude Code, Codex, Grok or the local model connection.'
}

export function transientResearchFailure(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error)
  // Permission, validation and quota failures need user action, not automatic retries.
  return !/quota|allowance|usage.?limit|unauthori[sz]ed|forbidden|denied|permission|invalid|\b40[0134]\b/i.test(text)
    && /429|rate.?limit|\b50[0234]\b|temporar|unavailable|overloaded|timeout|timed out|ECONN|EPIPE|fetch failed|network|socket/i.test(text)
}

export function researchToolTimeout(name: string): number {
  if (/quant_scan|technical_scan/.test(name)) return 5 * 60_000
  if (/options_expirations|defeatbeta/.test(name)) return 3 * 60_000
  return 60_000
}
