/**
 * Background server decisions (shared/backgroundMode.ts): which mode a relaunch uses, how the
 * running process answers a new launch, when closing the desktop returns to the background and
 * when the background process moves onto a rebuilt bundle. Also checks that both launchers leave
 * the background process for its own hand-off. Offline, no Electron.
 *
 *   npm run probe:background-mode --workspace budget-terminal-desktop
 *
 * The lifecycle in real Electron windows is probe-background-mode-ui.ts.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  BACKGROUND_BUILD_SETTLE_MS, BACKGROUND_FLAG, OPEN_DIAGNOSTICS_FLAG, OPEN_MOBILE_FLAG, isBackgroundLaunch, relaunchArgs,
  secondInstanceAction, shouldRestartOntoBuild, shouldReturnToBackground,
} from '../electron/shared/backgroundMode.js'

const electron = '/opt/electron'
const app = '/home/me/Budget Terminal/apps/desktop'

// The flag counts anywhere after the executable, never as the executable itself.
assert.equal(isBackgroundLaunch([electron, app, BACKGROUND_FLAG]), true, 'the sign-in entry must start the background server')
assert.equal(isBackgroundLaunch([electron, BACKGROUND_FLAG, app]), true, 'switch order must not matter')
assert.equal(isBackgroundLaunch([electron, app]), false, 'a plain launch must open the desktop')
assert.equal(isBackgroundLaunch([BACKGROUND_FLAG]), false, 'the executable path is not a flag')

// Relaunching swaps the mode flags and keeps the app folder and Chromium switches.
assert.deepEqual(relaunchArgs([electron, app, BACKGROUND_FLAG, '--remote-debugging-port=9333'], 'desktop'), [app, '--remote-debugging-port=9333'],
  'a hand-off must drop --background and keep other switches')
assert.deepEqual(relaunchArgs([electron, app, OPEN_MOBILE_FLAG], 'background'), [app, BACKGROUND_FLAG],
  'returning to the background must not reopen the phone viewport later')
assert.deepEqual(relaunchArgs([electron, app, BACKGROUND_FLAG], 'desktop', { openMobile: true, openDiagnostics: true }),
  [app, OPEN_MOBILE_FLAG, OPEN_DIAGNOSTICS_FLAG], 'btd mobile and btd -Logs requests must survive the hand-off')
assert.deepEqual(relaunchArgs([electron, app, BACKGROUND_FLAG], 'background', { openMobile: true }), [app, BACKGROUND_FLAG],
  'a background relaunch never carries window requests')

// One process per login: sign-in starts are ignored, desktop launches hand off or focus.
assert.equal(secondInstanceAction(true, { background: true }), 'ignore', 'a second sign-in start must not disturb the server')
assert.equal(secondInstanceAction(false, { background: true }), 'ignore', 'a sign-in start must not focus an open desktop')
assert.equal(secondInstanceAction(true, {}), 'hand-off', 'opening Budget Terminal must hand the server off to the desktop')
assert.equal(secondInstanceAction(true, undefined), 'hand-off', 'an older launcher without instance data still opens the desktop')
assert.equal(secondInstanceAction(false, { openMobile: true }), 'show-desktop', 'an open desktop handles its own requests')

// Closing the desktop returns to the background only with the sign-in entry and Mobile Access on.
const on = { platform: 'linux' as NodeJS.Platform, demo: false, signInEntry: true, mobileAccess: true }
assert.equal(shouldReturnToBackground(on), true, 'Linux with both on must return to the background')
assert.equal(shouldReturnToBackground({ ...on, platform: 'win32' }), true, 'Windows must behave the same as Linux')
assert.equal(shouldReturnToBackground({ ...on, platform: 'darwin' }), false, 'macOS has no sign-in entry for source builds')
assert.equal(shouldReturnToBackground({ ...on, signInEntry: false }), false, 'with the sign-in entry off, closing quits')
assert.equal(shouldReturnToBackground({ ...on, mobileAccess: false }), false, 'with Mobile Access off there is nothing to serve')
assert.equal(shouldReturnToBackground({ ...on, demo: true }), false, 'demo profiles never stay running')

// A rebuilt bundle is picked up once it has settled and no phone is using the server.
const started = 1_000_000
const rebuilt = started + 60_000
assert.equal(shouldRestartOntoBuild({ startedBuild: started, currentBuild: started, now: rebuilt, phoneIdle: true }), false, 'an unchanged bundle must not restart')
assert.equal(shouldRestartOntoBuild({ startedBuild: started, currentBuild: null, now: rebuilt, phoneIdle: true }), false, 'a bundle mid-rebuild must not restart')
assert.equal(shouldRestartOntoBuild({ startedBuild: started, currentBuild: rebuilt, now: rebuilt + 1_000, phoneIdle: true }), false, 'a build still being written must settle first')
assert.equal(shouldRestartOntoBuild({ startedBuild: started, currentBuild: rebuilt, now: rebuilt + BACKGROUND_BUILD_SETTLE_MS, phoneIdle: false }), false, 'a phone in use must not be interrupted')
assert.equal(shouldRestartOntoBuild({ startedBuild: started, currentBuild: rebuilt, now: rebuilt + BACKGROUND_BUILD_SETTLE_MS, phoneIdle: true }), true, 'an idle server must move onto the new build')

// btd restart and btd mobile leave the background process alone on both platforms; it hands off itself.
const repo = join(import.meta.dirname, '..', '..', '..')
const linux = readFileSync(join(repo, 'scripts', 'launch.cjs'), 'utf8')
const windows = readFileSync(join(repo, 'scripts', 'launch-windows.ps1'), 'utf8')
assert.match(linux, /filter\(\(\[, , args\]\) => !\/\\s--background\(\\s\|\$\)\/\.test\(args\)\)/, 'launch.cjs must skip the background process when stopping the desktop')
assert.match(windows, /-notmatch '\\s--background\(\\s\|"\|\$\)'/, 'launch-windows.ps1 must skip the background process when stopping the desktop')
const linuxPattern = /\s--background(\s|$)/
assert.equal(linuxPattern.test(`${electron} --background ${app}`), true, 'Chromium lists switches before the app folder')
assert.equal(linuxPattern.test(`${electron} ${app} --background`), true, 'the sign-in entry lists the flag last')
assert.equal(linuxPattern.test(`${electron} ${app}`), false, 'the desktop process must still be stopped')
assert.equal(linuxPattern.test(`${electron} /home/me/--background-notes/app`), false, 'a folder name is not the flag')

console.log('background mode probe passed')
