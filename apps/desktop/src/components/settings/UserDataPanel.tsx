import { useState } from 'react'

import { api } from '@/api/client'
import type { BackupVersion, AutomaticBackupStatus, MaintenanceAction } from '@shared/contract'
import { SectionHeader } from '@/components/settings/SettingsSection'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { Panel } from '@/components/ui/Panel'
import { timestampLabel } from '@/lib/format'

/** The two destructive actions confirm first, the way the reference's QMessageBox does. */
const CONFIRMATIONS: Partial<Record<MaintenanceAction, { title: string; body: string; verb: string }>> =
  {
    importUserData: {
      title: 'Import saved data',
      body:
        'Importing replaces the saved holdings, options tracker, personal finance book, Charts watchlists, Cards and articles with the contents of the backup file. A rollback copy of the current holdings store is written beside it first.',
      verb: 'Choose Backup File',
    },
    clearUserData: {
      title: 'Clear all saved data',
      body:
        'This removes every saved portfolio, holding, options position, personal finance row, Charts watchlist, custom Card and article. Settings — navigation order, privacy and the clock — are kept, and a complete recovery copy is written first. If Cloud sync is signed in, this empty library does not replace the cloud copy until you choose Keep this device’s copy or Use cloud copy.',
      verb: 'Clear Everything',
    },
    resetCache: {
      title: 'Reset Cache',
      body:
        'This drops the cached quotes, charts and options data only. Saved user data is not changed; fresh market data is fetched again on the next refresh.',
      verb: 'Reset Cache',
    },
  }

/** `_build_settings_user_data_box`. */
export function UserDataPanel({
  onRun,
  busy,
  sourcePath,
  lastBackupAt,
  automaticBackup,
  mode = 'all',
}: {
  onRun: (action: MaintenanceAction) => void
  busy: MaintenanceAction | null
  /** The holdings store the actions read and write. */
  sourcePath: string
  lastBackupAt?: number
  automaticBackup?: AutomaticBackupStatus
  mode?: 'all' | 'backups' | 'maintenance'
}) {
  const [history, setHistory] = useState<BackupVersion[] | null>(null)
  const [historyError, setHistoryError] = useState('')
  const openHistory = async () => {
    setHistoryError('')
    try {
      const result = await api.maintenance('listVersions')
      if (!result.data.versions) throw new Error('No version list')
      setHistory(result.data.versions)
    } catch { setHistoryError('Could not read local backup history.') }
  }
  const [pending, setPending] = useState<MaintenanceAction | null>(null)
  const confirmation = pending ? CONFIRMATIONS[pending] : undefined
  const latestBackupAt = Math.max(lastBackupAt ?? 0, automaticBackup?.savedAt ?? 0)
  const backupDue = !latestBackupAt || Date.now() - latestBackupAt >= 7 * 24 * 60 * 60 * 1000

  const start = (action: MaintenanceAction) => {
    if (CONFIRMATIONS[action]) setPending(action)
    else onRun(action)
  }

  return (
    <Panel title={mode === 'maintenance' ? 'Maintenance' : 'Backups & saved data'} className={mode === 'maintenance' ? 'settings-maintenance' : ''}>
      <div className="flex flex-col gap-2 p-2">
        <SectionHeader
          title={mode === 'maintenance' ? 'Recover safely' : 'Protect your saved work'}
          hint={mode === 'maintenance' ? 'Review the scope before resetting or removing data. Both actions require confirmation.' : 'Export or restore one JSON file holding portfolios, personal finance, Charts watchlists, Cards, articles and these settings.'}
        />
        {mode !== 'maintenance' && <>
        {automaticBackup ? (
          <div className="text-2xs text-text-muted">
            <p>Each save updates the Downloads copy and keeps rolling versions of your records, including articles, on this computer.</p>
            <details className="settings-path"><summary>Show backup location</summary><p className="break-all select-text">{automaticBackup.path}</p></details>
            {automaticBackup.error ? (
              <p role="alert" className="text-warn">Automatic backup failed: {automaticBackup.error}</p>
            ) : null}
          </div>
        ) : null}
        <Button disabled={busy !== null} onClick={() => void openHistory()}>Version history</Button>
        {historyError && <p role="alert" className="text-2xs text-warn">{historyError}</p>}
        {history && <Modal title="Local version history" onClose={() => setHistory(null)}>
          <div className="flex flex-col gap-2 p-3 text-2xs">
            <p className="text-text-muted">Eight recent saves, plus the latest save from seven days, four weeks and six months with activity. Restore replaces all saved records and settings after confirmation.</p>
            {!history.length && <p>Versions appear after the next automatic save.</p>}
            <div className="max-h-[50vh] overflow-auto">
              {history.map(version => <div key={version.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2">
                <div>
                  <strong>{new Date(version.savedAt).toLocaleString()}</strong>
                  <p className="text-text-muted">{version.portfolios} portfolios · {version.articles} articles</p>
                </div>
                <Button disabled={busy !== null} onClick={() => {
                  setHistory(null)
                  onRun(`restoreVersion:${version.id}`)
                }}>Restore…</Button>
              </div>)}
            </div>
          </div>
        </Modal>}
        <p className={`text-2xs ${backupDue ? 'text-warn' : 'text-text-muted'}`}>
          {backupDue ? 'Backup recommended. ' : ''}
          {latestBackupAt ? `Last backup prepared: ${timestampLabel(latestBackupAt)}.` : 'No backup export recorded yet.'}
          {' Keep a copy outside this computer.'}
        </p>
        </>}
        <div className="grid grid-cols-2 gap-2">
          {mode !== 'maintenance' && <>
          <Button
            variant="accent"
            className="col-span-2"
            disabled={busy !== null}
            onClick={() => start('exportUserData')}
          >
            {busy === 'exportUserData' ? 'Exporting...' : 'Export saved data'}
          </Button>
          <Button
            variant="accent"
            className="col-span-2"
            disabled={busy !== null}
            onClick={() => start('importUserData')}
          >
            {busy === 'importUserData' ? 'Importing...' : 'Import saved data'}
          </Button>
          </>}
          {mode !== 'backups' && <>
          <Button variant="danger" disabled={busy !== null} onClick={() => start('clearUserData')}>
            {busy === 'clearUserData' ? 'Clearing...' : 'Clear all saved data'}
          </Button>
          <Button variant="danger" disabled={busy !== null} onClick={() => start('resetCache')}>
            {busy === 'resetCache' ? 'Resetting...' : 'Reset Cache'}
          </Button>
          </>}
        </div>
        {mode !== 'backups' && <p className="text-2xs text-text-muted">Reset Cache keeps saved work. Clear all saved data keeps settings and writes a complete recovery copy first. A signed-in cloud copy stays until you choose which copy to keep.</p>}
        {mode !== 'maintenance' && <details className="settings-path"><summary>Show saved data location</summary>
          <p className="break-all select-text">{sourcePath || 'Not resolved'}</p>
        </details>}
      </div>

      {pending && confirmation ? (
        <Modal
          title={confirmation.title}
          onClose={() => setPending(null)}
          footer={
            <>
              <Button onClick={() => setPending(null)}>Cancel</Button>
              <Button
                variant={pending === 'resetCache' ? 'accent' : 'danger'}
                onClick={() => {
                  const action = pending
                  setPending(null)
                  onRun(action)
                }}
              >
                {confirmation.verb}
              </Button>
            </>
          }
        >
          <p className="text-2xs text-text-muted">{confirmation.body}</p>
        </Modal>
      ) : null}
    </Panel>
  )
}
