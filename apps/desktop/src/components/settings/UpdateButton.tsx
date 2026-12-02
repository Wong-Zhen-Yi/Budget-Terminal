import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import type { AppUpdateStatus } from '@shared/contract'
import { api } from '@/api/client'

export const APP_UPDATE_KEY = ['appUpdate'] as const

/**
 * Settings → App dashboard toolbar button. The main process checks for updates in the background
 * (electron/services/appUpdates.ts); this shows Restart to update once one is ready, and Check for updates otherwise.
 */
export function UpdateButton() {
  const client = useQueryClient()
  // Startup warms this key (prefetch.ts); the main process pushes every later change.
  const query = useQuery({ queryKey: APP_UPDATE_KEY, queryFn: () => api.appUpdateStatus(), staleTime: Infinity })
  useEffect(() => api.onAppUpdateChanged(next => client.setQueryData<AppUpdateStatus>(APP_UPDATE_KEY, next)), [client])
  const [action, setAction] = useState<'idle' | 'busy' | 'failed'>('idle')
  const update = query.data
  const restart = Boolean(update?.canRestart && (update.state === 'available' || update.state === 'ready'))
  const run = async () => {
    setAction('busy')
    try {
      await (restart ? api.restartToUpdate() : api.checkForUpdates())
      setAction('idle')
    } catch {
      setAction('failed')
    }
  }
  const label = update?.state === 'checking' || (action === 'busy' && !restart) ? 'Checking for updates…'
    : update?.state === 'downloading' ? 'Downloading update…'
      : restart ? (action === 'busy' ? 'Restarting…' : 'Restart to update')
        : action === 'failed' ? 'Retry update check' : 'Check for updates'
  return <button className="settings-update" type="button" data-update-state={update?.state ?? 'idle'}
    disabled={action === 'busy' || update?.state === 'checking' || update?.state === 'downloading'}
    title={update?.message} onClick={() => void run()}>
    {label}
  </button>
}
