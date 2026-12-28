import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'budget-agents-ui-'))
const formattedReply = [
  '## Your portfolio at a glance', '',
  'Opened the AAPL charts page. Here are the **key things to review** before exploring further.', '',
  '- **Holdings:** Compare position sizes and concentration.',
  '* **Research:** Review the latest company filings.',
  '  - Keep *source dates* alongside your notes.', '',
  '| View | What to look for |', '| --- | --- |',
  '| Charts | Price history and volume |', '| Portfolio | Position weights and cost basis |', '',
  '### Suggested next steps', '', '1. Open your saved portfolio.', '2. Review `AAPL` alongside your watchlist.', '',
  '> Figures depend on the freshness of your saved data.', '',
  '[Open source](https://example.com/research) · [Blocked link](javascript:alert(1))', '',
  '```text', 'Change: -5% · A * B', '```', '',
  '![Remote image](https://example.com/tracker.png)', '<img src=x onerror="window.unsafeMarkup=true">', '',
  '```pie', JSON.stringify({ title: 'Portfolio allocation', unit: 'USD', slices: [{ label: 'Stocks', value: 750 }, { label: 'Cash', value: 250 }, { label: 'Empty', value: 0 }], caption: 'Fixture values · as of 2026-10-17 · no live data' }), '```', '',
  '```pie', '{"title":"Incomplete",', '```', '',
  '```pie', JSON.stringify({ title: 'Cash only', slices: [{ label: '<img src=x onerror=alert(1)>', value: 1 }] }), '```', '',
  '```candlestick', JSON.stringify({ title: 'AAPL · daily OHLC', unit: 'USD', candles: [
    { time: '2026-10-14', open: 210, high: 215, low: 208, close: 214 },
    { time: '2026-10-15', open: 214, high: 216, low: 209, close: 211 },
    { time: '2026-10-16', open: 211, high: 213, low: 210, close: 211 },
  ], caption: 'Synthetic OHLC fixture · daily · as of 2026-10-17 · no live data' }), '```', '',
  '```candlestick', '{"title":"Streaming",', '```', '',
  '```candlestick', JSON.stringify({ title: '<img src=x onerror=alert(1)>', candles: [{ time: '2026-10-16', open: 0, high: 0, low: 0, close: 0 }], caption: '<script>alert(1)</script>' }), '```', '',
  '```candlestick', JSON.stringify({ title: 'Intraday scroll fixture', candles: Array.from({ length: 200 }, (_, index) => ({ time: new Date(Date.UTC(2026, 9, 16, 9, 30 + index)).toISOString(), open: -5, high: -4.9999, low: -5.0001, close: -5.00005 })) }), '```',
].join('\n')
try {
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client'
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
      import { AgentsPage } from './src/pages/AgentsPage'
      import { agentQuickPrompts } from '@shared/agentPrompts'
      import { buildTasks } from './src/api/prefetch'
      import { shouldPersistRemoteQuery } from './src/api/queryPersistence'
      const check = (value, message) => { if (!value) throw Error(message) }
      const settle = () => new Promise(resolve => setTimeout(resolve, 120))
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
      const root = createRoot(document.getElementById('root'))
      let reads = 0, commands = [], fail = false, portfolioSaves = 0, favorite = false, embedded = false
      const openedLinks = [], imageReads = []
      let clipboardText = '', clipboardUnavailable = false
      const generatedId = '11111111-1111-4111-8111-111111111111'
      const missingId = '22222222-2222-4222-8222-222222222222'
      window.api.openExternal = async url => { openedLinks.push(url) }
      window.api.writeClipboard = async text => {
        if (clipboardUnavailable) throw Error('Clipboard unavailable')
        clipboardText = text
      }
      const formattedReply = ${JSON.stringify(formattedReply)}
      const canvas = document.createElement('canvas'); canvas.width = 900; canvas.height = 300
      const drawing = canvas.getContext('2d'); drawing.fillStyle = '#ffffff'; drawing.fillRect(0, 0, 900, 300); drawing.fillStyle = '#111111'; drawing.font = '24px monospace'
      drawing.fillText('Synthetic Portfolio Fixture', 30, 50)
      drawing.fillText('Ticker      Shares      Average cost (USD)', 30, 120)
      drawing.fillText('AAPL        25          123.45', 30, 180)
      window.portfolioImage = canvas.toDataURL('image/png')
      window.api.agentsImage = async id => {
        imageReads.push(id)
        return id === generatedId
          ? { data: { name: 'Generated illustration.png', dataUrl: window.portfolioImage }, meta: { freshness: 'fresh', source: 'fixture', fetchedAt: Date.now() }, errors: [] }
          : { data: null, meta: { freshness: 'failed', source: 'fixture', fetchedAt: Date.now() }, errors: [{ reason: 'Fixture image missing' }] }
      }
      const models = [
        { id: 'claude-code/claude-haiku-5-5', name: 'Claude Haiku 5.5 · Claude Code', defaultThinking: 'low', thinkingModes: [{ id: 'low', description: 'Quick' }, { id: 'high', description: 'Deeper' }] },
        { id: 'codex/gpt-6-luna', name: 'GPT-6-Luna · Codex', defaultThinking: 'medium', thinkingModes: [{ id: 'medium', description: 'Balanced' }] },
        { id: 'local/Qwen3.5-9B-Q4_K_M', name: 'Qwen3.5 9B · Local model', defaultThinking: 'off', thinkingModes: [{ id: 'off', description: 'Direct answers.' }] },
      ]
      const trackerFixture = { id: 'tracker-fixture', title: 'Custom catalyst research', instructions: 'Use fresh research tools to evaluate my custom catalyst conditions. Compare with saved evidence and report unknown if coverage is missing.', intervalMinutes: 15, cooldownMinutes: 60, runLimit: 4, runsRemaining: 4, enabled: false, running: false, createdAt: Date.now(), updatedAt: Date.now(), nextRunAt: null, lastRunAt: null, lastNotifiedAt: null, lastOutcome: null, lastSummary: '', memory: '', error: '' }
      const state = { currentChatId: 'chat-current', history: [{ id: 'chat-current', title: 'New chat', createdAt: Date.now(), updatedAt: Date.now(), model: null, thinking: null, messageCount: 0 }, { id: 'chat-saved', title: 'Saved research', createdAt: Date.now(), updatedAt: Date.now(), model: 'claude-code/claude-haiku-5-5', thinking: null, messageCount: 2 }], notifications: [{ id: 'notice-1', title: 'Monitoring update', body: 'Synthetic cited evidence · fresh. <img src=x onerror=alert(1)>', at: Date.now(), read: false, eventKey: 'fixture-1', source: 'autonomy', deliveryError: 'OS notifications blocked' }], trackers: [trackerFixture], storageError: '', portfolioProposal: null, model: null, thinking: null, models: [], connected: false, busy: false, autonomy: false, objective: '', intervalMinutes: 15, runsRemaining: 0, nextRunAt: null, messages: [], error: '', navigation: null }
      const historyMessages = new Map([['chat-saved', [{ id: 'saved-user', role: 'user', text: 'Previous research question', at: Date.now() }, { id: 'saved-answer', role: 'assistant', text: 'Saved answer with source dates', at: Date.now() }]]])
      const envelope = () => ({ data: structuredClone(state), meta: { freshness: state.telegram?.error ? 'failed' : 'fresh', source: 'fixture', fetchedAt: Date.now() }, errors: state.telegram?.error ? [{ reason: state.telegram.error }] : [] })
      window.api.agentsStatus = async () => {
        reads++
        if (reads === 1) {
          state.connected = true; state.models = models; state.model = models[0].id
        }
        return envelope()
      }
      window.api.agentsCommand = async command => {
        commands.push(command)
        if (fail) throw Error('Fixture connection unavailable')
        if (command.type === 'connect') { state.connected = true; state.models = models; state.model ||= models[0].id }
        if (command.type === 'configure') { state.model = command.model; state.thinking = command.thinking }
        if (command.type === 'unloadLocalModel') state.cli.local.memory = null
        if (command.type === 'configureRun') state.runLimitMinutes = command.minutes
        if (command.type === 'continueResearch') { state.connected = true; state.busy = true; state.error = ''; state.messages.find(message => message.run?.id === command.runId).run.status = 'running' }
        if (command.type === 'send') {
          state.messages.push({ id: 'user-' + commands.length, role: 'user', text: command.text, images: command.images?.map(image => image.name), at: Date.now() },
            { id: 'activity-' + commands.length, role: 'activity', text: 'Opening Charts · AAPL', at: Date.now() },
            { id: 'answer-' + commands.length, role: 'assistant', text: formattedReply, at: Date.now(), imageArtifacts: [{ id: generatedId, name: 'Generated illustration.png', kind: 'generated' }, { id: missingId, name: '<img src=x onerror=alert(1)>', kind: 'generated' }], imageStatus: 'ready' })
          if (command.images?.length) state.portfolioProposal = { id: 'review-' + commands.length, portfolioId: 'portfolio_1', portfolioName: 'Screenshot account', summary: 'Update the visible AAPL holding from the screenshot.', changes: [{ field: 'AAPL · Shares', before: '12', after: '25' }, { field: 'AAPL · Average cost', before: '5', after: '123.45' }] }
        }
        if (command.type === 'portfolioDecision') { if (command.approve) portfolioSaves++; state.portfolioProposal = null }
        if (command.type === 'autonomy') { state.autonomy = command.enabled; state.objective = command.objective || ''; state.runsRemaining = 3; state.nextRunAt = Date.now() + 900000 }
        if (command.type === 'stop') { state.autonomy = false; state.busy = false; state.connected = false; state.nextRunAt = null }
        if (command.type === 'newChat') {
          historyMessages.set(state.currentChatId, structuredClone(state.messages))
          state.currentChatId = 'chat-' + commands.length
          state.history.push({ id: state.currentChatId, title: 'New chat', createdAt: Date.now(), updatedAt: Date.now(), model: state.model, thinking: state.thinking, messageCount: 0 })
          state.messages = []; state.portfolioProposal = null; state.error = ''
        }
        if (command.type === 'openChat') { state.currentChatId = command.id; state.messages = structuredClone(historyMessages.get(command.id) || []); state.portfolioProposal = null }
        if (command.type === 'deleteChat') state.history = state.history.filter(chat => chat.id !== command.id)
        if (command.type === 'telegramViewChat') state.telegramHistory.selected = command.id ? { id: command.id, title: 'Telegram research', messages: [{ id: 'telegram-user', role: 'user', text: 'Telegram question', at: Date.now() }, { id: 'telegram-answer', role: 'assistant', text: 'Telegram saved answer', at: Date.now() }] } : null
        if (command.type === 'telegramDeleteChat') { state.telegramHistory.history = state.telegramHistory.history.filter(chat => chat.id !== command.id); state.telegramHistory.selected = null }
        if (command.type === 'readNotifications') state.notifications.forEach(notification => { if (!command.id || command.id === notification.id) notification.read = true })
        if (command.type === 'deleteNotification') state.notifications = state.notifications.filter(notification => notification.id !== command.id)
        if (command.type === 'trackerEnabled') { const tracker = state.trackers.find(tracker => tracker.id === command.id); tracker.enabled = command.enabled; tracker.nextRunAt = command.enabled ? Date.now() + 900000 : null }
        if (command.type === 'deleteTracker') state.trackers = state.trackers.filter(tracker => tracker.id !== command.id)
        return envelope()
      }
      const render = () => root.render(<QueryClientProvider client={client}><AgentsPage embedded={embedded} onStatusChange={() => {}} favorite={favorite} onToggleFavorite={() => { favorite = !favorite; render() }} /></QueryClientProvider>)
      const click = async label => { const button = [...document.querySelectorAll('button')].find(button => button.textContent === label || button.getAttribute('aria-label') === label); check(button && !button.disabled, 'Missing or disabled ' + label); button.click(); await settle() }
      const fill = async (id, value) => { const input = document.getElementById(id); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); await settle() }
      const select = async (id, value) => { const input = document.getElementById(id); input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); await settle() }
      const imageFile = () => new File([Uint8Array.from(atob(window.portfolioImage.split(',')[1]), character => character.charCodeAt(0))], 'Portfolio screenshot.png', { type: 'image/png' })
      const paste = async () => { const clipboard = new DataTransfer(); clipboard.items.add(imageFile()); document.getElementById('agent-message').dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true })); await settle() }
      window.runProbe = async () => {
        const tasks = buildTasks(undefined, { hiddenTabs: ['agents'] }, { stocks: '', fundamentals: '' }, { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).filter(task => task.tab === 'agents')
        check(tasks.length === 1, 'Hidden Agents page must preload at startup')
        await tasks[0].run(client)
        render(); await settle()
        check(reads === 1 && commands.length === 0, 'Opening a warmed Agents page must neither reload nor connect')
        const trackerButton = document.querySelector('.agents-workspace-tabs button[aria-label="Trackers"]')
        check(trackerButton.nextElementSibling?.textContent === 'Telegram · Off', 'Telegram sits directly beside Trackers in the workspace toolbar')
        await click('Telegram · Off')
        const telegram = document.querySelector('.agents-telegram')
        check(telegram.querySelector('input[type=password]')?.autocomplete === 'new-password', 'Telegram token uses a private password field')
        check(telegram.textContent.includes('research tools only'), 'Telegram research restriction is visible')
        check(telegram.textContent.includes('/prompts'), 'Telegram setup mentions pre-written prompts')
        check([...telegram.querySelectorAll('button')].find(button => button.textContent === 'Send test message').disabled, 'Telegram test is disabled until configured')
        const telegramSize = telegram.closest('.agents-workspace-content').getBoundingClientRect()
        check(telegramSize.height < innerHeight / 2, 'Expanded Telegram setup leaves space for chat')
        await click('Telegram · Off')
        state.telegram = { configured: true, enabled: true, receive: true, connected: false, bot: 'fixture_bot', chatId: '123', error: 'Telegram request could not complete. Check connectivity; delivery may be uncertain. Do not resend automatically.' }
        const failedStartupClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
        let startupFailed = false
        try { await tasks[0].run(failedStartupClient) } catch { startupFailed = true }
        check(startupFailed, 'Telegram startup failures must still fail readiness for Settings')
        check(failedStartupClient.getQueryData(['agents'])?.data.telegram.error === state.telegram.error, 'Failed Telegram startup must retain the current channel status for unvisited Agents')
        failedStartupClient.clear()
        state.messages.push({ id: 'telegram-isolation', role: 'assistant', text: 'Desktop chat still updates during Telegram failure.', at: Date.now() })
        await client.refetchQueries({ queryKey: ['agents'] }); await settle()
        check(document.querySelector('.agents-transcript').textContent.includes('Desktop chat still updates'), 'A Telegram error must not freeze the desktop transcript')
        check(!document.querySelector('.agents-error'), 'Telegram failure must not become a desktop chat error')
        await click('Telegram · Needs attention')
        check(document.querySelector('.agents-telegram [role=alert]')?.textContent === state.telegram.error, 'Telegram failure remains visible in its settings')
        await click('Telegram · Needs attention')
        state.messages = []; state.telegram = undefined
        await client.refetchQueries({ queryKey: ['agents'] }); await settle()
        check(!document.querySelector('.agents-error') && document.querySelector('.agents-workspace-tabs').textContent.includes('Telegram · Off'), 'Telegram recovery clears its error without reconnecting Codex')
        const suggestions = [...document.querySelectorAll('.agents-suggestions button')]
        check(suggestions.length === 4, 'Quiet startup shows portfolio and macro quick prompts')
        check(!document.querySelector('.agents-transcript').textContent.includes('Codex connected.'), 'Startup must not show a connection announcement in chat')
        check(agentQuickPrompts[0].prompt === 'Summarize portfolio news' && agentQuickPrompts[1].prompt === 'Brief me on my portfolio for the day', 'Quick prompts retain their original one-line text')
        check(agentQuickPrompts[2].prompt === 'Summarize my portfolio during latest trading day', 'Latest trading day quick prompt uses the requested text')
        check(agentQuickPrompts[3].prompt === 'Summarize macro', 'Macro quick prompt uses the requested text')
        for (const embeddedMode of [false, true]) {
          embedded = embeddedMode; render(); await settle()
          const buttons = [...document.querySelectorAll('.agents-suggestions button')]
          const composerId = embeddedMode ? 'dashboard-agent-message' : 'agent-message'
          for (const [index, { label, prompt }] of agentQuickPrompts.entries()) {
            check(buttons[index].textContent.startsWith(label), 'Quick prompt label stays compact: ' + label)
            check(prompt === label, 'Original quick prompt contains only its label, with no added instructions')
            buttons[index].click(); await settle()
            check(document.getElementById(composerId).value === prompt && commands.length === 0, 'Full quick prompt fills the composer without sending: ' + label)
            check(document.activeElement.id === composerId, 'Quick prompt focuses the correct composer')
            await fill(composerId, prompt + '\\nMy additional context.')
            check(document.getElementById(composerId).value.endsWith('My additional context.') && commands.length === 0, 'Preset remains editable without inference')
          }
        }
        embedded = false; render(); await settle()
        check(document.querySelector('.agents-header').contains(document.getElementById('agent-model')), 'Model settings share the compact toolbar')
        await click('Add page to favorites')
        check(document.querySelector('[aria-label="Remove page from favorites"]').getAttribute('aria-pressed') === 'true', 'Toolbar favorite toggle stays accessible')
        await click('Remove page from favorites')
        check(document.getElementById('agent-controls').hidden, 'Chat starts with controls tucked away')
        check(!document.querySelector('.agents-local'), 'The local model bar stays out of the way while a cloud agent is selected')
        const cloudModel = state.model
        state.model = 'local/Qwen3.5-9B-Q4_K_M'
        await client.invalidateQueries({ queryKey: ['agents'] }); await settle()
        check(document.querySelector('.agents-local')?.textContent.includes('Qwen3.5 9B'), 'A selected local model stays visible without opening Controls')
        state.model = cloudModel
        await client.invalidateQueries({ queryKey: ['agents'] }); await settle()
        await click('Controls')
        check(!document.getElementById('agent-controls').hidden, 'Controls can be expanded')
        const localModel = document.querySelector('.agents-local')
        check(localModel && !localModel.closest('#agent-controls') && localModel.textContent.includes('Local model') && localModel.textContent.includes('Qwen3.5 9B'), 'Opening Controls shows the local model bar')
        check(localModel.querySelector('button')?.textContent === 'Use local model', 'Use local model is on the page')
        state.cli = { local: { installed: true, signedIn: true, local: true, memory: 'busy' } }
        await client.invalidateQueries({ queryKey: ['agents'] }); await settle()
        const unload = () => [...document.querySelectorAll('.agents-local button')].find(button => button.textContent === 'Unload')
        check(unload()?.disabled, 'A model that is replying cannot be unloaded')
        state.cli.local.memory = 'idle'
        await client.invalidateQueries({ queryKey: ['agents'] }); await settle()
        await click('Unload')
        check(commands.at(-1).type === 'unloadLocalModel' && !unload(), 'Unload frees the local model and then goes away')
        commands.length = 0; delete state.cli
        await client.invalidateQueries({ queryKey: ['agents'] }); await settle()
        check(document.querySelector('.agents-cli-settings').textContent.includes('Grok Build') && document.querySelector('.agents-cli-settings').textContent.includes('Local model') && document.querySelector('[aria-label="Check Claude Code, Codex, Grok and local models again"]'), 'Grok and local models are listed with Claude Code and Codex')
        check(document.querySelector('[role=switch]').getAttribute('aria-checked') === 'false', 'Autonomy starts off')
        await select('agent-run-limit', '20')
        check(commands.at(-1).type === 'configureRun' && commands.at(-1).minutes === 20 && document.getElementById('agent-run-limit').value === '20', 'Manual research budget is configurable')
        check(!document.getElementById('agent-model').disabled && !document.getElementById('agent-thinking').disabled, 'Startup connection makes model settings ready without manual Connect')
        check(!shouldPersistRemoteQuery(client.getQueryCache().find({ queryKey: ['agents'] })), 'Private chat must not persist in renderer cache')
        check(document.querySelector('.agents-status').textContent === 'Connected', 'Startup connection status')
        check(!commands.some(command => command.type === 'connect'), 'Startup does not require a renderer Connect command')
        check(document.getElementById('agent-model').value === 'claude-code/claude-haiku-5-5', 'Current model is visible')
        check([...document.getElementById('agent-model').options].map(option => option.value).join(',') === 'claude-code/claude-haiku-5-5,codex/gpt-6-luna,local/Qwen3.5-9B-Q4_K_M', 'Haiku, Luna and the local model appear in the picker')
        check(document.getElementById('agent-thinking').textContent.includes('Default (Low)'), 'Current thinking default is visible')
        await select('agent-thinking', 'high')
        check(commands.at(-1).thinking === 'high' && document.getElementById('agent-thinking').value === 'high', 'Thinking selection reaches main process')
        await select('agent-model', 'codex/gpt-6-luna')
        check(commands.at(-1).model === 'codex/gpt-6-luna' && commands.at(-1).thinking === null, 'Model change resets thinking to the new default')
        check(!document.getElementById('agent-thinking').textContent.includes('High') && document.getElementById('agent-thinking').textContent.includes('Medium'), 'Only supported thinking modes are offered')
        await fill('agent-message', 'Show me the charts for AAPL. Keep **my text** and -5%.')
        await click('Send message')
        check(document.querySelector('[role=log]').textContent.includes('Opened the AAPL charts page'), 'Assistant response')
        const copyReply = document.querySelector('.agents-message.assistant button[title="Copy reply as Markdown"]')
        check(copyReply && copyReply.textContent === 'Copy reply', 'Assistant replies offer a Copy reply button')
        check(!document.querySelector('.agents-message.user button[title="Copy reply as Markdown"]'), 'User prompts do not show a reply copy button')
        clipboardUnavailable = true
        copyReply.click(); await settle()
        const copyStatus = copyReply.parentElement.querySelector('[role=status]')
        check(copyStatus.textContent === 'Copy failed', 'A clipboard write failure is announced')
        clipboardUnavailable = false
        const commandCount = commands.length
        copyReply.click(); await settle()
        check(copyStatus.textContent === 'Copied' && clipboardText === formattedReply, 'Retry copies the full reply Markdown and announces success')
        check(commands.length === commandCount, 'Copying a reply does not send an Agent command')
        const reply = document.querySelector('.agents-prose')
        check(reply.querySelector('h2').textContent === 'Your portfolio at a glance', 'Markdown headings render without hash markers')
        check(reply.querySelector('strong').textContent === 'key things to review' && !reply.textContent.includes('**'), 'Bold markers become emphasis')
        check(reply.querySelectorAll('ul > li').length === 3 && reply.querySelector('ul ul em').textContent === 'source dates', 'Dash and asterisk lists render with nested emphasis')
        check(reply.querySelectorAll('ol > li').length === 2 && reply.querySelectorAll('.agents-prose-table tbody tr').length === 2, 'Ordered lists and GFM tables render')
        check(reply.querySelector('pre code').textContent.includes('-5% · A * B'), 'Literal minus signs and multiplication survive inside code')
        check(document.querySelector('.agents-message.user').textContent.includes('**my text** and -5%'), 'User text stays literal')
        check(!reply.querySelector('img, script, [onerror]') && !window.unsafeMarkup, 'Model output cannot load images or execute HTML')
        check(reply.querySelectorAll('a').length === 1, 'Unsafe URL schemes cannot produce links')
        reply.querySelector('a').click(); await settle()
        check(openedLinks[0] === 'https://example.com/research', 'Response links use the external browser bridge')
        const pie = reply.querySelector('.agents-pie')
        check(reply.querySelectorAll('.agents-pie').length === 2 && pie.querySelectorAll('svg path').length === 2, 'Valid pie blocks render native SVG; zero slices have no wedge')
        check(pie.querySelector('figcaption').textContent === 'Portfolio allocation' && pie.querySelector('svg').getAttribute('role') === 'img', 'Pie has an accessible title')
        check(pie.querySelector('tbody').textContent.includes('75075%') && pie.querySelector('tfoot').textContent.includes('1,000100%'), 'Pie table shows amounts, percentages and total')
        check(pie.querySelector('.agents-pie-caption').textContent.includes('no live data'), 'Chart provenance stays visible')
        check(reply.querySelectorAll('.agents-pie svg circle').length === 1 && reply.textContent.includes('<img src=x onerror=alert(1)>'), 'Single category renders a full circle and labels remain literal')
        check(reply.querySelector('.agents-pie-error').textContent.includes('incomplete or invalid'), 'Malformed streaming chart falls back without breaking the response')
        const candlesticks = reply.querySelectorAll('.agents-candlestick')
        const daily = candlesticks[0]
        check(candlesticks.length === 3 && daily.querySelectorAll('.agents-candle').length === 3, 'Candlestick blocks render native SVG candles')
        check(daily.querySelectorAll('.agents-candle.up').length === 2 && daily.querySelectorAll('.agents-candle.down').length === 1, 'Rising, falling and doji candles render')
        check(daily.querySelector('figcaption').textContent === 'AAPL · daily OHLC · USD' && daily.querySelector('svg').getAttribute('role') === 'img', 'Candlesticks have an accessible title and unit')
        const exact = daily.querySelector('details')
        exact.open = true
        check(exact.querySelectorAll('tbody tr').length === 3 && exact.querySelector('tbody tr').textContent === '2026-10-14210215208214', 'Exact OHLC values are inspectable')
        check(daily.querySelector('.agents-candlestick-caption').textContent.includes('no live data'), 'Candlestick source and freshness remain visible')
        check(candlesticks[1].textContent.includes('<script>alert(1)</script>') && !candlesticks[1].querySelector('script,img'), 'Candlestick titles and captions stay literal')
        check(candlesticks[2].querySelectorAll('.agents-candle').length === 200 && candlesticks[2].textContent.includes('Times in UTC'), 'Maximum-length intraday data renders with UTC labels')
        const wick = candlesticks[2].querySelector('.agents-candle line')
        check(Math.abs(Number(wick.getAttribute('y2')) - Number(wick.getAttribute('y1'))) > 190, 'Tight intraday price ranges use the available chart height')
        const scroller = candlesticks[2].querySelector('.agents-candlestick-plot')
        check(scroller.scrollWidth > scroller.clientWidth && scroller.tabIndex === 0, 'Long charts scroll within a keyboard-focusable region')
        check(![...reply.querySelectorAll('.agents-candlestick svg [x], .agents-candlestick svg [y], .agents-candlestick svg [height]')].some(node => [...node.attributes].some(attribute => /NaN|Infinity/.test(attribute.value))), 'Flat and negative-price geometry stays finite')
        check(reply.querySelector('.agents-candlestick-error').textContent.includes('incomplete or invalid'), 'Incomplete streaming candlesticks have a visible safe fallback')
        check(document.getElementById('agent-message').value === '', 'Successful send clears composer')
        const card = document.querySelector('.agents-chat-image')
        card.scrollIntoView({ block: 'center' }); await settle()
        check(card.querySelector('img')?.src === window.portfolioImage && card.textContent.includes('AI-generated image'), 'Trusted generated images display inline outside Markdown')
        check(!shouldPersistRemoteQuery(client.getQueryCache().find({ queryKey: ['agentImages', generatedId] })), 'Private image bytes must not persist in renderer query cache')
        const missing = document.querySelectorAll('.agents-chat-image')[1]
        missing.scrollIntoView({ block: 'center' }); await settle()
        check(missing.textContent.includes('Image unavailable') && !missing.querySelector('img,script,[onerror]'), 'Missing saved images have a visible fallback and literal names')
        const beforeImageEdit = commands.length
        card.querySelector('button').click(); await settle()
        check(document.querySelector('.agents-image-previews img').src === window.portfolioImage && document.getElementById('agent-message').value === 'Edit this image: ', 'Use for edit reattaches actual image pixels without inference')
        check(commands.length === beforeImageEdit, 'Using an image for edit must not send or run a tool')
        card.querySelectorAll('button')[1].click(); await settle()
        check(card.classList.contains('expanded'), 'Image can expand inline')
        card.querySelectorAll('button')[1].click(); await settle()
        await click('×'); await fill('agent-message', '')
        await fill('agent-objective', 'Review portfolio news for meaningful changes')
        await click('Enable autonomous mode')
        check(document.querySelector('[role=switch]').getAttribute('aria-checked') === 'true', 'Explicit autonomy enable')
        check(document.getElementById('agent-model').disabled && document.getElementById('agent-thinking').disabled, 'Model settings are locked during autonomy')
        check(commands.at(-1).intervalMinutes === 15 && commands.at(-1).runs === 4, 'User monitoring bounds')
        check(document.body.innerText.includes('future runs remaining'), 'Visible monitoring schedule')
        await click('Controls')
        check(document.querySelector('.agents-monitoring').textContent.includes('3 runs remaining'), 'Active monitoring stays visible with controls closed')
        await click('Controls')
        await click('Stop')
        check(document.querySelector('[role=switch]').getAttribute('aria-checked') === 'false', 'Stop disables autonomy')
        check(document.body.innerText.includes('Disconnected'), 'Stop disconnects')
        fail = true; await click('Connect')
        check(document.querySelector('[role=alert]').textContent.includes('Fixture connection unavailable'), 'Visible connection failures')
        fail = false; await click('Connect')
        check(document.querySelectorAll('.agents-message').length === 3, 'Conversation survives disconnect/reconnect without a connection notice')
        await paste()
        check(document.querySelectorAll('.agents-image-previews img').length === 1, 'Ctrl+V clipboard image produces a preview')
        await click('×')
        check(!document.querySelector('.agents-image-previews'), 'Attached image can be removed')
        await paste(); await fill('agent-message', 'Update my portfolio from this screenshot')
        await click('Send message')
        check(commands.at(-1).images[0].dataUrl === window.portfolioImage, 'Pasted image bytes must reach the agent')
        check(!document.querySelector('.agents-image-previews'), 'Successful image send clears attachments')
        check(document.body.textContent.includes('Attached image: Portfolio screenshot.png'), 'Sent image remains identified in conversation')
        check(document.querySelector('[aria-label="Review portfolio update"]').textContent.includes('123.45') && portfolioSaves === 0, 'Portfolio values must be previewed before a write')
        await click('Apply portfolio update')
        check(portfolioSaves === 1 && !document.querySelector('[aria-label="Review portfolio update"]'), 'Apply sends a portfolio approval')
        await paste(); await click('Send message')
        check(commands.at(-1).text === '' && commands.at(-1).images.length === 1, 'Image-only submission works')
        await click('Dismiss update')
        check(portfolioSaves === 1, 'Dismissing a preview never saves')
        const picker = document.querySelector('input[aria-label="Attach images"]')
        const files = new DataTransfer(); files.items.add(imageFile()); picker.files = files.files; picker.dispatchEvent(new Event('change', { bubbles: true })); await settle()
        check(document.querySelectorAll('.agents-image-previews img').length === 1, 'File picker attaches images')
        await click('Send message')
        check(document.documentElement.scrollWidth <= innerWidth, 'No horizontal overflow')
        await click('Dismiss update')
        const savedMessages = state.messages.slice(0, 3)
        const beforeNewChat = commands.length
        await paste(); await fill('agent-message', 'Unsent draft')
        const selectedModel = document.getElementById('agent-model').value
        await click('New chat')
        check(state.connected && document.body.innerText.includes('Connected'), 'New chat stays connected')
        check(document.querySelectorAll('.agents-message').length === 0 && document.querySelectorAll('.agents-suggestions button').length === agentQuickPrompts.length, 'New chat returns to the quick prompts')
        check(document.getElementById('agent-model').value === selectedModel && !document.getElementById('agent-thinking').disabled, 'New chat preserves model settings')
        check(!document.querySelector('.agents-image-previews') && document.getElementById('agent-message').value === '', 'New chat clears unsent draft and images')
        check(commands.length === beforeNewChat + 1 && commands.at(-1).type === 'newChat', 'New chat never sends a reconnect command')
        await fill('agent-message', 'Follow-up without reconnecting'); await click('Send message')
        check(commands.at(-1).type === 'send', 'Can send immediately after New chat')
        await click('History')
        check(document.querySelector('[aria-label="Chat history"]').textContent.includes('Saved research'), 'Saved history is visible')
        await fill('agent-message', 'Unsent before reopening')
        await click('Saved research')
        check(document.querySelector('[role=log]').textContent.includes('Saved answer with source dates') && state.connected, 'Opening history restores transcript without disconnect')
        check(document.getElementById('agent-message').value === '', 'Opening history clears the old draft')
        const savedArticle = [...document.querySelectorAll('.agents-chat-history-row')].find(item => item.textContent.includes('Saved research'))
        check(savedArticle.querySelectorAll('button')[1].disabled, 'Active chat cannot be deleted')
        const desktopChatId = state.currentChatId
        const desktopTranscript = JSON.stringify(state.messages)
        state.telegramHistory = { history: [{ id: 'telegram-saved', title: 'Telegram research', createdAt: Date.now(), updatedAt: Date.now() + 1000, model: 'claude-code/claude-haiku-5-5', thinking: null, messageCount: 2 }], currentChatId: 'telegram-current', busy: true, selected: null, error: '' }
        client.setQueryData(['agents'], envelope()); await settle()
        const history = document.querySelector('[aria-label="Chat history"]')
        const rows = () => [...history.querySelectorAll('.agents-chat-history-row')]
        check(rows()[0].querySelector('small').textContent.startsWith('Telegram'), 'Telegram and desktop history are combined by recency with channel labels')
        const channel = history.querySelector('[aria-label="Chat channel"]')
        const chooseChannel = async value => { channel.value = value; channel.dispatchEvent(new Event('change', { bubbles: true })); await settle() }
        await chooseChannel('Desktop')
        check(rows().length === state.history.length && rows().every(row => row.querySelector('small').textContent.startsWith('Desktop')), 'Desktop filter excludes Telegram chats')
        await chooseChannel('Telegram')
        check(rows().length === 1 && rows()[0].textContent.includes('Telegram research'), 'Telegram filter excludes desktop chats')
        await chooseChannel('All')
        const search = history.querySelector('[aria-label="Search chat titles"]')
        const searchFor = async value => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, value)
          search.dispatchEvent(new Event('input', { bubbles: true })); await settle()
        }
        await searchFor('  TELEGRAM  ')
        check(rows().length === 1, 'Chat title search trims spaces and ignores case')
        await searchFor('missing chat')
        check(!rows().length && history.textContent.includes('No chat titles match'), 'Search explains empty results')
        await searchFor('')
        state.error = 'Fixture desktop connection unavailable'
        state.connected = false
        client.setQueryData(['agents'], envelope()); await settle()
        await click('View Telegram chat: Telegram research')
        const reader = document.querySelector('[aria-label="Telegram chat transcript"]')
        check(reader.textContent.includes('Telegram saved answer') && !rows()[0].contains(reader), 'Telegram opens a separate reader even during remote research')
        check(document.activeElement === reader.querySelector('h3'), 'Opening a Telegram transcript focuses its title')
        check(state.currentChatId === desktopChatId && JSON.stringify(state.messages) === desktopTranscript, 'Viewing Telegram history leaves the desktop chat and context unchanged')
        check(rows()[0].querySelectorAll('button')[1].disabled, 'Telegram history deletion is disabled during research')
        history.style.width = '420px'
        check(getComputedStyle(history.querySelector('.agents-chat-history-browser')).display === 'none' && reader.clientWidth === history.clientWidth, 'Narrow layouts give the reader the full history width')
        history.style.width = ''
        await click('Close Telegram transcript')
        check(!document.querySelector('[aria-label="Telegram chat transcript"]') && document.activeElement === search, 'Closing the reader returns focus to history search')
        state.telegramHistory.busy = false; state.error = ''; state.connected = true
        client.setQueryData(['agents'], envelope()); await settle()
        await click('Delete chat: Telegram research')
        check(state.telegramHistory.history.length === 1, 'Telegram deletion requires confirmation')
        await click('Cancel')
        check(state.telegramHistory.history.length === 1 && !history.querySelector('[aria-label="Confirm delete chat"]'), 'Delete confirmation can be canceled')
        await click('Delete chat: Telegram research')
        await click('Confirm delete chat')
        check(!state.telegramHistory.history.length && state.history.length > 0, 'Deleting Telegram history preserves desktop chats')
        await click('History')
        check(!document.querySelector('.agents-workspace-tabs [aria-label=Notifications]'), 'Notifications must live in their own page')
        await click('Trackers')
        check(document.querySelector('[aria-label="Saved trackers"]').textContent.includes('custom catalyst conditions'), 'Full agent-written tracker instructions are inspectable')
        await click('Ask the agent to write a tracker')
        check(document.getElementById('agent-message').value.includes('Save it paused'), 'Tracker creation starts as a reviewable composer prompt')
        await click('Start tracker')
        check(state.trackers[0].enabled && document.querySelector('[aria-label="Saved trackers"]').textContent.includes('Scheduled'), 'Explicit tracker start')
        state.busy = true; client.setQueryData(['agents'], envelope()); await settle()
        await click('Pause tracker')
        check(!state.trackers[0].enabled, 'Pause remains available while the chat is busy')
        state.busy = false; client.setQueryData(['agents'], envelope()); await settle()
        await click('Delete tracker'); check(state.trackers.length === 1, 'Tracker deletion needs confirmation')
        await click('Confirm delete tracker'); check(state.trackers.length === 0, 'Confirmed tracker deletion')
        state.trackers = [{ ...trackerFixture, enabled: false, running: false, nextRunAt: null }]
        await click('Trackers')
        // A streamed response must not reparse selected Markdown or pull the reader down.
        if (!document.getElementById('agent-controls').hidden) await click('Controls')
        for (const embeddedMode of [false, true]) {
          embedded = embeddedMode
          state.currentChatId = 'reading-chat-' + embeddedMode
          state.messages = [{ id: 'reading-fixture', role: 'assistant', at: Date.now(), text: Array.from({ length: 60 }, (_, index) => 'Reading paragraph ' + index + ': highlight these words while a reply streams.').join('\\n\\n') }]
          state.busy = true
          client.setQueryData(['agents'], envelope()); render(); await settle()
          const transcript = document.querySelector('.agents-transcript')
          check(transcript.scrollTop > 0, 'New replies follow the bottom before the reader scrolls away: ' + JSON.stringify({ embeddedMode, top: transcript.scrollTop, height: transcript.scrollHeight, client: transcript.clientHeight, paragraphs: transcript.querySelectorAll('p').length, parent: transcript.parentElement.getBoundingClientRect().height }))
          const middle = (target = transcript) => target.dispatchEvent(new PointerEvent('pointerdown', { button: 1, clientY: 400, bubbles: true, cancelable: true }))
          const releaseMiddle = () => {
            document.dispatchEvent(new PointerEvent('pointerup', { button: 1, bubbles: true }))
            transcript.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }))
          }
          const active = () => transcript.hasAttribute('data-middle-scrolling')
          const moveMiddle = y => document.dispatchEvent(new PointerEvent('pointermove', { clientY: y, bubbles: true }))
          transcript.scrollTop = 300; await settle()
          check(!middle() && active(), 'Middle click starts custom scrolling and prevents native autoscroll')
          releaseMiddle(); await settle()
          check(active() && transcript.scrollTop === 300, 'A middle click latches without moving inside the dead zone')
          moveMiddle(465); await settle()
          check(transcript.scrollTop > 310, 'Pointer below the origin scrolls down smoothly in page and embedded chat')
          const samples = []
          for (let frame = 0; frame < 8; frame++) {
            await new Promise(resolve => requestAnimationFrame(resolve))
            samples.push(transcript.scrollTop)
          }
          check(samples.at(-1) > samples[0] && samples.every((value, index) => !index || value - samples[index - 1] < 50), 'Autoscroll advances over animation frames without large jumps')
          state.messages[0].text += '\\n\\nStreaming during middle-click scrolling'
          client.setQueryData(['agents'], envelope()); await settle()
          check(transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop > 200, 'Streamed replies cannot pull active middle-click scrolling to the bottom')
          moveMiddle(300); await settle()
          const reversing = transcript.scrollTop; await settle()
          check(transcript.scrollTop < reversing, 'Pointer above the origin reverses direction')
          const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
          document.dispatchEvent(escape)
          check(!active() && escape.defaultPrevented, 'Escape stops scrolling before an embedded chat can close')
          const stopped = transcript.scrollTop; await settle()
          check(transcript.scrollTop === stopped, 'Cancellation removes the animation loop')
          middle(); moveMiddle(465); await settle(); releaseMiddle()
          check(!active(), 'Holding middle and moving scrolls only until release')
          middle(); releaseMiddle(); middle(); releaseMiddle()
          check(!active(), 'Another middle click stops latched scrolling')
          middle(); releaseMiddle(); document.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true }))
          check(!active(), 'Mouse wheel stops middle-click scrolling')
          middle(); releaseMiddle(); window.dispatchEvent(new Event('blur'))
          check(!active(), 'Losing window focus stops middle-click scrolling')
          middle(); releaseMiddle(); document.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }))
          check(!active(), 'A normal click stops middle-click scrolling')
          const sourceLink = document.createElement('a'); sourceLink.href = 'https://example.com/'; transcript.append(sourceLink)
          check(middle(sourceLink) && !active(), 'Middle clicks on source links keep their default behavior')
          sourceLink.remove()
          middle(); releaseMiddle()
          state.currentChatId += '-scroll-reset'; client.setQueryData(['agents'], envelope()); await settle()
          check(!active(), 'Switching chats cancels middle-click scrolling')
          const paragraph = transcript.querySelector('.agents-prose p')
          paragraph.scrollIntoView({ block: 'start' }); await settle()
          const position = transcript.scrollTop
          paragraph.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }))
          await settle()
          // Polling can arrive before the first selectionchange during a native drag.
          state.messages[0].text += '\\n\\nUpdate during pointer drag'
          client.setQueryData(['agents'], envelope()); await settle()
          check(!transcript.textContent.includes('Update during pointer drag'), 'Pointerdown protects text before the first selection range is created')
          const selected = document.getSelection()
          const range = document.createRange()
          range.setStart(paragraph.firstChild, 0); range.setEnd(paragraph.firstChild, 17)
          selected.removeAllRanges(); selected.addRange(range)
          document.dispatchEvent(new Event('selectionchange')); await settle()
          const highlighted = selected.toString()
          document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); await settle()
          let mutations = 0
          const observer = new MutationObserver(records => { mutations += records.length })
          observer.observe(transcript.querySelector('.agents-message'), { childList: true, subtree: true, characterData: true })
          for (let index = 0; index < 8; index++) {
            state.messages[0].text += '\\n\\nStreamed update ' + index
            client.setQueryData(['agents'], envelope()); await settle()
          }
          check(selected.toString() === highlighted && highlighted.length > 0, 'Highlight survives streamed updates')
          check(mutations === 0 && !transcript.textContent.includes('Streamed update 7'), 'Selected message DOM stays unchanged across repeated streamed polls')
          check(Math.abs(transcript.scrollTop - position) < 2, 'Highlighting earlier text must not jump to the latest reply')
          check(transcript.textContent.includes('Reply display paused while highlighting'), 'Paused display explains how to resume while Agent keeps working')
          selected.removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); await settle()
          check(transcript.textContent.includes('Streamed update 7'), 'Clearing the selection catches up to the latest reply')
          check(Math.abs(transcript.scrollTop - position) < 2, 'Catching up preserves the earlier reading position')
          observer.disconnect()
          state.messages[0].text += '\\n\\nUpdate while reading above the bottom'
          client.setQueryData(['agents'], envelope()); await settle()
          check(Math.abs(transcript.scrollTop - position) < 2, 'Scrolling away disables forced following even without a selection')
          transcript.scrollTop = transcript.scrollHeight
          transcript.dispatchEvent(new Event('scroll')); await settle()
          state.messages[0].text += '\\n\\nFollow the newest reply again'
          client.setQueryData(['agents'], envelope()); await settle()
          check(transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop < 2, 'Scrolling back to the bottom resumes following')
          // Keyboard selection also pauses updates; changing chats must discard its snapshot.
          const text = transcript.querySelector('.agents-prose p').firstChild
          const keyboardRange = document.createRange(); keyboardRange.setStart(text, 0); keyboardRange.setEnd(text, 7)
          selected.addRange(keyboardRange); document.dispatchEvent(new Event('selectionchange')); await settle()
          state.currentChatId += '-next'
          state.messages = [{ id: 'next-chat', role: 'assistant', at: Date.now(), text: 'Different chat is ready.' }]
          client.setQueryData(['agents'], envelope()); await settle()
          check(transcript.textContent.includes('Different chat is ready.') && !transcript.textContent.includes('Reading paragraph'), 'Chat changes cannot retain a selected snapshot of the previous conversation')
          selected.removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); await settle()
        }
        embedded = false; state.busy = false
        state.messages = savedMessages
        client.setQueryData(['agents'], envelope()); render(); await settle()
        window.showRecovery = async () => {
          embedded = false; state.busy = false; state.connected = false; state.error = ''
          state.messages = [
            { id: 'recovery-request', role: 'user', at: Date.now() - 80000, text: 'Summarize portfolio news' },
            { id: 'recovery-diagnostic', role: 'activity', at: Date.now() - 80000, text: 'Research could not finish.', run: { id: 'recovery-run', startedAt: Date.now() - 80000, endedAt: Date.now(), status: 'failed', limitMinutes: 20, wrappingUp: false, runtimeRetries: 1, error: 'The connection was interrupted.', tools: [
              { name: 'budget_terminal_portfolio', startedAt: Date.now() - 79000, durationMs: 1000, attempts: 1, status: 'succeeded' },
              { name: 'budget_terminal_news', startedAt: Date.now() - 78000, durationMs: 60000, attempts: 3, status: 'timedOut', error: 'The research request timed out.' },
            ] } },
            { id: 'recovery-partial', role: 'assistant', at: Date.now(), text: 'Research is incomplete. Portfolio data was retrieved, but the current news feed did not return. Continue research to retry with the saved evidence.' },
          ]
          client.setQueryData(['agents'], envelope()); render(); await settle()
          document.querySelector('.agents-run summary').click(); await settle()
          document.querySelector('.agents-transcript').scrollTop = 0
        }
        await window.showRecovery()
        check(document.querySelector('.agents-run').textContent.includes('3 attempts') && document.querySelector('.agents-run').textContent.includes('timed out'), 'Run details retain retry counts and failed-source timing')
        await click('Continue research')
        check(commands.at(-1).type === 'continueResearch' && commands.at(-1).runId === 'recovery-run' && state.busy, 'Recovery works from a disconnected session without asking for another Connect')
        check(document.getElementById('agent-run-limit').disabled, 'Research budget is locked during recovery')
        state.busy = false; state.connected = true; state.messages = savedMessages
        client.setQueryData(['agents'], envelope()); render(); await settle()
        window.setWorkspace = async label => { await click(label) }
        window.setEmbedded = async value => { embedded = value; render(); await settle() }
        window.setControls = async open => { if (document.getElementById('agent-controls').hidden === open) await click('Controls') }
        window.prepareNativeSelection = async () => {
          state.currentChatId = 'native-selection-chat'; state.busy = true
          state.messages = [{ id: 'native-selection', role: 'assistant', at: Date.now(), text: Array.from({ length: 40 }, () => 'Highlight these words to read at your own pace while Codex continues working.').join('\\n\\n') }]
          client.setQueryData(['agents'], envelope()); await settle()
          const paragraph = document.querySelector('.agents-prose p')
          // Keep the drag away from the top edge, where Chromium selection autoscrolls.
          document.querySelector('.agents-transcript').scrollTop = 0; await settle()
          const range = document.createRange(); range.setStart(paragraph.firstChild, 0); range.setEnd(paragraph.firstChild, 35)
          const box = range.getBoundingClientRect()
          return { x: Math.round(box.left + 1), y: Math.round(box.top + box.height / 2) }
        }
        window.nativeStreamUpdate = async () => {
          state.messages[0].text += '\\n\\nNative drag streamed update'
          client.setQueryData(['agents'], envelope()); await settle()
          check(!document.querySelector('.agents-prose').textContent.includes('Native drag streamed update'), 'Real mouse drag pauses streamed Markdown')
        }
        window.checkNativeSelection = async () => {
          const highlighted = document.getSelection().toString()
          check(highlighted.length > 12 && highlighted.includes('these words'), 'Real click and drag selects readable reply text: ' + JSON.stringify(highlighted))
          await window.nativeStreamUpdate()
          return 'PASS: real mouse drag highlights reply text and retains it through streamed updates'
        }
        window.finishNativeSelection = async () => {
          document.getSelection().removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); await settle()
          check(document.querySelector('.agents-prose').textContent.includes('Native drag streamed update'), 'Real mouse selection release catches up after clearing')
          state.currentChatId = 'restored-chat'; state.messages = savedMessages; state.busy = false
          client.setQueryData(['agents'], envelope()); await settle()
        }
        return 'PASS: smooth middle-click scrolling in page and embedded chats, dead zone, frame pacing, streaming, direction reversal, hold/release, cancellation and link behavior; selection stability during streaming in page and embedded chats, pointer-drag and keyboard highlights, unchanged selected DOM, reading scroll position, follow resumption, chat-switch selection reset, private history reopening, independent notification page, tracker review/start/pause/delete, automatic startup readiness, connected New chat, preserved model settings, cleared drafts, private inline image display, image edit attachment, missing-image fallback, inline candlestick charts, OHLC inspection, doji/flat/negative/intraday charts, native pie charts, exact values, percentages, accessible tables, safe malformed chart fallback, formatted Markdown, nested lists, tables, code, safe links, literal user text, chat controls, image paste/picker/send, portfolio review, model settings, autonomy, startup readiness and private cache exclusion'
      }
    ` }, bundle: true, jsx: 'automatic', write: false, format: 'iife', loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' }, alias: { '@': join(root, 'src'), '@shared': join(root, 'electron/shared') },
  })
  const assets = join(root, 'out/renderer/assets')
  const css = (await readdir(assets)).find(file => file.endsWith('.css'))!
  await writeFile(join(directory, 'theme.css'), await readFile(join(assets, css)))
  await writeFile(join(directory, 'renderer.js'), bundle.outputFiles[0].text)
  await writeFile(join(directory, 'index.html'), '<link rel="stylesheet" href="theme.css"><style>html,body,#root{height:100%;width:100%;margin:0}#root{display:flex}</style><div id="root"></div><script>window.api={};window.probeErrors=[];window.addEventListener("error",event=>window.probeErrors.push(event.message))</script><script src="renderer.js"></script>')
  const screenshot = resolve(root, '../../output/playwright/agents.png')
  await writeFile(join(directory, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron')
    const { mkdirSync, writeFileSync } = require('node:fs')
    app.disableHardwareAcceleration()
    app.setPath('userData', ${JSON.stringify(join(directory, 'userData'))})
    app.whenReady().then(async () => {
      const window = new BrowserWindow({ show: false, frame: false, width: 1300, height: 900, webPreferences: { backgroundThrottling: false, offscreen: true } })
      try {
        await window.loadFile(${JSON.stringify(join(directory, 'index.html'))})
        mkdirSync(${JSON.stringify(resolve(root, '../../output/playwright'))}, { recursive: true })
        const fixture = await window.webContents.executeJavaScript('window.portfolioImage')
        writeFileSync(${JSON.stringify(resolve(root, '../../output/playwright/agent-portfolio-fixture.png'))}, Buffer.from(fixture.split(',')[1], 'base64'))
        console.log(await window.webContents.executeJavaScript('window.runProbe()'))
        console.log('PASS: configurable run limits, saved diagnostic details and disconnected research continuation UI')
        const middle = await window.webContents.executeJavaScript('window.prepareNativeSelection()')
        window.webContents.sendInputEvent({ type: 'mouseMove', x: middle.x, y: middle.y })
        window.webContents.sendInputEvent({ type: 'mouseDown', x: middle.x, y: middle.y, button: 'middle', clickCount: 1 })
        window.webContents.sendInputEvent({ type: 'mouseUp', x: middle.x, y: middle.y, button: 'middle', clickCount: 1 })
        window.webContents.sendInputEvent({ type: 'mouseMove', x: middle.x, y: middle.y + 80 })
        await new Promise(resolve => setTimeout(resolve, 250))
        if (!await window.webContents.executeJavaScript('document.querySelector(".agents-transcript[data-middle-scrolling]")?.scrollTop > 10')) throw Error('Real middle click must latch and scroll the chat')
        window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
        window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
        await new Promise(resolve => setTimeout(resolve, 50))
        if (await window.webContents.executeJavaScript('!!document.querySelector(".agents-transcript[data-middle-scrolling]")')) throw Error('Real Escape must stop middle-click scrolling')
        console.log('PASS: real middle mouse click, pointer movement and Escape scroll and stop the conversation')
        const drag = await window.webContents.executeJavaScript('window.prepareNativeSelection()')
        window.webContents.sendInputEvent({ type: 'mouseMove', x: drag.x, y: drag.y })
        window.webContents.sendInputEvent({ type: 'mouseDown', x: drag.x, y: drag.y, button: 'left', clickCount: 1 })
        for (const offset of [20, 60, 120, 180, 240]) {
          window.webContents.sendInputEvent({ type: 'mouseMove', x: drag.x + offset, y: drag.y, modifiers: ['leftButtonDown'] })
          await new Promise(resolve => setTimeout(resolve, 30))
          if (offset === 120) await window.webContents.executeJavaScript('window.nativeStreamUpdate()')
        }
        window.webContents.sendInputEvent({ type: 'mouseUp', x: drag.x + 240, y: drag.y, button: 'left', clickCount: 1 })
        await new Promise(resolve => setTimeout(resolve, 100))
        writeFileSync(${JSON.stringify(resolve(root, '../../output/playwright/agents-selection.png'))}, (await window.webContents.capturePage()).toPNG())
        console.log(await window.webContents.executeJavaScript('window.checkNativeSelection()'))
        await window.webContents.executeJavaScript('window.finishNativeSelection()')
        const errors = await window.webContents.executeJavaScript('window.probeErrors')
        if (errors.length) throw Error(errors.join('; '))
        for (const width of [900, 1600, 600]) {
          window.setSize(width, 900)
          await new Promise(resolve => setTimeout(resolve, 150))
          for (const controls of [true, false]) {
            await window.webContents.executeJavaScript('window.setControls(' + controls + ')')
            const sizing = await window.webContents.executeJavaScript('({ viewport: innerWidth, width: document.documentElement.scrollWidth, composer: document.querySelector(".agents-composer").getBoundingClientRect().bottom, height: innerHeight, reply: document.querySelector(".agents-prose").getBoundingClientRect().width, transcript: document.querySelector(".agents-transcript").clientWidth, toolbar: document.querySelector(".agents-header").getBoundingClientRect().height })')
            if (sizing.width > sizing.viewport || (width > 700 && sizing.composer > sizing.height) || sizing.reply > sizing.transcript) throw Error('Layout overflow: ' + JSON.stringify(sizing))
            if (width === 1600 && sizing.toolbar > 44) throw Error('Desktop Agents toolbar must fit in one compact row: ' + JSON.stringify(sizing))
          }
        }
        await window.webContents.executeJavaScript('window.setControls(false); window.setEmbedded(true)')
        window.setSize(420, 900)
        await new Promise(resolve => setTimeout(resolve, 200))
        const embedded = await window.webContents.executeJavaScript('({ width: document.documentElement.scrollWidth, viewport: innerWidth, charts: document.querySelectorAll(".agents-embedded .agents-pie").length, candles: document.querySelectorAll(".agents-embedded .agents-candlestick").length })')
        if (embedded.width > embedded.viewport || embedded.charts !== 2 || embedded.candles !== 3) throw Error('Embedded chart layout failed: ' + JSON.stringify(embedded))
        for (const [width, height, zoom] of [[420, 520, 1], [1380, 900, 1], [1800, 900, 1], [1380, 900, 0.75], [900, 700, 1.25]]) {
          window.setSize(width, height)
          window.webContents.setZoomFactor(zoom)
          await new Promise(resolve => setTimeout(resolve, 150))
          const sizing = await window.webContents.executeJavaScript(\`(() => {
            const chat = document.querySelector('.agents-chat').getBoundingClientRect()
            const composer = document.querySelector('.agents-composer').getBoundingClientRect()
            const send = document.querySelector('.agents-send').getBoundingClientRect()
            const transcript = document.querySelector('.agents-transcript').getBoundingClientRect()
            return { left: composer.left - chat.left, right: chat.right - composer.right, bottom: composer.bottom, height: innerHeight,
              transcriptBottom: transcript.bottom, composerTop: composer.top, sendRight: send.right, composerRight: composer.right,
              width: document.documentElement.scrollWidth, viewport: innerWidth }
          })()\`)
          if (Math.abs(sizing.left - 8) > 1 || Math.abs(sizing.right - 8) > 1 || sizing.bottom > sizing.height || sizing.transcriptBottom > sizing.composerTop + 1 || sizing.sendRight > sizing.composerRight || sizing.width > sizing.viewport) {
            throw Error('Embedded composer must fill its pane and stay visible at ' + [width, height, zoom] + ': ' + JSON.stringify(sizing))
          }
        }
        writeFileSync(${JSON.stringify(resolve(root, '../../output/playwright/agents-composer-embedded.png'))}, (await window.webContents.capturePage()).toPNG())
        console.log('PASS: embedded composer fills narrow and wide panes at normal, reduced and enlarged zoom')
        window.webContents.setZoomFactor(1)
        await window.webContents.executeJavaScript('window.setEmbedded(false)')
        window.setSize(1300, 900)
        await new Promise(resolve => setTimeout(resolve, 200))
        await window.webContents.executeJavaScript('document.querySelector(".agents-transcript").scrollTop = 0')
        mkdirSync(${JSON.stringify(resolve(root, '../../output/playwright'))}, { recursive: true })
        writeFileSync(${JSON.stringify(screenshot)}, (await window.webContents.capturePage()).toPNG())
        await window.webContents.executeJavaScript('document.querySelector(".agents-pie").scrollIntoView({ block: "start" })')
        await new Promise(resolve => setTimeout(resolve, 150))
        writeFileSync(${JSON.stringify(resolve(root, '../../output/playwright/agents-pie.png'))}, (await window.webContents.capturePage()).toPNG())
        await window.webContents.executeJavaScript('document.querySelector(".agents-candlestick").scrollIntoView({ block: "start" })')
        await new Promise(resolve => setTimeout(resolve, 150))
        writeFileSync(${JSON.stringify(resolve(root, '../../output/playwright/agents-candlestick.png'))}, (await window.webContents.capturePage()).toPNG())
        await window.webContents.executeJavaScript('document.querySelector(".agents-chat-image").scrollIntoView({ block: "center" })')
        await new Promise(resolve => setTimeout(resolve, 150))
        writeFileSync(${JSON.stringify(resolve(root, '../../output/playwright/agents-images.png'))}, (await window.webContents.capturePage()).toPNG())
        await window.webContents.executeJavaScript('window.setWorkspace("Trackers")')
        writeFileSync(${JSON.stringify(resolve(root, '../../output/playwright/agents-workspace.png'))}, (await window.webContents.capturePage()).toPNG())
        await window.webContents.executeJavaScript('window.setWorkspace("Trackers"); window.showRecovery()')
        await new Promise(resolve => setTimeout(resolve, 150))
        writeFileSync(${JSON.stringify(resolve(root, '../../output/playwright/agents-recovery.png'))}, (await window.webContents.capturePage()).toPNG())
        window.setSize(420, 900)
        await window.webContents.executeJavaScript('window.setEmbedded(true)')
        await new Promise(resolve => setTimeout(resolve, 150))
        const recoverySize = await window.webContents.executeJavaScript('({ width: document.documentElement.scrollWidth, viewport: innerWidth, details: document.querySelector(".agents-run").getBoundingClientRect().width, transcript: document.querySelector(".agents-transcript").clientWidth })')
        if (recoverySize.width > recoverySize.viewport || recoverySize.details > recoverySize.transcript) throw Error('Recovery layout overflow: ' + JSON.stringify(recoverySize))
        writeFileSync(${JSON.stringify(resolve(root, '../../output/playwright/agents-recovery-embedded.png'))}, (await window.webContents.capturePage()).toPNG())
        app.exit(0)
      } catch (error) { console.error(error); app.exit(1) }
    })
  `)
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: directory, LOCALAPPDATA: directory }
  delete env.ELECTRON_RUN_AS_NODE
  const result = await new Promise<{ code: number | null; output: string }>((resolveRun, reject) => {
    const child = spawn(require('electron') as string, [join(directory, 'main.cjs')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const timer = setTimeout(() => { child.kill(); reject(new Error('Agents UI probe timed out')) }, 40_000)
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('exit', code => { clearTimeout(timer); resolveRun({ code, output }) })
  })
  assert.equal(result.code, 0, result.output)
  console.log(result.output.trim())
  console.log('Screenshot:', screenshot)
} finally {
  assert(directory.startsWith(join(tmpdir(), 'budget-agents-ui-')))
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
