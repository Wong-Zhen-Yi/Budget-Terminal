import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { IDLE_MODE_DEFAULTS, IDLE_TIMEOUT_BOUNDS, parseIdleTimeout, type IdleModeSettings, type IdleModeStatus } from '@shared/idleMode'
import { api } from '@/api/client'
import { idleQueryKey } from '@/api/idleMode'
import { reads } from '@/api/reads'
import { readOptions } from '@/api/useRead'

export const IDLE_MODE_LABEL = 'Low-resource idle mode'
export const IDLE_MODE_DESCRIPTION = 'When this computer and your phone have not used Budget Terminal for a while, pause desktop rendering, polling and background refreshes. Mobile Access keeps the same link and answers phones normally; any input here resumes at once.'
export const IDLE_MODE_TERMS = `${IDLE_MODE_LABEL} ${IDLE_MODE_DESCRIPTION} idle sleep power battery cpu energy timeout minutes inactivity`

/** The preference belongs to this computer (saved beside the Electron profile), not to synced settings. */
export function IdleModeRow({ onResult }: { onResult: (text: string, ok: boolean) => void }) {
  const client = useQueryClient()
  // Startup warms this key (prefetch.ts); the main process pushes later changes (src/api/idleMode.ts).
  const status = useQuery(readOptions(reads.idleMode()))
  const state = status.data
  const enabled = state?.enabled ?? IDLE_MODE_DEFAULTS.enabled
  const minutes = state?.timeoutMinutes ?? IDLE_MODE_DEFAULTS.timeoutMinutes
  const [draft, setDraft] = useState(String(minutes))
  const [invalid, setInvalid] = useState(false)
  useEffect(() => { setDraft(String(minutes)); setInvalid(false) }, [minutes])
  const change = useMutation({
    mutationFn: (value: Partial<IdleModeSettings>) => api.configureIdleMode(value),
    onSuccess: (next: IdleModeStatus, value) => {
      client.setQueryData(idleQueryKey, next)
      if (!next.saved) onResult('Idle mode changed for this session, but the preference could not be saved.', false)
      else if ('enabled' in value) onResult(next.enabled ? 'Low-resource idle mode on.' : 'Low-resource idle mode off.', true)
      else onResult(`Idle mode starts after ${next.timeoutMinutes} minute${next.timeoutMinutes === 1 ? '' : 's'} without activity.`, true)
    },
    onError: () => onResult('Unable to change idle mode. Please try again.', false),
  })
  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    const value = parseIdleTimeout(draft)
    if (value === undefined) { setInvalid(true); return }
    setInvalid(false)
    if (value !== minutes) change.mutate({ timeoutMinutes: value })
  }
  const unavailable = !state || change.isPending
  return <li className="obscure-mode-row">
    <div className="min-w-0 flex-1">
      <h3 id="lab-idle-mode">{IDLE_MODE_LABEL}</h3>
      <p id="lab-idle-mode-description">{IDLE_MODE_DESCRIPTION}</p>
      <form className="idle-mode-timeout" noValidate onSubmit={submit}>
        <label htmlFor="idle-mode-minutes">Idle after</label>
        <input id="idle-mode-minutes" type="number" inputMode="numeric" min={IDLE_TIMEOUT_BOUNDS.min} max={IDLE_TIMEOUT_BOUNDS.max} step={1}
          value={draft} disabled={unavailable || !enabled} aria-invalid={invalid} aria-describedby={invalid ? 'idle-mode-minutes-error' : undefined}
          onChange={event => setDraft(event.target.value)} onBlur={() => submit()} />
        <span>minutes</span>
        {invalid && <span id="idle-mode-minutes-error" role="alert" className="idle-mode-error">Enter {IDLE_TIMEOUT_BOUNDS.min}–{IDLE_TIMEOUT_BOUNDS.max} whole minutes.</span>}
      </form>
    </div>
    <button type="button" className="obscure-switch" role="switch"
      aria-labelledby="lab-idle-mode" aria-describedby="lab-idle-mode-description" aria-checked={enabled}
      disabled={unavailable} onClick={() => change.mutate({ enabled: !enabled })}>
      <span className="obscure-switch-track" aria-hidden="true" />
      <span aria-hidden="true">{enabled ? 'On' : 'Off'}</span>
    </button>
  </li>
}
