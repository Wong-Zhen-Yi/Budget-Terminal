// Turns update check results into the status Settings shows. Pure, so probe-app-updates checks the wording.
import type { AppUpdateState } from './contract.js'

export const shortCommit = (commit: string | null | undefined): string => (commit ?? '').slice(0, 7)

/** Primary action labels shared by Settings and the update dialog. */
export const UPDATE_ACTION_RESTART = 'Restart to update'
export const UPDATE_ACTION_INSTALL = 'Install update'
export const UPDATE_ACTION_RETRY = 'Retry update check'
export const UPDATE_ACTION_CHECK = 'Check for updates'
export const UPDATE_ACTION_HELD = 'Update held'
export const UPDATE_ACTION_UNAVAILABLE = 'Updates unavailable'

/** States that show the latest update sentence beside the Settings button. */
export function showUpdateStatusMessage(state: AppUpdateState): boolean {
  return state === 'failed' || state === 'held' || state === 'available' || state === 'ready'
    || state === 'ahead' || state === 'current' || state === 'downloading' || state === 'off'
}

export function updateChoiceButtons(canRestart: boolean): [string, string] {
  return [canRestart ? UPDATE_ACTION_RESTART : UPDATE_ACTION_INSTALL, 'Later']
}

/** Whether a finished check should open the install prompt. One prompt per published commit. */
export function shouldPromptForUpdate(
  result: { state: AppUpdateState; latestCommit: string | null },
  promptedCommit: string | null,
): boolean {
  if (result.state !== 'available' && result.state !== 'ready') return false
  return Boolean(result.latestCommit) && result.latestCommit !== promptedCommit
}

export interface UpdateSummary {
  state: AppUpdateState
  latestCommit: string | null
  message: string
  canRestart: boolean
}

/** A Git checkout: scripts/update.cjs check() results, plus the commit a launch rolled back after it failed to build. */
export function describeSourceCheck(result: { status: string; revision?: string }, { failedCommit, canRestart }: { failedCommit?: string; canRestart: boolean }): UpdateSummary {
  const latestCommit = result.revision ?? null
  if (result.status === 'current') return { state: 'current', latestCommit, message: 'Budget Terminal is up to date.', canRestart: false }
  if (result.status === 'ahead') return { state: 'ahead', latestCommit, message: 'This checkout has every published update, plus unpublished commits.', canRestart: false }
  if (result.status !== 'available') return { state: 'failed', latestCommit, message: 'The update check returned an unknown result.', canRestart: false }
  if (failedCommit && failedCommit === latestCommit) {
    return { state: 'held', latestCommit, message: `Update ${shortCommit(latestCommit)} failed to build on this computer. Budget Terminal waits for a newer one.`, canRestart: false }
  }
  return {
    state: 'available', latestCommit, canRestart,
    message: canRestart
      ? `Update ${shortCommit(latestCommit)} is published. Restart to install it, or it installs the next time Budget Terminal opens.`
      : `Update ${shortCommit(latestCommit)} is published. It installs the next time you open Budget Terminal with the launcher.`,
  }
}

/** A packaged build: checkPackagedUpdate results before any download. */
export function describePackagedCheck(result: { status: string; commit: string }): UpdateSummary {
  const latestCommit = result.commit
  if (result.status === 'current') return { state: 'current', latestCommit, message: 'Budget Terminal is up to date.', canRestart: false }
  if (result.status === 'ahead') return { state: 'ahead', latestCommit, message: 'This build is newer than the published one.', canRestart: false }
  if (result.status === 'diverged') return { state: 'held', latestCommit, message: 'This build is not on the published main branch, so it does not update itself.', canRestart: false }
  if (result.status === 'unsupported') return { state: 'held', latestCommit, message: `Update ${shortCommit(latestCommit)} has no package for this computer yet.`, canRestart: false }
  return { state: 'downloading', latestCommit, message: `Downloading update ${shortCommit(latestCommit)}…`, canRestart: false }
}

export function packagedReady(commit: string): UpdateSummary {
  return { state: 'ready', latestCommit: commit, message: `Update ${shortCommit(commit)} is downloaded. Restart to install it.`, canRestart: true }
}

export function describePackagedFailure(message: string, stagedCommit?: string): UpdateSummary {
  if (!stagedCommit) return { state: 'failed', latestCommit: null, canRestart: false, message }
  const ready = packagedReady(stagedCommit)
  return { ...ready, message: `${ready.message} Latest check: ${message}` }
}
