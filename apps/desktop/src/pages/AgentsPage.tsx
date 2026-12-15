import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentImage } from '@shared/agents'
import { agentRuntimeLabel, agentRuntimeOf } from '@shared/agents'
import { useAgentComposer } from '@/api/agentComposer'
import { AgentMessages } from '@/components/agents/AgentMessages'
import { AgentWorkspacePanel } from '@/components/agents/AgentWorkspacePanel'
import { CliSettings, LocalModelBar } from '@/components/agents/CliSettings'
import { useAgentTranscript } from '@/components/agents/useAgentTranscript'
import { agentQuickPrompts } from '@shared/agentPrompts'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import '@/styles/agents.css'

export function AgentsPage({ onStatusChange, favorite = false, savingFavorite = false, onToggleFavorite, embedded = false, instanceId }: {
  onStatusChange: (panels: PanelStatus[], path: string) => void
  favorite?: boolean
  savingFavorite?: boolean
  onToggleFavorite?: () => void
  embedded?: boolean
  instanceId?: string
}) {
  const idPrefix = instanceId ?? (embedded ? 'dashboard-agent' : 'agent')
  const { query, agent, draft, objective, interval, runs, images, update, pending, error, readingImages, perform, send, addImages, attachImage } = useAgentComposer()
  const setDraft = (draft: string) => update({ draft })
  const setObjective = (objective: string) => update({ objective })
  const setInterval = (interval: number) => update({ interval })
  const setRuns = (runs: number) => update({ runs })
  const [showControls, setShowControls] = useState(false)
  const { transcript, visibleMessages, readingSelection } = useAgentTranscript(agent?.messages, agent?.currentChatId, agent?.portfolioProposal?.id)
  const imagePicker = useRef<HTMLInputElement>(null)
  const onUseImage = useCallback((image: AgentImage) => {
    if (attachImage(image)) document.getElementById(`${idPrefix}-message`)?.focus()
  }, [attachImage, idPrefix])

  useEffect(() => {
    onStatusChange([{ label: 'Agents', envelope: query.data, loading: query.isPending, error: query.error }], '')
  }, [query.data, query.isPending, query.error, onStatusChange])

  const locked = pending || !!agent?.busy
  const models = agent?.models ?? []
  const selectedModel = models.find(model => model.id === agent?.model)
  const settingsLocked = locked || !agent?.connected || !!agent?.autonomy
  const label = agentRuntimeLabel(agent?.model)
  const settingsReason = agent?.busy ? `Settings are locked while ${label} is working.`
    : agent?.autonomy ? 'Turn off autonomous mode to change settings.'
      : !agent?.connected ? `Connect ${label} to load available models and thinking modes.`
        : ''
  const modelValue = selectedModel?.id ?? agent?.model ?? ''
  const thinkingValue = modelValue ? agent?.thinking ?? '' : ''
  // Embedded panes are narrow: until a connection loads models, the Model and Thinking boxes only say "Connect to load…".
  const compactSettings = embedded && !agent?.connected && !models.length
  const rawError = error || agent?.error || (query.error ? String(query.error) : '')
  const thinkingLabel = (id: string) => ({ xhigh: 'Extra high', max: 'Maximum' }[id] ?? id.charAt(0).toUpperCase() + id.slice(1))

  return <div className={`agents-page${embedded ? ' agents-embedded' : ''}`} onPaste={event => {
    const files = [...event.clipboardData.files].filter(file => file.type.startsWith('image/'))
    if (files.length) { event.preventDefault(); void addImages(files) }
  }}>
    <header className="agents-header">
      <h1>Agents <span>{label}</span></h1>
      <div className="agents-model-settings" tabIndex={settingsReason ? 0 : undefined} aria-label={settingsReason ? `Agent model settings. ${settingsReason}` : 'Agent model settings'}>
      {settingsReason && agent?.connected && <p className="agents-settings-lock">{settingsReason}</p>}
      {!compactSettings && <><label htmlFor={`${idPrefix}-model`}>Model<select id={`${idPrefix}-model`} value={modelValue} disabled={settingsLocked || !models.length}
        onChange={event => void perform({ type: 'configure', model: event.target.value, thinking: null })}>
        {!modelValue && <option value="">Connect to load models</option>}
        {modelValue && !selectedModel && <option value={modelValue}>{modelValue}</option>}
        {models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
      </select></label>
      <label htmlFor={`${idPrefix}-thinking`}>Thinking<select id={`${idPrefix}-thinking`} value={thinkingValue} disabled={settingsLocked || !selectedModel?.thinkingModes.length}
        onChange={event => agent?.model && void perform({ type: 'configure', model: agent.model, thinking: event.target.value || null })}>
        <option value="">{selectedModel ? `Default (${thinkingLabel(selectedModel.defaultThinking)})` : 'Connect to load modes'}</option>
        {thinkingValue && !selectedModel?.thinkingModes.some(mode => mode.id === thinkingValue) && <option value={thinkingValue}>{thinkingLabel(thinkingValue)} (current)</option>}
        {selectedModel?.thinkingModes.map(mode => <option key={mode.id} value={mode.id} title={mode.description}>{thinkingLabel(mode.id)}{mode.description ? ` · ${mode.description}` : ''}</option>)}
      </select></label></>}
      </div>
      <div className="agents-actions"><span className={`agents-status ${agent?.busy ? 'working' : agent?.connected ? 'connected' : ''}`}>{agent?.busy ? agent.connected ? 'Working…' : 'Connecting…' : agent?.connected ? 'Connected' : 'Disconnected'}</span>
        {agent?.autonomy && <span className="agents-monitoring" role="status">Monitoring · {agent.runsRemaining} runs remaining</span>}
        <button disabled={locked || !!agent?.connected} onClick={() => void perform({ type: 'connect' })}>Connect</button>
        <button type="button" disabled={!agent?.busy && !agent?.autonomy && !agent?.trackers?.some(tracker => tracker.running) && !pending} onClick={() => void perform({ type: 'stop' })}>Stop</button>
        <button disabled={locked || !!agent?.autonomy} onClick={() => void perform({ type: 'newChat' })}>New chat</button>
        <button aria-expanded={showControls} aria-controls={`${idPrefix}-controls`} onClick={() => setShowControls(!showControls)}>Controls</button>
        {onToggleFavorite && <button type="button" disabled={savingFavorite} onClick={onToggleFavorite} aria-pressed={favorite} aria-label={favorite ? 'Remove page from favorites' : 'Add page to favorites'} title={favorite ? 'Remove page from favorites' : 'Add page to favorites'}>{favorite ? '★' : '☆'}</button>}
      </div>
    </header>
    {(agentRuntimeOf(agent?.model) === 'local' || showControls) && (
      <LocalModelBar agent={agent} locked={settingsLocked} perform={perform} />
    )}
    {rawError && (
      <div role="alert" className="agents-error">
        <span>{friendlyAgentError(rawError, label)}</span>
        <details className="mt-1 text-2xs text-text-muted">
          <summary className="cursor-pointer select-none hover:text-text">Technical details</summary>
          <span className="agents-error-detail mt-1 block" title={rawError}>{rawError}</span>
        </details>
      </div>
    )}
    <AgentWorkspacePanel agent={agent} locked={locked} perform={perform} setDraft={setDraft} showTelegram={!embedded} pending={pending} />
    <div className={`agents-layout${showControls ? ' with-controls' : ''}`}>
      <section className="agents-chat" aria-label={`Chat with ${label}`}>
        <div ref={transcript} className="agents-transcript" role="log" aria-label="Conversation" aria-live="polite">
          {!agent?.messages.some(message => message.role !== 'activity') && <div className="agents-welcome"><div className="agents-mark" aria-hidden="true"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 6h16v11H9l-5 4V6Z" strokeLinejoin="round"/><path d="m8 10 3 2-3 2m5 0h3" strokeLinecap="round" strokeLinejoin="round"/></svg></div>
            {!agent?.connected ? (
              <>
                <h2>Connect an agent</h2>
                <p>Use an AI assistant with your watchlist, portfolio, and saved records. The MCP server runs locally; records your agent reads are sent to your chosen agent provider, unless you use a local GPU model.</p>
                <div className="mt-2 grid w-full max-w-xl grid-cols-1 gap-2 text-left text-2xs sm:grid-cols-2">
                  <div className="border border-border bg-surface-raised p-2.5">
                    <p className="font-semibold text-text">Option A · Cloud CLI (fastest)</p>
                    <p className="mt-1 text-text-muted">Install and sign in once to <strong>Claude Code</strong>, <strong>Codex CLI</strong>, or <strong>Grok Build</strong> in a terminal, then click <strong>Connect</strong> above.</p>
                  </div>
                  <div className="border border-border bg-surface-raised p-2.5">
                    <p className="font-semibold text-text">Option B · On-device local model</p>
                    <p className="mt-1 text-text-muted">Requires a discrete NVIDIA/AMD/Intel Arc GPU or Apple silicon. Enable in <strong>Settings → Labs → Local agent</strong>.</p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                  <button type="button" className="agents-primary" disabled={locked} onClick={() => void perform({ type: 'connect' })}>Check connection</button>
                  <button type="button" onClick={() => setShowControls(true)}>Setup steps &amp; CLI settings</button>
                </div>
              </>
            ) : (
              <>
                <h2>What would you like to explore?</h2>
                <p>{agentRuntimeOf(agent?.model) === 'local' ? 'Research your watchlist. Understand your portfolio. Read your saved records on this computer.' : 'Research your watchlist. Understand your portfolio. The MCP server runs locally; records your agent reads are sent to your chosen agent provider.'}</p>
                <div className="agents-suggestions">{agentQuickPrompts.map(({ label, prompt }) => <button key={label} type="button" onClick={() => {
                  setDraft(prompt)
                  document.getElementById(`${idPrefix}-message`)?.focus()
                }}>{label} <span aria-hidden="true">↗</span></button>)}</div>
              </>
            )}
          </div>}
          <AgentMessages assistant={label} messages={visibleMessages} imagesLocked={locked || readingImages || images.length >= 4} onUseImage={onUseImage} />
          {readingSelection && agent?.busy && <p className="agents-thinking" role="status">Reply display paused while highlighting. Clear the selection to show the latest reply.</p>}
          {agent?.busy && <p className="agents-thinking" role="status">{agent.connected ? `${label} is working. You can switch pages while it runs.` : `Connecting to ${label}… You can switch pages while it loads.`}</p>}
          {agent?.portfolioProposal && <section className="agents-portfolio-review" aria-label="Review portfolio update">
            <h2>Review portfolio update · {agent.portfolioProposal.portfolioName}</h2>
            <p>{agent.portfolioProposal.summary}</p><p>Check tickers, quantities, currencies and costs against your screenshot. Unlisted positions and omitted fields stay unchanged.</p>
            <div className="agents-review-table"><table><thead><tr><th scope="col">Field</th><th scope="col">Saved value</th><th scope="col">Proposed value</th></tr></thead><tbody>{agent.portfolioProposal.changes.map((change, index) => <tr key={index}><td>{change.field}</td><td>{change.before}</td><td>{change.after}</td></tr>)}</tbody></table></div>
            <div className="agents-review-actions"><button type="button" className="agents-primary" disabled={locked} onClick={() => void perform({ type: 'portfolioDecision', id: agent.portfolioProposal!.id, approve: true })}>Apply portfolio update</button><button type="button" disabled={locked} onClick={() => void perform({ type: 'portfolioDecision', id: agent.portfolioProposal!.id, approve: false })}>Dismiss update</button></div>
          </section>}
        </div>
        <form className="agents-composer" onSubmit={event => { event.preventDefault(); void send() }} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { event.preventDefault(); void addImages([...event.dataTransfer.files]) }}>
          <input ref={imagePicker} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden aria-label="Attach images" onChange={event => { void addImages([...event.target.files ?? []]); event.target.value = '' }} />
          {images.length > 0 && <div className="agents-image-previews" aria-label="Attached images">{images.map((image, index) => <figure key={index}><img src={image.dataUrl} alt={image.name} /><figcaption>{image.name}</figcaption><button type="button" disabled={locked} aria-label={`Remove image ${image.name}`} onClick={() => update({ images: images.filter((_, position) => position !== index) })}>×</button></figure>)}</div>}
          <label htmlFor={`${idPrefix}-message`} className="agents-sr-only">Message {label}</label><textarea id={`${idPrefix}-message`} placeholder={agent?.connected ? `Message ${label}…` : `Connect ${label} to start a conversation…`} value={draft} maxLength={20_000} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }} />
          <div className="agents-composer-toolbar"><button type="button" disabled={locked || readingImages || images.length >= 4} onClick={() => imagePicker.current?.click()}>{readingImages ? 'Reading image…' : 'Attach image'}</button><span>Ctrl+V to paste · Shift+Enter for a new line</span><button className="agents-primary agents-send" aria-label="Send message" disabled={locked || readingImages || !agent?.connected || !!agent?.portfolioProposal || (!draft.trim() && !images.length)} type="submit"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20V4m-7 7 7-7 7 7" strokeLinecap="round" strokeLinejoin="round"/></svg></button></div>
        </form>
      </section>
      <aside id={`${idPrefix}-controls`} className="agents-aside" hidden={!showControls}>
        <section><div className="agents-section-title"><h2>Autonomous mode</h2><span className={agent?.autonomy ? 'agents-on' : 'agents-off'}>{agent?.autonomy ? 'ON' : 'OFF'}</span></div><p>Run a research objective at an interval while the app stays open. Starts off every time you launch.</p>
          <label htmlFor={`${idPrefix}-objective`}>Monitoring objective</label><textarea id={`${idPrefix}-objective`} placeholder="E.g. Review my portfolio news and flag material changes with sources." value={objective} maxLength={10_000} disabled={!!agent?.autonomy} onChange={event => setObjective(event.target.value)} />
          <div className="agents-monitor-options"><label>Every<select aria-label="Monitoring interval" value={interval} disabled={!!agent?.autonomy} onChange={event => setInterval(Number(event.target.value))}>{[5, 15, 30, 60].map(value => <option key={value} value={value}>{value} min</option>)}</select></label><label>Run limit<select aria-label="Monitoring run limit" value={runs} disabled={!!agent?.autonomy} onChange={event => setRuns(Number(event.target.value))}>{[1, 2, 4, 8, 12].map(value => <option key={value} value={value}>{value} runs</option>)}</select></label></div>
          <button role="switch" aria-checked={agent?.autonomy ?? false} aria-label="Autonomous mode" className={agent?.autonomy ? '' : 'agents-primary'} disabled={!agent?.autonomy && (locked || !agent?.connected || !objective.trim())} onClick={() => void perform(agent?.autonomy ? { type: 'autonomy', enabled: false } : { type: 'autonomy', enabled: true, objective, intervalMinutes: interval, runs })}>{agent?.autonomy ? 'Turn off autonomous mode' : 'Enable autonomous mode'}</button>
          {agent?.autonomy && <p role="status">{agent.runsRemaining} future runs remaining{agent.nextRunAt ? ` · Next at ${new Date(agent.nextRunAt).toLocaleTimeString()}` : ' · Running now'}</p>}
        </section>
        <section><h2>Connected to your terminal</h2><ul><li>Use Budget Terminal MCP research and saved-data tools</li><li>Edit saved records and settings when requested</li><li>Capture app screenshots, open pages and select tickers</li><li>Paste portfolio screenshots with Ctrl+V for reviewed updates</li></ul><p>Portfolio screenshot imports require Apply portfolio update. Autonomous monitoring can create notifications, but cannot edit financial records or tracker definitions. Chats, notifications and tracker definitions are saved locally; uploaded images are stored privately with chat references. Review and start trackers in the Trackers panel. Claude Code, Codex and Grok usage counts toward the plan you signed in with. A local model runs on this computer's GPU and does not use an account.</p></section>
        <section><h2>Images</h2><p>Models that accept images read attached images, including portfolio screenshots, and can propose reviewed portfolio updates from them. Image generation and editing are not available.</p></section>
        <section><h2>Research limits and recovery</h2><label htmlFor={`${idPrefix}-run-limit`}>Manual run limit<select id={`${idPrefix}-run-limit`} value={agent?.runLimitMinutes ?? 10} disabled={locked || !!agent?.autonomy} onChange={event => void perform({ type: 'configureRun', minutes: Number(event.target.value) })}>{[5, 10, 20, 30].map(minutes => <option key={minutes} value={minutes}>{minutes} minutes</option>)}</select></label><p>Each run allows up to 80 tool attempts and reserves time to write an answer. Temporary read failures retry up to three times. Most research calls time out after one minute; large scans allow up to five minutes. Monitoring and trackers keep a ten-minute limit. Use Stop to cancel sooner.</p><p>Run details show timing, retries and failures. Continue research reconnects if needed and uses bounded saved evidence with edits and image generation disabled. Missing or stale coverage stays visible.</p></section>
        <section><h2>Get connected</h2><p>Agents run on your own signed-in command-line tools: Claude Code (the latest Claude Haiku), the Codex CLI (the latest GPT Luna) and Grok Build (the latest fast or mini Grok). No API key is needed, and Budget Terminal never sees your sign-in. Sign in once in a terminal. Local models run on this computer when it has a compatible GPU. Open Settings → Labs → Local agent to install the runtime and download a model. The model loads for your first message and unloads after 3 idle minutes, or when you select Unload. Integrated graphics are not enough. Agents connect automatically at startup when any one is ready. With no saved choice they start on Claude Haiku, then Codex Luna, then Grok, then a local model.</p><p>Only Budget Terminal tools are enabled, plus web search and fetch on Claude Code, Codex and Grok. Local models have no web search. Shell, file and edit tools, plugins, hooks, skills and CLAUDE.md files stay off. Grok can still start MCP servers saved in its own config; Budget Terminal refuses those permission requests. Chats are not kept as the CLI's session history.</p><CliSettings agent={agent} locked={locked || !!agent?.autonomy} perform={perform} /></section>
      </aside>
    </div>
  </div>
}

