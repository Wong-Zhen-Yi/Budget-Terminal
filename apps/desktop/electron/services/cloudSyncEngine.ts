import type { CloudSnapshot, CloudSyncStatus, LocalSyncSnapshot } from '../shared/cloudSync.js'
import { syncDecision } from '../shared/cloudSync.js'
import { ConvexError } from 'convex/values'

const writeAllowanceMessage = 'This account reached its cloud write allowance. Local changes are saved and sync will retry automatically after the allowance resets.'

export interface SyncCheckpoint { account: string; baseline?: string; revision: number; lastSyncedAt?: number; cloudUpdatedAt?: number }

export interface SyncDependencies {
  readLocal: () => Promise<LocalSyncSnapshot>
  applyIfUnchanged: (expected: string, payload: string, updatedAt: number) => Promise<boolean>
  readRemote: () => Promise<CloudSnapshot | null>
  writeRemote: (revision: number, payload: string) => Promise<{ accepted: boolean; revision: number; updatedAt: number }>
  saveCheckpoint: (checkpoint: SyncCheckpoint) => Promise<void>
  /** True when a payload holds only factory defaults (no portfolios, cards, articles or preferences). */
  isFactoryDefault?: (payload: string) => boolean
}

/** No credentials, UI or timers: local files remain the source for every application read. */
export class CloudSyncEngine {
  state: CloudSyncStatus['state'] = 'idle'
  pending = false
  message: string | undefined
  localUpdatedAt: number | undefined
  cloudUpdatedAt: number | undefined
  cloudRevision: number | undefined
  private conflict: { local: string; remote: CloudSnapshot } | undefined
  /** Shown until the next upload or download so a background check does not hide it. */
  private notice: string | undefined
  private retryAt = 0

  constructor(public checkpoint: SyncCheckpoint, private readonly deps: SyncDependencies) {}

  private async remember(payload: string, revision: number, cloudUpdatedAt: number) {
    const next = { account: this.checkpoint.account, baseline: payload, revision, cloudUpdatedAt, lastSyncedAt: Date.now() }
    await this.deps.saveCheckpoint(next)
    this.checkpoint = next
    const local = await this.deps.readLocal()
    this.localUpdatedAt = local.updatedAt
    this.cloudUpdatedAt = cloudUpdatedAt
    this.cloudRevision = revision
    this.pending = local.payload !== payload
    this.state = this.pending ? 'idle' : 'synced'
    this.message = undefined
    this.notice = undefined
    this.conflict = undefined
  }

  async sync(resolve?: 'local' | 'cloud'): Promise<void> {
    this.state = 'syncing'
    this.message = this.notice
    try {
      const localState = await this.deps.readLocal()
      const local = localState.payload
      this.localUpdatedAt = localState.updatedAt
      this.pending = local !== this.checkpoint.baseline
      const remote = await this.deps.readRemote()
      this.cloudUpdatedAt = remote?.updatedAt
      this.cloudRevision = remote?.revision
      if (remote && remote.revision < this.checkpoint.revision) {
        this.state = 'error'
        this.message = 'The cloud returned an older revision than this device last synced. Local data was preserved; retry sync after checking the backend.'
        return
      }
      let decision = syncDecision(local, remote, this.checkpoint.baseline, localState.pristine, this.deps.isFactoryDefault)
      if (resolve) {
        // The choice applies only to the copies shown when the conflict was reported.
        // If either changed since then, require a new explicit decision.
        if (!this.conflict || this.conflict.local !== local || this.conflict.remote.revision !== remote?.revision) {
          decision = 'conflict'
        } else decision = resolve === 'local' ? 'upload' : 'download'
      }
      if (decision === 'conflict') {
        if (!remote) { this.state = 'idle'; return }
        this.conflict = { local, remote }
        this.state = 'conflict'
        const emptied = this.deps.isFactoryDefault?.(local) && !this.deps.isFactoryDefault(remote.payload)
        this.message = emptied
          ? 'This device has no saved records, and the cloud copy still does. Choose which complete copy to keep. A cloud download backs up this device first.'
          : 'Local and cloud copies differ. Choose which complete copy to keep. A cloud download backs up this device first.'
        return
      }
      if (decision === 'wait') {
        // Uploading generated defaults would create a cloud copy that competes with real data.
        this.state = 'idle'
        this.pending = false
        this.message = 'This account has no cloud copy yet. Sync starts when you save data here or another signed-in device uploads its copy.'
        return
      }
      if (decision === 'equal') {
        const notice = this.notice
        await this.remember(local, remote!.revision, remote!.updatedAt)
        this.message = this.notice = notice
        return
      }
      if (decision === 'download') {
        const restored = !resolve && this.checkpoint.baseline === undefined && !localState.pristine
        if (!await this.deps.applyIfUnchanged(local, remote!.payload, remote!.updatedAt)) {
          this.state = 'idle'
          this.pending = true
          return
        }
        await this.remember(remote!.payload, remote!.revision, remote!.updatedAt)
        if (restored) this.message = this.notice = 'Restored this account’s cloud copy. This device’s previous data was saved as a local recovery backup.'
        return
      }
      // A write allowance must never prevent cloud downloads or conflict inspection.
      if (Date.now() < this.retryAt) {
        this.state = 'error'
        this.pending = true
        this.message = writeAllowanceMessage
        return
      }
      const result = await this.deps.writeRemote(remote?.revision ?? 0, local)
      if (!result.accepted) {
        this.state = 'idle'
        this.pending = true
        this.message = 'Cloud changed during sync. Checking again on the next sync.'
        return
      }
      await this.remember(local, result.revision, result.updatedAt)
    } catch (error) {
      this.state = 'error'
      // Never send provider errors, request arguments, tokens or user data to diagnostics/UI.
      const data = error instanceof ConvexError && error.data && typeof error.data === 'object' && !Array.isArray(error.data)
        ? error.data as { code?: unknown; retryAfterMs?: unknown } : undefined
      const code = typeof data?.code === 'string' ? data.code
        : error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string'
          ? (error as { code: string }).code : undefined
      if (code === 'ARTICLES_DAMAGED') {
        this.pending = true
        this.message = 'The articles file is damaged and was left unchanged. A recovery copy was saved beside it. Other saved data stays on this device and was not uploaded.'
        return
      }
      if (code === 'SYNC_RATE_LIMITED' && error instanceof ConvexError) {
        const retryAfterMs = data?.retryAfterMs
        // Only a bounded duration is accepted; provider text and payloads stay private.
        const delay = typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs)
          ? Math.min(24 * 60 * 60_000, Math.max(1000, retryAfterMs)) : 60_000
        this.retryAt = Date.now() + delay
        this.pending = true
        this.message = writeAllowanceMessage
        return
      }
      this.message = code === 'SNAPSHOT_INVALID'
        ? 'Saved data does not match the supported cloud format. Local data is preserved. Update the app or check your saved data before retrying.'
        : code === 'SNAPSHOT_TOO_LARGE'
          ? 'Saved data exceeds the 750 KB cloud sync limit. Local saves remain available.'
          : code === 'UPGRADE_REQUIRED'
            ? 'This Convex server still uses record sync. Restore its snapshot-sync backend to match this app, then retry. Local data is still available.'
            : 'Sync could not complete. Local data is still available. Check your connection, sign-in and Convex setup; snapshots must be under 750 KB.'
    }
  }
}
