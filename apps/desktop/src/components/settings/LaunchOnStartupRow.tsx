import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { reads } from '@/api/reads'
import { readOptions } from '@/api/useRead'

export const LAUNCH_ON_STARTUP_LABEL = 'Launch on startup'
export const LAUNCH_ON_STARTUP_DESCRIPTION = 'Start Budget Terminal in the background when you sign in to Windows or Linux. It runs Mobile Access and Telegram without opening a window, and loads data on demand when a phone connects or Telegram runs research. Opening Budget Terminal shows the desktop, and closing it returns to the background. On Linux this uses a systemd user service that also restarts after a crash. Needs Mobile Access or Telegram receiving on.'

/** The sign-in entry belongs to the operating system, so the switch shows what it reports rather than a saved preference. */
export function LaunchOnStartupRow({ onResult }: { onResult: (text: string, ok: boolean) => void }) {
  const client = useQueryClient()
  // Startup warms this read; only the switch below changes the OS entry, and it writes the result back.
  const status = useQuery(readOptions(reads.launchOnStartup()))
  const change = useMutation({
    mutationFn: (enabled: boolean) => api.configureLaunchOnStartup(enabled),
    onSuccess: (state, enabled) => {
      client.setQueryData(reads.launchOnStartup().queryKey, state)
      if (state.enabled === enabled) onResult(enabled ? 'Budget Terminal will start in the background when you sign in.' : 'Launch on startup disabled.', true)
      else onResult('The system did not apply the startup change. Check Task Manager → Startup apps on Windows or systemctl --user status budget-terminal-background.service on Linux.', false)
    },
    onError: () => onResult('Unable to change launch on startup. Please try again.', false),
  })
  const state = status.data
  const enabled = state?.enabled ?? false
  const description = state && !state.supported && state.reason
    ? `${LAUNCH_ON_STARTUP_DESCRIPTION} ${state.reason}`
    : LAUNCH_ON_STARTUP_DESCRIPTION
  return <li className="obscure-mode-row">
    <div>
      <h3 id="lab-launch-on-startup">{LAUNCH_ON_STARTUP_LABEL}</h3>
      <p id="lab-launch-on-startup-description">{description}</p>
    </div>
    <button type="button" className="obscure-switch" role="switch"
      aria-labelledby="lab-launch-on-startup" aria-describedby="lab-launch-on-startup-description" aria-checked={enabled}
      disabled={!state?.supported || change.isPending}
      onClick={() => change.mutate(!enabled)}>
      <span className="obscure-switch-track" aria-hidden="true" />
      <span aria-hidden="true">{enabled ? 'On' : 'Off'}</span>
    </button>
  </li>
}
