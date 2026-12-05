/**
 * Background mode: the same Electron main process started with `--background` runs only the
 * Mobile Access server. It opens no window, starts no renderer or GPU process, and loads the data
 * services on the first authorised phone request. It holds the same single-instance lock and data
 * session lock as the desktop app, so there is never a second writer or a second listener on the
 * Mobile Access ports.
 *
 * Opening Budget Terminal while the background server runs hands off: the background process
 * drains its saves and relaunches as the desktop app on the current build. Closing the desktop
 * window relaunches it in the background again, when the sign-in entry and Mobile Access are on.
 * See docs/adr/0006-background-mobile-server.md. Kept free of Electron imports for the probes.
 */
export const BACKGROUND_FLAG = '--background'
/** Carry `btd mobile` and `btd -Logs` requests across a hand-off, where the environment is not passed on. */
export const OPEN_MOBILE_FLAG = '--open-mobile'
export const OPEN_DIAGNOSTICS_FLAG = '--open-diagnostics'
const MODE_FLAGS = new Set([BACKGROUND_FLAG, OPEN_MOBILE_FLAG, OPEN_DIAGNOSTICS_FLAG])

/** A background process restarts onto a new build only after the phone has been quiet this long. */
export const BACKGROUND_IDLE_MS = 60_000
/** A rebuilt main bundle must be this old before the background process restarts onto it. */
export const BACKGROUND_BUILD_SETTLE_MS = 10_000

export function isBackgroundLaunch(argv: readonly string[]): boolean {
  return argv.slice(1).includes(BACKGROUND_FLAG)
}

export interface HandoffRequest { openMobile?: boolean; openDiagnostics?: boolean }

/** What the single-instance lock tells the running process about a new launch. */
export interface InstanceRequest extends HandoffRequest { background?: boolean }

/**
 * Arguments for `app.relaunch`, without the executable. Keeps the app path and any Chromium
 * switches, and replaces the mode flags with the requested mode.
 */
export function relaunchArgs(argv: readonly string[], mode: 'desktop' | 'background', request: HandoffRequest = {}): string[] {
  return [
    ...argv.slice(1).filter(argument => !MODE_FLAGS.has(argument)),
    ...(mode === 'background' ? [BACKGROUND_FLAG] : []),
    ...(mode === 'desktop' && request.openMobile ? [OPEN_MOBILE_FLAG] : []),
    ...(mode === 'desktop' && request.openDiagnostics ? [OPEN_DIAGNOSTICS_FLAG] : []),
  ]
}

export type SecondInstanceAction = 'ignore' | 'hand-off' | 'show-desktop'

/** How the running process answers a new launch. */
export function secondInstanceAction(runningInBackground: boolean, request: InstanceRequest | undefined): SecondInstanceAction {
  // A sign-in start while Budget Terminal already runs, in either mode, has nothing to add.
  if (request?.background === true) return 'ignore'
  return runningInBackground ? 'hand-off' : 'show-desktop'
}

export interface ReturnToBackgroundInput {
  platform: NodeJS.Platform
  demo: boolean
  signInEntry: boolean
  mobileAccess: boolean
}

/** Closing the desktop window returns to the background server only when there is something to serve. */
export function shouldReturnToBackground({ platform, demo, signInEntry, mobileAccess }: ReturnToBackgroundInput): boolean {
  return (platform === 'win32' || platform === 'linux') && !demo && signInEntry && mobileAccess
}

export interface RestartOntoBuildInput {
  startedBuild: number
  currentBuild: number | null
  now: number
  phoneIdle: boolean
}

/** A background process moves onto a rebuilt bundle once the build has settled and no phone is using it. */
export function shouldRestartOntoBuild({ startedBuild, currentBuild, now, phoneIdle }: RestartOntoBuildInput): boolean {
  return currentBuild !== null && currentBuild !== startedBuild && now - currentBuild >= BACKGROUND_BUILD_SETTLE_MS && phoneIdle
}
