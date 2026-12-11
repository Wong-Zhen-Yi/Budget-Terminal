import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { agentQuickPrompts } from '../shared/agentPrompts.js'
import type { TelegramState } from '../shared/telegram.js'
import { formatTelegramText, TelegramError } from '../shared/telegram.js'
import { agentsChanged, observableStatus } from './liveStatusEvents.js'
import type { Envelope } from '../shared/contract.js'
import type { ScreenshotPayload } from '../shared/screenshot.js'

export const telegramCommands = [
  { command: 'new', description: 'Start a fresh chat: /new [question]' },
  { command: 'model', description: 'Choose a model, then its reasoning level' },
  { command: 'prompts', description: 'Choose a pre-written research prompt' },
  { command: 'mobile', description: 'Turn on Mobile Access and get the private link' },
  { command: 'restart', description: 'Restart Budget Terminal' },
]
export type TelegramResearchCommand = 'model' | 'reasoning'
const availableCommands = `Available commands: ${telegramCommands.map(({ command }) => `/${command}`).join(', ')}. Ask naturally for a screenshot of a page.`
const help = 'Budget Terminal research agent.\n' + telegramCommands.map(command => `/${command.command} — ${command.description}`).join('\n')
  + '\nMessages retain context in the current Telegram chat, including after app restart. /new keeps old chats in history but starts without their conversation context. Keep Budget Terminal running on the computer. Saved-data edits and page screenshots require the desktop window. Commands run after any current answer finishes.'

export const telegramConfigSchema = z.object({
  token: z.string().regex(/^\d+:[A-Za-z0-9_-]{20,}$/),
  chatId: z.string().regex(/^[1-9]\d{0,15}$/),
  enabled: z.boolean(), receive: z.boolean(), offset: z.number().int().nonnegative().default(0),
}).strict()
export type TelegramConfig = z.infer<typeof telegramConfigSchema>
interface TelegramMessage { message_id?: number; date: number; text?: string; chat: { id: number; type: string }; from?: { id: number; is_bot?: boolean } }
interface Update {
  update_id: number
  message?: TelegramMessage
  callback_query?: { id: string; data?: string; from: { id: number; is_bot?: boolean }; message?: TelegramMessage }
}
export interface TelegramPickerChoice { id: string; name: string; current: boolean }
export interface TelegramModelChoice extends TelegramPickerChoice { reasoning: TelegramPickerChoice[] }
type InlineKeyboard = { inline_keyboard: { text: string; callback_data: string }[][] }
type PickerKind = 'model' | 'reasoning' | 'prompt'
type PickerChoice = { label: string; value: string }
type Picker = { nonce: string; prefix: 'm' | 'p'; choices: PickerChoice[]; kind: PickerKind; modelId?: string; expiresAt: number; messageId?: number }

function modelPickerChoices(choices: TelegramPickerChoice[]): PickerChoice[] {
  return choices.map(({ id, name, current }) => ({ label: `${name || id}${current ? ' (current)' : ''}`, value: id }))
}

interface Options {
  load: () => Promise<unknown>
  save: (config: TelegramConfig | null) => Promise<void>
  reply: (text: string, signal: AbortSignal) => Promise<string>
  reset: () => Promise<void>
  command?: (command: TelegramResearchCommand, argument: string) => Promise<string>
  models?: () => Promise<TelegramModelChoice[]>
  mobileLink?: (activate: boolean) => Promise<string>
  restart?: () => void
  screenshot?: (page: string, signal: AbortSignal) => Promise<Envelope<ScreenshotPayload>>
  fetch?: typeof fetch
  retryBaseMs?: number
}

