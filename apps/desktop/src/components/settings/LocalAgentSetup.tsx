import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { LocalAgentCommand, LocalAgentSetupStatus, LocalModelFit, LocalModelRow } from '@shared/contract'
import { api, queryKeys } from '@/api/client'
import { reads } from '@/api/reads'
import { readOptions } from '@/api/useRead'

const localAgentQueryKey = reads.localAgent().queryKey
export const LOCAL_AGENT_LABEL = 'Local agent'
export const LOCAL_AGENT_DESCRIPTION = 'Run Agents on this computer, with no account or API key. It needs a compatible GPU.'
export const LOCAL_AGENT_TERMS = `${LOCAL_AGENT_LABEL} ${LOCAL_AGENT_DESCRIPTION} local model gpu install download runtime llama.cpp hermes tested models qwen3.5 9b gemma 4 e4b hugging face gguf`

const FIT: Record<LocalModelFit, string> = { gpu: 'Fits your GPU', ram: 'Uses system RAM, slower', 'too-big': 'Too big for this computer', unknown: 'Fit not known yet' }
const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`
const context = (tokens: number) => `${Math.round(tokens / 1024)}K context`

/** Installs the local model runtime and manages its models. The work stays on this computer. */
export function LocalAgentSetup({ onResult }: { onResult: (text: string, ok: boolean) => void }) {
  const client = useQueryClient()
  const [confirming, setConfirming] = useState('')
  const status = useQuery({
    ...readOptions(reads.localAgent()),
    staleTime: 15_000,
    refetchInterval: query => query.state.data?.job && !query.state.data.job.paused ? 1000 : false,
  })
  const change = useMutation({
    mutationFn: (command: LocalAgentCommand) => api.configureLocalAgent(command),
    onSuccess: (next: LocalAgentSetupStatus) => {
      client.setQueryData(localAgentQueryKey, next)
      if (!next.job) onResult(next.error ?? next.summary, !next.error)
    },
    onError: () => onResult('The local agent could not be changed. Select Check again.', false),
  })
  useEffect(() => api.onLocalAgentChanged(() => {
    void client.invalidateQueries({ queryKey: localAgentQueryKey })
    void api.agentsStatus().then(result => client.setQueryData(queryKeys.agents, result)).catch(() => undefined)
  }), [client])
  const state = status.data
  const job = state?.job
  const busy = !!job || change.isPending
  const ready = state?.gpu === 'ready'
  const run = (command: LocalAgentCommand) => { setConfirming(''); change.mutate(command) }
  const tested = state?.models.filter(model => model.tested) ?? []
  const installed = state?.models.filter(model => model.installed && !model.tested) ?? []
  const offered = state?.models.filter(model => !model.installed && !model.tested) ?? []
  const summary = status.isError ? 'The local agent could not be read. Select Check again.' : state?.summary ?? 'Checking this computer…'

  const row = (model: LocalModelRow) => <li key={model.id}>
    <div>
      <strong>
        {model.name}
        {model.tested && model.installed && <span className="local-model-tag">Installed</span>}
        {model.recommended && <span className="local-model-tag">Recommended</span>}
      </strong>
      <p>{model.description}</p>
      <p className={`local-model-fit ${model.fit}`}>{[FIT[model.fit], gigabytes(model.bytes), model.window ? context(model.window) : ''].filter(Boolean).join(' · ')}</p>
      {model.problem && <p className="local-model-problem">{model.problem}</p>}
    </div>
    <div className="local-agent-actions">
      {model.installed && !model.problem && <button type="button" className="local-agent-primary" disabled={busy || !state?.engineInstalled} aria-label={`Use ${model.name} in Agents`} onClick={() => run({ type: 'use', id: model.id })}>Use</button>}
      {model.installed && model.removable && (confirming === model.id
        ? <><button type="button" disabled={busy} onClick={() => run({ type: 'remove', id: model.id })}>Confirm delete</button><button type="button" onClick={() => setConfirming('')}>Keep</button></>
        : <button type="button" disabled={busy} aria-label={`Delete ${model.name}`} onClick={() => setConfirming(model.id)}>Delete</button>)}
      {!model.installed && !model.problem && model.fit !== 'too-big' && <button type="button" disabled={busy} aria-label={`Download ${model.name}`} onClick={() => run({ type: 'download', id: model.id })}>Download</button>}
    </div>
  </li>

  return <li className="obscure-mode-row local-agent-setup">
    <div className="local-agent-head">
      <div>
        <h3 id="lab-local-agent">{LOCAL_AGENT_LABEL}</h3>
        <p id="lab-local-agent-description">{LOCAL_AGENT_DESCRIPTION}</p>
        <p role="status">{summary}</p>
        {state?.error && <p role="alert">{state.error}</p>}
      </div>
      <div className="local-agent-actions" role="group" aria-label="Local agent setup">
        {ready && !state.engineInstalled && <button type="button" className="local-agent-primary" disabled={busy} onClick={() => run({ type: 'install' })}>Install runtime</button>}
        {state?.memory && <button type="button" disabled={busy || state.memory === 'busy'} onClick={() => run({ type: 'unload' })}>Unload model</button>}
        {ready && <button type="button" disabled={busy} onClick={() => run({ type: 'addFile' })}>Add model file</button>}
        <button type="button" disabled={!state || busy} onClick={() => run({ type: 'check' })}>Check again</button>
      </div>
    </div>
    {job && <div className="local-agent-job">
      <p role="status">{job.paused ? 'Paused: ' : ''}{job.label}{job.kind !== 'start' && job.done > 0 ? ` · ${gigabytes(job.done)}${job.total ? ` of ${gigabytes(job.total)}` : ''}` : ''}</p>
      <progress aria-label={job.label} max={1} value={job.total ? Math.min(1, job.done / job.total) : undefined} />
      <div className="local-agent-actions">
        {job.kind !== 'start' && (job.paused
          ? <button type="button" onClick={() => run({ type: 'resume' })}>Resume</button>
          : <button type="button" onClick={() => run({ type: 'pause' })}>Pause</button>)}
        <button type="button" onClick={() => run({ type: 'cancel' })}>Cancel</button>
      </div>
    </div>}
    {ready && <div className="local-agent-models">
      {tested.length > 0 && <section aria-label="Tested models"><h4>Tested models</h4><ul>{tested.map(row)}</ul></section>}
      {installed.length > 0 && <section aria-label="Models on this computer"><h4>On this computer</h4><ul>{installed.map(row)}</ul></section>}
      <details open={!state.models.some(model => model.installed) || undefined}>
        <summary>Download a model</summary>
        <ul>{offered.map(row)}</ul>
        <ModelSearch busy={busy} onDownload={(repo, path) => run({ type: 'downloadFile', repo, path })} />
      </details>
    </div>}
  </li>
}

/** Find more models on Hugging Face. Nothing is sent until the user searches. */
function ModelSearch({ busy, onDownload }: { busy: boolean; onDownload: (repo: string, path: string) => void }) {
  const [query, setQuery] = useState('')
  const [repo, setRepo] = useState('')
  const search = useMutation({ mutationFn: (text: string) => api.searchLocalModels({ query: text }) })
  const files = useMutation({ mutationFn: (name: string) => api.searchLocalModels({ repo: name }) })
  return <div className="local-model-search">
    <form onSubmit={event => { event.preventDefault(); setRepo(''); if (query.trim()) search.mutate(query) }}>
      <label htmlFor="local-model-search">Find more on Hugging Face</label>
      <input id="local-model-search" type="search" value={query} maxLength={100} placeholder="For example, Qwen3.5 9B" onChange={event => setQuery(event.target.value)} />
      <button type="submit" disabled={!query.trim() || search.isPending}>{search.isPending ? 'Searching…' : 'Search'}</button>
    </form>
    {(search.isError || files.isError) && <p role="alert">Hugging Face could not be reached. Try again.</p>}
    {search.data && !search.data.repos.length && <p role="status">No models found.</p>}
    {!!search.data?.repos.length && <ul>{search.data.repos.map(hit => <li key={hit.repo}>
      <div>
        <strong>{hit.repo}</strong><p>{hit.downloads.toLocaleString()} downloads</p>
        {repo === hit.repo && files.isPending && <p role="status">Reading files…</p>}
        {repo === hit.repo && files.data && <ul>{files.data.files.map(file => <li key={file.path}>
          <p className={`local-model-fit ${file.fit}`}>{file.label} · {gigabytes(file.bytes)} · {FIT[file.fit]}</p>
          <div className="local-agent-actions"><button type="button" disabled={busy || file.fit === 'too-big'} aria-label={`Download ${hit.repo} ${file.label}`} onClick={() => onDownload(hit.repo, file.path)}>Download</button></div>
        </li>)}</ul>}
      </div>
      {repo !== hit.repo && <div className="local-agent-actions"><button type="button" aria-label={`Show files for ${hit.repo}`} onClick={() => { setRepo(hit.repo); files.reset(); files.mutate(hit.repo) }}>Show files</button></div>}
    </li>)}</ul>}
  </div>
}
