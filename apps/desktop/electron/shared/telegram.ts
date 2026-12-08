import { z } from 'zod'
import type { AgentConversation, AgentConversationSummary } from './agentWorkspace.js'

/** Keep Telegram prose readable without changing URL fragments or numeric facts. */
export function formatTelegramText(text: string) {
  return text.split(/(https?:\/\/[^\s<>*]+)/g).map((part, index) => index % 2 ? part : part
    .replace(/[*#]/g, '')
    .replace(/[ \t]*—[ \t]*/g, ', '))
    .join('').split('\n').map(line => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export interface TelegramState {
  configured: boolean
  enabled: boolean
  receive: boolean
  connected: boolean
  bot: string
  chatId: string
  error: string
}

export type TelegramCommand =
  | { type: 'telegramViewChat'; id: string | null }
  | { type: 'telegramDeleteChat'; id: string }
  | { type: 'telegramCheck' }
  | { type: 'telegramConfigure'; token?: string; chatId: string; enabled: boolean; receive: boolean }
  | { type: 'telegramTest' }
  | { type: 'telegramDisconnect' }

/** Telegram setup commands the phone may send. Chat history stays on the computer. */
export const mobileTelegramCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('telegramConfigure'), token: z.string().max(200).optional(), chatId: z.string().max(20), enabled: z.boolean(), receive: z.boolean() }).strict(),
  z.object({ type: z.literal('telegramCheck') }).strict(),
  z.object({ type: z.literal('telegramTest') }).strict(),
  z.object({ type: z.literal('telegramDisconnect') }).strict(),
])
export type MobileTelegramCommand = z.infer<typeof mobileTelegramCommandSchema>

/** What the phone Agents page reads: the bot to open once receiving is on, the credential-free setup state and the last command's failure. */
export interface MobileTelegram {
  bot: string
  telegram: TelegramState
  error: string
}

// Only locally authored, credential-free messages may escape Telegram's transport.
export class TelegramError extends Error {
  constructor(message: string, readonly statusCode?: number) { super(message) }
}

export interface TelegramHistoryState {
  history: AgentConversationSummary[]
  currentChatId: string | null
  busy: boolean
  selected: Pick<AgentConversation, 'id' | 'title' | 'messages'> | null
  error: string
}