/** Lead a raw runtime failure with what to do next; the raw text stays underneath for diagnosis. */
function friendlyAgentError(raw: string, label: string): string {
  if (/none of claude code, codex, grok or a local model|neither codex nor claude code/i.test(raw)) return 'Sign in to Claude Code, Codex or Grok, or set up a local model on a computer with a compatible GPU. Open Controls → Get connected for the steps, then select Check again.'
  if (/compatible gpu/i.test(raw)) return 'Local models need a compatible GPU. Integrated graphics and virtual displays are not enough.'
  if (/local model/i.test(raw)) return 'The local model reported a problem. Check Settings → Labs → Local agent, or choose another model.'
  if (/not found|not signed in|codex login|grok login|run `?claude/i.test(raw)) return 'Sign in to Claude Code, Codex or Grok, or set up a local model under Settings → Labs. Then select Check again.'
  if (/auth|login|sign.?in|credential|401|403/i.test(raw)) return `${label} needs you to sign in again. Check Controls → Get connected, then select Check again.`
  if (/usage limit|rate limit|429/i.test(raw)) return `${label} reached a plan usage limit. Wait for it to reset, or choose another model.`
  if (/timed? ?out|timeout|ECONNRESET|network|offline/i.test(raw)) return `${label} lost its connection. Select Connect to retry.`
  return `${label} reported a problem.`
}
