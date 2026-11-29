import type { AgentImageArtifact } from './agentImageArtifacts.js'
import type { AgentPortfolioProposal } from './agentPortfolio.js'
import type { AgentWorkspaceState } from './agentWorkspace.js'
import type { AgentRun } from './agentRuns.js'
import type { TelegramCommand, TelegramHistoryState, TelegramState } from './telegram.js'

export interface AgentImage { name: string; dataUrl: string }

/**
 * Agents chat, trackers, monitoring and Telegram research run on the user's own signed-in CLIs:
 * Codex and Claude Code. Model ids carry the CLI as a prefix, such as `codex/gpt-6-luna`.
 */
export type AgentRuntime = 'codex' | 'claude-code'
export const agentRuntimeLabels: Record<AgentRuntime, string> = { codex: 'Codex', 'claude-code': 'Claude Code' }
export const agentRuntimeOf = (model?: string | null): AgentRuntime | null => {
  const prefix = model?.split('/')[0]
  return prefix === 'codex' || prefix === 'claude-code' ? prefix : null
}
/** The CLI behind a model, or both names before a model is known. */
export const agentRuntimeLabel = (model?: string | null) => {
  const runtime = agentRuntimeOf(model)
  return runtime ? agentRuntimeLabels[runtime] : 'Codex or Claude Code'
}
/** Install and sign-in state of one CLI. Only a plan or sign-in method is kept; never the account email. */
export interface CliStatus { installed: boolean; signedIn: boolean; plan?: string; error?: string }
export interface CliAgentsState { codex?: CliStatus; claudeCode?: CliStatus }

export interface AgentMessage {
  run?: AgentRun
  images?: string[]
  imageArtifacts?: AgentImageArtifact[]
  imageStatus?: 'generating' | 'ready' | 'failed'
  id: string
  role: 'user' | 'assistant' | 'activity'
  text: string
  at: number
}

export interface AgentNavigation {
  id: string
  page: string
  symbol?: string
}

export type AgentActivity = 'idle' | 'connecting' | 'thinking' | 'researching' | 'working' | 'responding' | 'generating' | 'done' | 'stopped' | 'error'

export interface AgentsState extends AgentWorkspaceState {
  cli?: CliAgentsState
  telegram?: TelegramState
  telegramHistory?: TelegramHistoryState
  runLimitMinutes?: number
  activity?: AgentActivity
  imageGeneration?: boolean | null
  portfolioProposal: AgentPortfolioProposal | null
  model: string | null
  thinking: string | null
  models: AgentModel[]
  connected: boolean
  busy: boolean
  autonomy: boolean
  objective: string
  intervalMinutes: number
  runsRemaining: number
  nextRunAt: number | null
  messages: AgentMessage[]
  error: string
  navigation: AgentNavigation | null
}

export interface AgentModel {
  supportsImages: boolean
  id: string
  name: string
  defaultThinking: string
  thinkingModes: { id: string; description: string }[]
}

export type AgentsCommand =
  | TelegramCommand
  | { type: 'cliCheck' }
  | { type: 'continueResearch'; runId: string }
  | { type: 'configureRun'; minutes: number }
  | { type: 'configure'; model: string; thinking: string | null }
  | { type: 'connect' }
  | { type: 'send'; text: string; images?: AgentImage[] }
  | { type: 'portfolioDecision'; id: string; approve: boolean }
  | { type: 'stop' }
  | { type: 'newChat' }
  | { type: 'openChat'; id: string }
  | { type: 'deleteChat'; id: string }
  | { type: 'readNotifications'; id?: string }
  | { type: 'deleteNotification'; id: string }
  | { type: 'trackerEnabled'; id: string; enabled: boolean }
  | { type: 'deleteTracker'; id: string }
  | { type: 'autonomy'; enabled: boolean; objective?: string; intervalMinutes?: number; runs?: number }
  | { type: 'navigationResult'; id: string; error?: string }
