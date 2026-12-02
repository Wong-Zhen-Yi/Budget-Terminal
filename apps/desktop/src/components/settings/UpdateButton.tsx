import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { appUpdateQuery } from '@/api/appUpdateQueries'
import { api } from '@/api/client'

/**
 * Settings → App dashboard toolbar button. The main process checks for updates in the background
 * (electron/services/appUpdates.ts); this shows Restart to update once one is ready, and Check for updates otherwise.
 */
export function UpdateButton() {
  const client = useQueryClient()
  // Startup warms this key (prefetch.ts); the main process pushes every later change.
  const query = useQuery(appUpdateQuery(client))
  const [action, setAction] = useState<'idle' | 'checking' | 'restarting' | 'failed'>('idle')
  const update = query.data
  const restart = Boolean(update?.canRestart && (update.state === 'available' || update.state === 'ready'))
  const run = async () => {
    setAction(restart ? 'restarting' : 'checking')
    try {
      await (restart ? api.restartToUpdate() : api.checkForUpdates())
      setAction('idle')
    } catch {
      setAction('failed')
    }
  }
  const label = action === 'restarting' ? 'Restarting…'
    : update?.state === 'downloading' ? 'Downloading update…'
      : update?.state === 'checking' || action === 'checking' ? 'Checking for updates…'
        : restart ? 'Restart to update'
          : action === 'failed' ? 'Retry update check' : 'Check for updates'
  return <button className="settings-update" type="button" data-update-state={update?.state ?? 'idle'}
    disabled={action === 'restarting' || action === 'checking' || update?.state === 'checking' || update?.state === 'downloading'}
    title={update?.message} onClick={() => void run()}>
    {label}
  </button>
}
