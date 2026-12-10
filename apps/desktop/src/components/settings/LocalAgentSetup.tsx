import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { LocalAgentAction, LocalAgentSetupStatus } from '@shared/contract'
import { api, queryKeys } from '@/api/client'
import { reads } from '@/api/reads'
import { readOptions } from '@/api/useRead'

const localAgentQueryKey = reads.localAgent().queryKey
export const LOCAL_AGENT_LABEL = 'Local agent'
export const LOCAL_AGENT_DESCRIPTION = 'Run Agents on this computer with Ollama. No account and no API key. It needs a discrete GPU. Install Ollama and download Qwen3 8B with the buttons here.'
export const LOCAL_AGENT_TERMS = `${LOCAL_AGENT_LABEL} ${LOCAL_AGENT_DESCRIPTION} ollama local model gpu install download qwen`

/** Installs Ollama and downloads the local model from Settings. The work stays on this computer. */
export function LocalAgentSetup({ onResult }: { onResult: (text: string, ok: boolean) => void }) {
  const client = useQueryClient()
  const status = useQuery({
    ...readOptions(reads.localAgent()),
    staleTime: 15_000,
    refetchInterval: query => query.state.data?.phase && query.state.data.phase !== 'idle' ? 1000 : false,
  })
  const change = useMutation({
    mutationFn: (action: LocalAgentAction) => api.configureLocalAgent(action),
    onSuccess: (next: LocalAgentSetupStatus) => {
      client.setQueryData(localAgentQueryKey, next)
      if (next.phase === 'idle') onResult(next.error ?? next.summary, !next.error)
    },
    onError: () => onResult('Local agent setup could not be changed. Select Check again.', false),
  })
  useEffect(() => api.onLocalAgentChanged(() => {
    void client.invalidateQueries({ queryKey: localAgentQueryKey })
    void api.agentsStatus().then(result => client.setQueryData(queryKeys.agents, result)).catch(() => undefined)
  }), [client])
  const state = status.data
  const busy = state?.phase === 'installing' || state?.phase === 'pulling' || change.isPending
  const ready = !!state && state.supported && state.gpu === 'ready'
  const summary = status.isError ? 'Local agent setup could not be read. Select Check again.' : state?.summary ?? 'Checking this computer…'
  const showInstall = ready && !state.installed && state.phase === 'idle'
  const showDownload = ready && state.installed && !state.model && state.phase === 'idle'
  return <li className="obscure-mode-row local-agent-setup">
    <div>
      <h3 id="lab-local-agent">{LOCAL_AGENT_LABEL}</h3>
      <p id="lab-local-agent-description">{LOCAL_AGENT_DESCRIPTION}</p>
      <p role="status">{summary}</p>
      {state?.progress && state.phase !== 'idle' && <p role="status">{state.progress}</p>}
      {state?.error && <p role="alert">{state.error}</p>}
    </div>
    <div className="local-agent-actions" role="group" aria-label="Local agent setup">
      {showInstall && <button type="button" className="local-agent-primary" disabled={busy} onClick={() => change.mutate('install')}>Install Ollama</button>}
      {showDownload && <button type="button" className="local-agent-primary" disabled={busy} onClick={() => change.mutate('pull')}>Download model</button>}
      {state && state.phase !== 'idle' && <button type="button" disabled={change.isPending && change.variables === 'cancel'} onClick={() => change.mutate('cancel')}>Cancel</button>}
      <button type="button" disabled={!state || state.phase !== 'idle' || change.isPending} onClick={() => change.mutate('check')}>Check again</button>
    </div>
  </li>
}
