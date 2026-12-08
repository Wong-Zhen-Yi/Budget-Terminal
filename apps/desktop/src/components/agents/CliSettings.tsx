import type { AgentsCommand, AgentsState, CliStatus } from '@shared/agents'

type Perform = (command: AgentsCommand) => Promise<boolean>

/** Install and sign-in state of the two CLIs Agents run on. Sign-in always happens in the CLI itself. */
export function CliSettings({ agent, locked, perform }: { agent?: AgentsState; locked: boolean; perform: Perform }) {
  return <div className="agents-cli-settings">
    <CliRow name="Claude Code" status={agent?.cli?.claudeCode} install="Install Claude Code, run claude in a terminal and sign in with /login." signIn="Run claude in a terminal and sign in with /login." />
    <CliRow name="Codex" status={agent?.cli?.codex} install="Install the Codex CLI, then run codex login in a terminal." signIn="Run codex login in a terminal." />
    <div className="agents-cli-actions"><button type="button" disabled={locked} aria-label="Check Claude Code and Codex sign-in again" onClick={() => void perform({ type: 'cliCheck' })}>Check again</button></div>
  </div>
}

function CliRow({ name, status, install, signIn }: { name: string; status?: CliStatus; install: string; signIn: string }) {
  const plan = status?.plan ? ` (${status.plan.replace(/^./, letter => letter.toUpperCase())})` : ''
  const text = !status ? 'Checking…'
    : status.error ? status.error
      : !status.installed ? `Not found. ${install}`
        : !status.signedIn ? `Installed, not signed in. ${signIn}`
          : `Signed in${plan}. Usage counts toward your plan's limits.`
  return <div className="agents-cli-row">
    <span className={`agents-cli-dot${status?.signedIn ? ' ready' : ''}`} aria-hidden="true" />
    <div><strong>{name}</strong><p role="status">{text}</p></div>
  </div>
}
