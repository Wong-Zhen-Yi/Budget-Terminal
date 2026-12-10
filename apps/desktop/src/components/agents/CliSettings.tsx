import type { AgentsCommand, AgentsState, CliStatus } from '@shared/agents'

type Perform = (command: AgentsCommand) => Promise<boolean>

/** The local model stays on the Agents page itself. Claude Code and Codex status remain under Controls. */
export function LocalModelBar({ agent, locked, perform }: { agent?: AgentsState; locked: boolean; perform: Perform }) {
  const status = agent?.cli?.ollama
  const local = (agent?.models ?? []).filter(model => model.id.startsWith('ollama/'))
  const active = local.find(model => model.id === agent?.model)
  const text = !status ? 'Checking this computer…'
    : status.error ? status.error
      : !status.installed ? 'Not installed. Open Settings → Labs → Local agent and select Install Ollama.'
        : !status.signedIn ? 'Not running. Select Check again to start it.'
          : active ? 'In use'
            : local[0] ? 'Ready on this computer. No account or API key.'
              : 'Running. Select Check again if the local model is not in the Model list yet.'
  const choice = local[0]
  return <div className="agents-local" role="group" aria-label="Local model">
    <span className={`agents-cli-dot${status?.signedIn ? ' ready' : ''}`} aria-hidden="true" />
    <strong>Local model</strong>
    <span className="agents-local-name">Ollama</span>
    <p role={status?.error ? 'alert' : 'status'}>{text}</p>
    {choice && !active && <button type="button" disabled={locked || !agent?.connected} onClick={() => void perform({ type: 'configure', model: choice.id, thinking: null })}>Use local model</button>}
  </div>
}

/** Install and sign-in state of the runtimes Agents use. CLI sign-in happens in the CLI itself. Ollama stays on this computer. */
export function CliSettings({ agent, locked, perform }: { agent?: AgentsState; locked: boolean; perform: Perform }) {
  return <div className="agents-cli-settings">
    <CliRow name="Claude Code" status={agent?.cli?.claudeCode} install="Install Claude Code, run claude in a terminal and sign in with /login." signIn="Run claude in a terminal and sign in with /login." />
    <CliRow name="Codex" status={agent?.cli?.codex} install="Install the Codex CLI, then run codex login in a terminal." signIn="Run codex login in a terminal." />
    <CliRow name="Grok Build" status={agent?.cli?.grok} install="Install Grok Build, then run grok login in a terminal." signIn="Run grok login in a terminal." />
    <CliRow name="Ollama" local status={agent?.cli?.ollama} install="Open Settings → Labs → Local agent and select Install Ollama." signIn="Select Check again to start it, or Download model if it has no model yet." />
    <div className="agents-cli-actions"><button type="button" disabled={locked} aria-label="Check Claude Code, Codex, Grok and Ollama again" onClick={() => void perform({ type: 'cliCheck' })}>Check again</button></div>
  </div>
}

function CliRow({ name, status, install, signIn, local = false }: { name: string; status?: CliStatus; install: string; signIn: string; local?: boolean }) {
  const plan = status?.plan ? ` (${status.plan.replace(/^./, letter => letter.toUpperCase())})` : ''
  const text = !status ? 'Checking…'
    : status.error ? status.error
      : !status.installed ? `Not found. ${install}`
        : !status.signedIn ? (local ? `Not running. ${signIn}` : `Installed, not signed in. ${signIn}`)
          : local ? 'Running on this computer\'s discrete GPU. No account or API key.'
            : `Signed in${plan}. Usage counts toward your plan's limits.`
  return <div className="agents-cli-row">
    <span className={`agents-cli-dot${status?.signedIn ? ' ready' : ''}`} aria-hidden="true" />
    <div><strong>{name}</strong><p role={status?.error ? 'alert' : 'status'}>{text}</p></div>
  </div>
}
