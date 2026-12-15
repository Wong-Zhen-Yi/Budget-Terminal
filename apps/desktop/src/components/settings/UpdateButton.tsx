import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import {
  UPDATE_ACTION_CHECK,
  UPDATE_ACTION_HELD,
  UPDATE_ACTION_INSTALL,
  UPDATE_ACTION_RESTART,
  UPDATE_ACTION_RETRY,
  UPDATE_ACTION_UNAVAILABLE,
  shortCommit,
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
  const [copied, setCopied] = useState(false)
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
  const channelLabel = update?.channel === 'packaged'
    ? `Packaged (${update.releaseChannel === 'stable' ? 'stable' : 'latest-build'})`
    : update?.channel === 'source'
      ? 'Source checkout'
      : null
  const buildParts = [
    update?.appVersion ? `v${update.appVersion}` : null,
    update?.currentCommit ? shortCommit(update.currentCommit) : null,
    channelLabel,
    update?.platform && update?.arch ? `${update.platform}-${update.arch}` : null,
  ].filter(Boolean)
  const buildIdentity = buildParts.join(' · ')
  const status = update?.message && update.state && showUpdateStatusMessage(update.state) ? update.message : null
  const statusLine = status ? (buildIdentity ? `${buildIdentity} · ${status}` : status) : buildIdentity || null

  const copyBuildInfo = () => {
    if (!buildIdentity) return
    const text = [
      `Budget Terminal ${update?.appVersion ? `v${update.appVersion}` : ''}`.trim(),
      `Commit: ${update?.currentCommit ?? 'unknown'}`,
      `Channel: ${channelLabel ?? 'unknown'}`,
      `Platform: ${update?.platform ?? api.platform}-${update?.arch ?? 'unknown'}`,
      `Update state: ${update?.state ?? 'idle'}`,
    ].join('\n')
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }

  return <div className="settings-update-group">
    {statusLine && <span className="settings-update-status" title={statusLine}>{statusLine}</span>}
    {buildIdentity && (
      <button
        className="settings-update"
        type="button"
        title="Copy version, commit, and channel for bug reports"
        onClick={copyBuildInfo}
      >
        {copied ? 'Copied build info' : 'Copy build info'}
      </button>
    )}
    <button className="settings-update" type="button" data-update-state={update?.state ?? 'idle'}
      disabled={unavailable || action === 'checking' || update?.state === 'checking' || update?.state === 'downloading'}
      title={statusLine ?? update?.message} onClick={() => void run()}>
      {label}
    </button>
  </div>
}
