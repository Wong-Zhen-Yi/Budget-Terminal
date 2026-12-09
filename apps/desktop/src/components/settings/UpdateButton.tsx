import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import {
  UPDATE_ACTION_CHECK,
  UPDATE_ACTION_HELD,
  UPDATE_ACTION_INSTALL,
  UPDATE_ACTION_RESTART,
  UPDATE_ACTION_RETRY,
  UPDATE_ACTION_UNAVAILABLE,
  showUpdateStatusMessage,
} from '@shared/appUpdate'
import { appUpdateQuery } from '@/api/appUpdateQueries'
import { api } from '@/api/client'

/**
 * Settings → App dashboard toolbar control. Background checks (electron/services/appUpdates.ts) push
 * status here; the button opens the confirm dialog for Restart / Install, and Check / Retry otherwise.
 */
export function UpdateButton() {
  const client = useQueryClient()
  // Startup warms this key (prefetch.ts); the main process pushes every later change.
  const query = useQuery(appUpdateQuery(client))
  const [action, setAction] = useState<'idle' | 'checking' | 'failed'>('idle')
  const update = query.data
  const unavailable = update?.canCheck === false
  const restart = Boolean(update?.canRestart && (update.state === 'available' || update.state === 'ready'))
  const install = !restart && update?.state === 'available'
  const held = update?.state === 'held'
  const run = async () => {
    if (unavailable) return
    setAction('checking')
    try {
      await api.checkForUpdates()
      setAction('idle')
    } catch {
      setAction('failed')
    }
  }
  const failed = action === 'failed' || update?.state === 'failed'
  const checkingNetwork = update?.state === 'checking' || (action === 'checking' && !restart && !install)
  const label = unavailable ? UPDATE_ACTION_UNAVAILABLE
    : update?.state === 'downloading' ? 'Downloading update…'
      : checkingNetwork ? 'Checking for updates…'
        : restart ? UPDATE_ACTION_RESTART
          : install ? UPDATE_ACTION_INSTALL
            : held ? UPDATE_ACTION_HELD
              : failed ? UPDATE_ACTION_RETRY : UPDATE_ACTION_CHECK
  const channelLabel = update?.channel === 'packaged' ? 'Packaged install' : update?.channel === 'source' ? 'Source checkout' : null
  const status = update?.message && update.state && showUpdateStatusMessage(update.state) ? update.message : null
  const statusLine = status && channelLabel ? `${channelLabel} · ${status}` : status
  return <div className="settings-update-group">
    {statusLine && <span className="settings-update-status" title={statusLine}>{statusLine}</span>}
    <button className="settings-update" type="button" data-update-state={update?.state ?? 'idle'}
      disabled={unavailable || action === 'checking' || update?.state === 'checking' || update?.state === 'downloading'}
      title={statusLine ?? update?.message} onClick={() => void run()}>
      {label}
    </button>
  </div>
}
