import { useState } from 'react'
import type { AgentsCommand } from '@shared/agents'
import type { TelegramState } from '@shared/telegram'

export function TelegramSettings({ state, perform, pending, receiveByDefault = false }: {
  state?: TelegramState
  perform: (command: AgentsCommand) => Promise<boolean>
  pending: boolean
  /** The phone sets up Telegram to chat with the agent, so a first connection receives questions. */
  receiveByDefault?: boolean
}) {
  const [token, setToken] = useState('')
  const [chatId, setChatId] = useState(state?.chatId ?? '')
  const [enabled, setEnabled] = useState(state?.configured ? state.enabled : true)
  const [receive, setReceive] = useState(state?.configured ? state.receive : receiveByDefault)
  return <section className="agents-telegram" aria-label="Telegram connection">
    <form onSubmit={event => {
      event.preventDefault()
      const credential = token
      setToken('')
      void perform({ type: 'telegramConfigure', token: credential || undefined, chatId: chatId.trim(), enabled, receive })
    }}>
      <ol className="agents-telegram-steps">
        <li><b>Create a bot.</b> In Telegram, open <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather<span className="agents-sr-only"> (opens in a new tab)</span></a>, send <code>/newbot</code> and follow the prompts. BotFather replies with a token like <code>123456789:AA…</code>. Paste it below.</li>
        <li><b>Find your user ID.</b> Open <a href="https://t.me/userinfobot" target="_blank" rel="noreferrer">@userinfobot<span className="agents-sr-only"> (opens in a new tab)</span></a> and send <code>/start</code>. It replies with your <b>Id</b>, a number such as <code>123456789</code>. This is your private chat ID. It is not your @username or phone number. <a href="https://t.me/RawDataBot" target="_blank" rel="noreferrer">@RawDataBot<span className="agents-sr-only"> (opens in a new tab)</span></a> works too: use the <code>id</code> inside <code>from</code>.</li>
        <li><b>Start your bot.</b> Open your new bot (the link BotFather sent, or search its @username) and send <code>/start</code>. Telegram bots can’t message you until you do.</li>
      </ol>
      <p>Only this Telegram user can chat with the research agent.</p>
      <label>Bot token<input type="password" autoComplete="new-password" spellCheck={false} maxLength={200} value={token} placeholder={state?.configured ? 'Leave blank to keep saved token' : 'Paste BotFather token'} onChange={event => setToken(event.target.value)} /></label>
      <label>Private chat / user ID<input inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={16} value={chatId} onChange={event => setChatId(event.target.value)} required pattern="[1-9][0-9]{0,15}" placeholder="Numbers only, from @userinfobot" title="Your numeric Telegram user ID, for example 123456789. Send /start to @userinfobot to see it." /></label>
      <label><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />Enable Telegram delivery</label>
      <label><input type="checkbox" checked={receive} onChange={event => setReceive(event.target.checked)} /><span>Receive research questions from Telegram <small className="agents-telegram-hint">Required for chat and the /new, /model, /prompts, /mobile and /restart commands</small></span></label>
      <p>Keep Budget Terminal running, or turn on Settings → Labs → Launch on startup to poll Telegram in the background without opening a window (page screenshots still require the desktop window). The token is encrypted with your operating system and never shown to the agent. Incoming text chats use separate history and research tools only. New connections discard queued messages; messages older than five minutes are skipped. Use /new for a fresh conversation or /prompts to run a quick prompt.</p>
      {state?.bot && <p>Bot: <a href={`https://t.me/${state.bot}`} target="_blank" rel="noreferrer">@{state.bot}<span className="agents-sr-only"> (opens in a new tab)</span></a>. Open this exact bot in Telegram and send /start. Messaging @userinfobot only shows your ID; it does not enable delivery.</p>}
      <p>Bot connection verifies the token. Use Check private chat to verify access without sending a message; Send test message confirms delivery.</p>
      {state?.error && <p role="alert">{state.error}</p>}
      <div className="agents-actions"><button disabled={pending}>Save connection</button><button type="button" disabled={pending || !state?.enabled} onClick={() => void perform({ type: 'telegramCheck' })}>Check private chat</button><button type="button" disabled={pending || !state?.enabled} onClick={() => void perform({ type: 'telegramTest' })}>Send test message</button><button type="button" disabled={pending || !state?.configured} onClick={() => void perform({ type: 'telegramDisconnect' })}>Disconnect and forget token</button></div>
    </form>
  </section>
}
