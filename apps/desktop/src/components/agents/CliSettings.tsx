import type { AgentsCommand, AgentsState, CliStatus } from '@shared/agents'

type Perform = (command: AgentsCommand) => Promise<boolean>

/** Shown on the Agents page while a local model is selected, or with Controls open. Claude Code and Codex status remain under Controls. */
export function LocalModelBar({ agent, locked, perform }: { agent?: AgentsState; locked: boolean; perform: Perform }) {
  const status = agent?.cli?.local
  const local = (agent?.models ?? []).filter(model => model.id.startsWith('local/'))
  const active = local.find(model => model.id === agent?.model)
  const choice = active ?? local[0]
  const text = !status ? 'Checking this computer…'
    : status.error ? status.error
      : !status.installed ? 'Not set up. Open Settings → Labs → Local agent and select Install runtime.'
        : status.memory === 'busy' ? 'Working. Using GPU memory.'
        : status.memory === 'idle' ? 'In GPU memory. Unloads after 3 idle minutes.'
        : active ? 'In use'
          : choice ? 'Ready on this computer. No account or API key.'
            : 'Ready. Select Check again if the model is not in the Model list yet.'
  return <div className="agents-local" role="group" aria-label="Local model">
    <span className={`agents-cli-dot${status?.signedIn ? ' ready' : ''}`} aria-hidden="true" />
    <strong>Local model</strong>
    {choice && <span className="agents-local-name">{choice.name.replace(/ · Local model$/, '')}</span>}
    <p role={status?.error ? 'alert' : 'status'}>{text}</p>
    {status?.memory && <button type="button" disabled={status.memory === 'busy'} onClick={() => void perform({ type: 'unloadLocalModel' })}>Unload</button>}
    {choice && !active && <button type="button" disabled={locked || !agent?.connected} onClick={() => void perform({ type: 'configure', model: choice.id, thinking: null })}>Use local model</button>}
  </div>
}

/** Install and sign-in state of the runtimes Agents use. CLI sign-in happens in the CLI itself. Local models stay on this computer. */
export function CliSettings({ agent, locked, perform }: { agent?: AgentsState; locked: boolean; perform: Perform }) {
  return <div className="agents-cli-settings">
    <CliRow name="Claude Code" status={agent?.cli?.claudeCode} install="Install Claude Code, run claude in a terminal and sign in with /login." signIn="Run claude in a terminal and sign in with /login." />
    <CliRow name="Codex" status={agent?.cli?.codex} install="Install the Codex CLI, then run codex login in a terminal." signIn="Run codex login in a terminal." />
    <CliRow name="Grok Build" status={agent?.cli?.grok} install="Install Grok Build, then run grok login in a terminal." signIn="Run grok login in a terminal." />
    <CliRow name="Local model" local status={agent?.cli?.local} install="Open Settings → Labs → Local agent and select Install runtime." signIn="Download a model in Settings → Labs → Local agent." />
    <div className="agents-cli-actions"><button type="button" disabled={locked} aria-label="Check Claude Code, Codex, Grok and local models again" onClick={() => void perform({ type: 'cliCheck' })}>Check again</button></div>
  </div>
}

function CliRow({ name, status, install, signIn, local = false }: { name: string; status?: CliStatus; install: string; signIn: string; local?: boolean }) {
  const plan = status?.plan ? ` (${status.plan.replace(/^./, letter => letter.toUpperCase())})` : ''
  const text = !status ? 'Checking…'
    : status.error ? status.error
      : !status.installed ? `${local ? 'Not set up' : 'Not found'}. ${install}`
        : !status.signedIn ? (local ? `No model yet. ${signIn}` : `Installed, not signed in. ${signIn}`)
          : local ? 'Runs on this computer\'s GPU. No account or API key.'
            : `Signed in${plan}. Usage counts toward your plan's limits.`
  return <div className="agents-cli-row">
    <span className={`agents-cli-dot${status?.signedIn ? ' ready' : ''}`} aria-hidden="true" />
    <div><strong>{name}</strong><p role={status?.error ? 'alert' : 'status'}>{text}</p></div>
  </div>
}