/** Single private home chat, explicit allowlist, outbound-only HTTP and no token in diagnostics. */
export class TelegramService {
  private config: TelegramConfig | null = null
  private currentState: TelegramState = observableStatus({ configured: false, enabled: false, receive: false, connected: false, bot: '', chatId: '', error: '' }, agentsChanged)
  private get state() { return this.currentState }
  private set state(value: TelegramState) { this.currentState = observableStatus(value, agentsChanged); agentsChanged() }
  private controller = new AbortController()
  private loop: Promise<void> | null = null
  private sending = false
  private activeUpdates = 0
  private lastActivityAt = 0
  private photosSent = 0
  private deliveryError = ''
  private menuError = ''
  private picker: Picker | null = null
  constructor(private options: Options) {}
  snapshot() { return { ...this.state } }
  /** True when the saved settings enable incoming Telegram polling. */
  receiving() { return Boolean(this.config?.enabled && this.config?.receive) }
  /** True when no message send or authorized Telegram command/research run is active and recent activity has settled. */
  isIdle(quietMs: number, now = Date.now()) {
    return !this.sending && this.activeUpdates === 0 && now - this.lastActivityAt >= quietMs
  }
  async initialize() {
    try {
      const saved = await this.options.load()
      if (saved) { this.config = telegramConfigSchema.parse(saved); await this.start() }
    } catch { this.state.error = 'Telegram settings could not be opened. Re-enter your settings to reconnect.' }
  }
  private async api<T>(method: string, body: object, signal = this.controller.signal, config = this.config): Promise<T> {
    if (!config) throw new Error('Configure Telegram in Agents first.')
    try {
      const response = await (this.options.fetch ?? fetch)(`https://api.telegram.org/bot${config.token}/${method}`, {
        method: 'POST', ...(body instanceof FormData ? { body } : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]), redirect: 'error',
      })
      const result = await response.json() as { ok: boolean; result: T; error_code?: number; description?: string }
      if (!response.ok || !result.ok) {
        const code = result.error_code ?? response.status
        // Match provider reasons, but never expose raw descriptions or URLs.
        const reason = String(result.description ?? '').toLowerCase()
        const advice = code === 401 || code === 404 ? 'The bot token was rejected. Update the token from BotFather.'
          : code === 409 ? 'Another gateway or webhook is using this bot. Stop the other gateway or use a separate bot token.'
            : code === 429 ? 'Telegram rate limit reached. Wait before trying again.'
              : reason.includes('blocked') ? 'Your bot is blocked. Unblock it in Telegram and send /start.'
                : reason.includes('chat not found') || reason.includes('initiate conversation') ? 'The private chat is unavailable to this bot. Check your personal numeric user ID, open this exact bot in Telegram, and send /start.'
                  : reason.includes('bots') ? 'The recipient is a bot. Enter your personal numeric Telegram user ID, not the bot ID.'
                    : code === 403 ? 'Telegram denied access to this chat. Check the user ID and unblock/start this exact bot.'
                      : 'Telegram rejected the request. Check the bot and private chat settings.'
        throw new TelegramError(`Telegram ${method} failed (${code}). ${advice}`, code)
      }
      return result.result
    } catch (error) {
      // Fetch errors may contain the credential-bearing URL; never propagate them.
      if (error instanceof TelegramError) throw error
      throw new TelegramError('Telegram request could not complete. Check connectivity; delivery may be uncertain. Do not resend automatically.')
    }
  }
  async configure(input: { token?: string; chatId: string; enabled: boolean; receive: boolean }) {
    if (this.sending) throw new Error('Wait for the current Telegram delivery before changing settings.')
    const parsed = telegramConfigSchema.safeParse({ ...input, token: input.token || this.config?.token, offset: 0 })
    if (!parsed.success) throw new Error('Enter a valid BotFather token and your numeric private chat/user ID.')
    const config = parsed.data
    if (config.enabled) await this.api('getMe', {}, undefined, config)
    await this.close()
    this.controller = new AbortController()
    // New configuration drops queued commands so enabling never executes old instructions.
    if (config.enabled && config.receive) {
      const pending = await this.api<Update[]>('getUpdates', { offset: -1, timeout: 0, allowed_updates: ['message', 'callback_query'] }, undefined, config)
      config.offset = pending.length ? pending[pending.length - 1].update_id + 1 : 0
    }
    await this.options.save(config)
    this.config = config
    await this.options.reset()
    await this.start()
  }
  private async start() {
    const config = this.config!
    this.controller = new AbortController()
    this.deliveryError = ''; this.menuError = ''
    this.state = { configured: true, enabled: config.enabled, receive: config.receive, connected: false, chatId: config.chatId, bot: '', error: '' }
    if (!config.enabled) return
    try {
      const me = await this.api<{ username: string }>('getMe', {})
      this.state.bot = me.username; this.state.connected = true
      await this.checkChat()
      if (config.receive) {
        await this.publishMenu()
        this.loop = this.poll(this.controller.signal)
      }
    } catch (error) {
      this.state.error = (error as Error).message
      // At OS sign-in, networking can come up a few seconds after launch. Keep polling with
      // backoff unless Telegram explicitly rejected the bot token.
      const code = error instanceof TelegramError ? error.statusCode : undefined
      if (config.receive && !this.controller.signal.aborted && code !== 401 && code !== 404) {
        this.loop = this.poll(this.controller.signal, 1)
      }
    }
  }
  /**
   * Publish the command menu in the authorized private chat only. Telegram rejects a
   * chat-scoped menu until the user has sent /start to this bot, so a new bot saved
   * before that first message retries on the next authorized message.
   */
  private async publishMenu(signal?: AbortSignal) {
    try {
      await this.api('setMyCommands', { commands: telegramCommands, scope: { type: 'chat', chat_id: this.config!.chatId } }, signal)
      this.menuError = ''
    } catch {
      this.menuError = 'Telegram command menu is not set yet. Send /start to your bot to show /new, /model, /prompts, /mobile and /restart. Typed commands already work.'
    }
    this.state.error = this.deliveryError || this.menuError
  }
  async checkChat() {
    if (!this.config?.enabled) throw new TelegramError('Telegram messaging is disabled. Enable it in Agents first.')
    try {
      const chat = await this.api<{ id: number; type: string }>('getChat', { chat_id: this.config.chatId })
      if (chat.type !== 'private' || String(chat.id) !== this.config.chatId) throw new TelegramError('Telegram requires your personal private chat ID. Check the configured user ID.')
      this.deliveryError = ''; this.state.error = this.menuError
    } catch (error) {
      this.deliveryError = (error as Error).message; this.state.error = this.deliveryError || this.menuError
      // Keep polling available: /start can make a previously unknown private chat accessible.
    }
  }
  async send(text: string, signal = this.controller.signal, keyboard?: InlineKeyboard) {
    if (!this.config?.enabled) throw new Error('Telegram messaging is disabled. Configure it in Agents.')
    if (!text.trim() || text.length > 20_000) throw new Error('Telegram messages must contain 1–20,000 characters.')
    text = formatTelegramText(text)
    if (!text) throw new Error('Telegram messages must contain readable text.')
    if (this.sending) throw new Error('Another Telegram message is being delivered. Wait before sending again.')
    this.sending = true
    const config = this.config
    signal = AbortSignal.any([signal, this.controller.signal])
    let sent = 0
    let messageId: number | undefined
    try {
      // Plain text avoids Markdown parse failures. Array.from preserves surrogate pairs.
      const characters = Array.from(text)
      for (let at = 0; at < characters.length; at += 3500) {
        const result = await this.api<{ message_id?: number }>('sendMessage', { chat_id: config.chatId, text: characters.slice(at, at + 3500).join(''), link_preview_options: { is_disabled: true },
          ...(keyboard && at + 3500 >= characters.length ? { reply_markup: keyboard } : {}) }, signal, config)
        messageId = result.message_id
        sent++
      }
      this.deliveryError = ''; this.state.error = this.menuError
      return { sent: true, parts: sent, messageId }
    } catch (error) {
      this.deliveryError = `${(error as Error).message} ${sent} parts confirmed sent.`
      this.state.error = this.deliveryError || this.menuError
      throw new TelegramError(this.state.error)
    } finally { this.sending = false }
  }
  async sendScreenshot(page = 'current', signal = this.controller.signal) {
    if (!this.options.screenshot) throw new TelegramError('Telegram screenshot capture is unavailable.')
    if (!/^[a-z][a-z0-9-]{0,79}$/.test(page)) throw new TelegramError('Use an implemented page ID, current or all.')
    return this.deliverScreenshots(signal => this.options.screenshot!(page, signal), signal)
  }
  async sendScreenshots(result: Envelope<ScreenshotPayload>, signal = this.controller.signal) {
    return this.deliverScreenshots(async () => result, signal)
  }
  private async deliverScreenshots(capture: (signal: AbortSignal) => Promise<Envelope<ScreenshotPayload>>, signal: AbortSignal) {
    if (!this.config?.enabled) throw new TelegramError('Telegram messaging is disabled. Configure it in Agents.')
    if (this.sending) throw new TelegramError('Another Telegram message is being delivered. Wait before sending again.')
    this.sending = true
    const config = this.config
    signal = AbortSignal.any([signal, this.controller.signal])
    let sent = 0
    try {
      if (signal.aborted) throw new TelegramError('Telegram screenshot cancelled.')
      const result = await capture(signal)
      if (signal.aborted) throw new TelegramError('Telegram screenshot cancelled.')
      if (!result.data.screenshots.length) throw new TelegramError('No screenshot was captured. Check the page ID, screenshot permissions and desktop window in Budget Terminal Settings.')
      for (const image of result.data.screenshots) {
        const bytes = Buffer.from(image.base64, 'base64')
        if (!bytes.length || bytes.length > 10_000_000 || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width < 1 || image.height < 1 || image.width + image.height > 10000 || Math.max(image.width, image.height) / Math.min(image.width, image.height) > 20) {
          throw new TelegramError('Screenshot exceeds Telegram photo limits. Use a smaller desktop window and request a new screenshot.')
        }
        const form = new FormData()
        form.set('chat_id', config.chatId)
        form.set('photo', new Blob([bytes], { type: 'image/png' }), 'screenshot.png')
        await this.api('sendPhoto', form, signal, config)
        sent++
        this.photosSent++
      }
      this.deliveryError = ''; this.state.error = this.menuError
      return { sent: true, photos: sent, incomplete: result.errors.length > 0 }
    } catch (error) {
      // Capture/provider errors can contain private content. Only expose safe delivery errors.
      this.deliveryError = `${error instanceof TelegramError ? error.message : 'Screenshot capture failed. Check screenshot permissions and the desktop window in Budget Terminal Settings.'} ${sent} photos confirmed sent. Do not resend automatically.`
      this.state.error = this.deliveryError || this.menuError
      throw new TelegramError(this.deliveryError)
    } finally { this.sending = false }
  }
  private async showModelPicker(signal: AbortSignal) {
    this.picker = null
    if (!this.options.models) throw new Error('Model choices are unavailable.')
    const models = await this.options.models()
    if (!models.length) { await this.send('No models are available. Check Agents in the desktop app.', signal); return }
    await this.showPicker('Choose a model below. Next, choose its reasoning level.', modelPickerChoices(models), 'model', signal)
  }
  private async showPromptPicker(signal: AbortSignal) {
    await this.showPicker('Tap a prompt to send it in this conversation.', agentQuickPrompts.map(({ label, prompt }) => ({ label, value: prompt })), 'prompt', signal)
  }
  private async sendMobileLink(signal: AbortSignal, activate: boolean) {
    const unavailable = 'Mobile Access is unavailable. Check Settings → Labs on the computer, then send /mobile again.'
    let text = unavailable
    try {
      text = (await this.options.mobileLink?.(activate))?.trim() || unavailable
    } catch { /* Link discovery stays local even when Tailscale or the preference is unavailable. */ }
    if (!signal.aborted) await this.send(text, signal)
  }
  private async showPicker(text: string, choices: PickerChoice[], kind: PickerKind, signal: AbortSignal, modelId?: string) {
    this.picker = null
    const picker: Picker = { nonce: randomBytes(12).toString('hex'), prefix: kind === 'prompt' ? 'p' : 'm', choices, kind, modelId, expiresAt: Date.now() + 5 * 60_000 }
    const result = await this.send(text, signal, {
      inline_keyboard: choices.map((choice, index) => [{ text: formatTelegramText(choice.label), callback_data: `${picker.prefix}:${picker.nonce}:${index}` }]),
    })
    picker.messageId = result.messageId
    this.picker = picker
  }
  private async selectPicker(query: NonNullable<Update['callback_query']>, signal: AbortSignal) {
    const config = this.config!
    const message = query.message
    if (query.from.is_bot || String(query.from.id) !== config.chatId || message?.chat.type !== 'private' || String(message.chat.id) !== config.chatId) return
    const picker = this.picker
    const match = /^([mp]):([a-f\d]{24}):(\d+)$/.exec(query.data ?? '')
    const choice = match && picker?.prefix === match[1] && picker.nonce === match[2] ? picker.choices[Number(match[3])] : undefined
    if (!picker || !choice || !picker.messageId || message.message_id !== picker.messageId || Date.now() > picker.expiresAt) {
      const command = match?.[1] === 'p' ? '/prompts' : '/model'
      await this.api('answerCallbackQuery', { callback_query_id: query.id, text: `This menu has expired. Send ${command} for new buttons.` }, signal)
      return
    }
    this.picker = null
    if (picker.kind === 'prompt') {
      await this.api('answerCallbackQuery', { callback_query_id: query.id, text: 'Running prompt.' }, signal)
      // Keep the selected prompt visible as a record of what ran.
      try {
        await this.api('editMessageText', {
          chat_id: config.chatId, message_id: picker.messageId, text: choice.label, reply_markup: { inline_keyboard: [] },
        }, signal)
      } catch { /* The consumed buttons remain invalid if the edit fails. */ }
      if (!signal.aborted) await this.replyToResearch(choice.value, signal)
      return
    }
    await this.api('answerCallbackQuery', { callback_query_id: query.id, text: picker.kind === 'model' ? 'Selecting model.' : 'Selecting reasoning.' }, signal)
    try {
      if (!this.options.command || !this.options.models) throw new Error('Model selection unavailable.')
      if (picker.kind === 'model') {
        await this.options.command('model', choice.value)
        const selected = (await this.options.models()).find(model => model.id === choice.value && model.current)
        if (!selected) throw new Error('Model selection could not be verified.')
        await this.showPicker(`Model: ${selected.name || selected.id}. Choose its reasoning level below.`, modelPickerChoices(selected.reasoning), 'reasoning', signal, selected.id)
      } else {
        const selected = (await this.options.models()).find(model => model.id === picker.modelId && model.current)
        if (!selected?.reasoning.some(mode => mode.id === choice.value)) throw new Error('Reasoning selection is no longer valid.')
        const result = await this.options.command('reasoning', choice.value)
        await this.send(result.slice(0, 20_000), signal)
      }
    } catch { await this.send('Could not complete model and reasoning selection. Check Agents in the desktop app, then send /model to try again.', signal) }
    try { await this.api('editMessageReplyMarkup', { chat_id: config.chatId, message_id: picker.messageId, reply_markup: { inline_keyboard: [] } }, signal) }
    catch { /* Consumed tokens remain invalid even if Telegram cannot remove the buttons. */ }
  }
  private async replyToResearch(text: string, signal: AbortSignal) {
    await this.api('sendChatAction', { chat_id: this.config!.chatId, action: 'typing' }, signal)
    const photosBeforeReply = this.photosSent
    let reply: string
    try { reply = await this.options.reply(text, signal) }
    catch {
      if (signal.aborted) return
      if (this.photosSent === photosBeforeReply) await this.send('Budget Terminal could not complete this research request. Check the Claude Code, Codex, Grok or local model connection in the desktop app, then send a new request.', signal)
      this.state.error = 'Telegram research failed. Check the Claude Code, Codex, Grok or local model connection.'
      return
    }
    // A screenshot response is photo-only, even if the model writes a delivery summary.
    if (!signal.aborted && this.photosSent === photosBeforeReply) await this.send(reply.slice(0, 20_000), signal)
  }
  private async poll(signal: AbortSignal, initialFailures = 0) {
    let failures = initialFailures
    const retryBaseMs = this.options.retryBaseMs ?? 3000
    const backoff = () => new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
      const timer = setTimeout(done, Math.min(30_000, failures * retryBaseMs))
      signal.addEventListener('abort', done, { once: true })
      if (signal.aborted) done()
    })
    if (failures > 0) await backoff()
    while (!signal.aborted) {
      try {
        const config = this.config!
        if (!this.state.bot) {
          const me = await this.api<{ username: string }>('getMe', {}, signal)
          this.state.bot = me.username; this.state.connected = true
          await this.checkChat()
          await this.publishMenu(signal)
        }
        const updates = await this.api<Update[]>('getUpdates', { offset: config.offset, timeout: 25, limit: 10, allowed_updates: ['message', 'callback_query'] }, signal)
        this.state.connected = true; this.state.error = this.deliveryError || this.menuError; failures = 0
        for (const update of updates) {
          if (signal.aborted) return
          if (update.update_id < config.offset) continue
          // Persist acknowledgement before dispatch: never replay a remote action after restart.
          config.offset = update.update_id + 1
          await this.options.save(config)
          if (update.callback_query) {
            const query = update.callback_query
            if (query.from.is_bot || String(query.from.id) !== config.chatId || query.message?.chat.type !== 'private' || String(query.message.chat.id) !== config.chatId) continue
            this.activeUpdates++
            try { await this.selectPicker(query, signal) } finally { this.activeUpdates--; this.lastActivityAt = Date.now() }
            continue
          }
          const message = update.message
          if (!message || message.chat.type !== 'private' || String(message.chat.id) !== config.chatId || String(message.from?.id) !== config.chatId || message.from?.is_bot) continue
          this.activeUpdates++
          try {
            // The user's first message makes the private chat known to the bot; finish the menu now.
            if (this.menuError) await this.publishMenu(signal)
            if (Date.now() / 1000 - message.date > 300) continue
            let text = message.text?.trim()
            if (!text) { await this.send('Text messages are supported. Send your research question as text.', signal); continue }
            if (text.startsWith('/')) {
              const match = /^\/([a-z_]+)(?:@([a-z\d_]+))?(?:\s+([\s\S]*))?$/i.exec(text)
              if (match?.[2] && match[2].toLowerCase() !== this.state.bot.toLowerCase()) continue
              const command = match?.[1].toLowerCase()
              const argument = match?.[3]?.trim() ?? ''
              if (command === 'start') { await this.send(help, signal); continue }
              if (command === 'mobile') {
                await this.sendMobileLink(signal, true)
                continue
              }
              if (command === 'prompts') {
                if (argument) await this.send('Send /prompts by itself to choose a pre-written prompt.', signal)
                else await this.showPromptPicker(signal)
                continue
              }
              if (command === 'restart') {
                if (argument || !this.options.restart) {
                  await this.send(argument ? 'Send /restart by itself to restart Budget Terminal.' : 'Restart is unavailable for this Budget Terminal session.', signal)
                  continue
                }
                await this.send('Restarting Budget Terminal. The bot will reconnect once it starts.', signal)
                if (signal.aborted) return
                try { this.options.restart(); return }
                catch { await this.send('Budget Terminal could not restart. Check the desktop app and try again.', signal) }
                continue
              }
              if (command === 'new') {
                this.picker = null
                try { await this.options.reset() }
                catch { await this.send('Could not confirm a new chat. Check local history and Agents in the desktop app.', signal); continue }
                await this.send('Started a new Telegram conversation without previous conversation context. Old chats remain in desktop Agents History.', signal)
                if (!argument) continue
                text = argument
              } else if (command === 'model') {
                try {
                  await this.showModelPicker(signal)
                }
                catch { await this.send('Telegram command could not complete. Check Agents and local history in the desktop app. No research request was sent.', signal) }
                continue
              } else { await this.send(availableCommands, signal); continue }
            }
            if (/^(?:please )?(?:send|give|get|show)(?: me)? (?:the |a |my )?(?:(?:private )?(?:tailscale|mobile|budget terminal(?: mobile)?) link|(?:private )?link (?:for|to) (?:budget terminal|my iphone|my ipad|mobile access))[.!?]*$/i.test(text)) {
              await this.sendMobileLink(signal, false)
              continue
            }
            await this.replyToResearch(text, signal)
          } finally {
            this.activeUpdates--
            this.lastActivityAt = Date.now()
          }
        }
      } catch (error) {
        if (signal.aborted) return
        this.state.connected = false
        this.state.error = error instanceof Error && error.message.startsWith('Telegram') ? error.message : 'Telegram research or settings save failed. Check Agents and local storage in the desktop app.'
        const code = error instanceof TelegramError ? error.statusCode : undefined
        if (code === 401 || code === 404) return
        failures++
        await backoff()
      }
    }
  }
  async disconnect() {
    await this.close()
    await this.options.save(null)
    this.config = null
    this.state = { configured: false, enabled: false, receive: false, connected: false, bot: '', chatId: '', error: '' }
  }
  async close() { this.picker = null; this.controller.abort(); await this.loop; this.loop = null; this.state.connected = false }
}
