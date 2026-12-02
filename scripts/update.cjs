// Source updates for Git checkouts. Every launcher (start, restart, mobile) calls launchUpdate before it
// builds, btd update and Settings call check/install directly, and the launcher rolls a fast-forward back
// with rollback when the updated commit fails to install or build. See docs/updates.md.
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs')
const { homedir } = require('node:os')
const path = require('node:path')

const exec = promisify(execFile)
const source = 'https://github.com/Wong-Zhen-Yi/Budget-Terminal-2.0.git'
const branch = 'refs/heads/main'
const commitPattern = /^[a-f0-9]{40}$/
const reopenMessage = 'Close Budget Terminal if it is open, then reopen it with the launcher to build and run the update.'
/** Set to anything but 0 to stop launches and the running app from checking for updates. */
const skipVariable = 'BUDGET_TERMINAL_SKIP_UPDATES'
const stateFile = 'update.json'

class UpdateError extends Error {}

function createUpdater(cwd = path.resolve(__dirname, '..'), run = exec) {
  // Work against this checkout even when the terminal is inside another Git operation.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')))
  env.GIT_TERMINAL_PROMPT = '0'
  const git = async (...args) => {
    try {
      const { stdout } = await run('git', [
        '-c', 'http.sslVerify=true', '-c', 'credential.helper=',
        '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
        ...args,
      ], { cwd, env, windowsHide: true, encoding: 'utf8', timeout: 60_000 })
      return stdout.trim()
    } catch (error) {
      if (error.code === 'ENOENT') throw new UpdateError('Git is required to update Budget Terminal. Install Git and make sure it is on PATH.')
      throw error
    }
  }

  const currentRevision = async () => {
    const prefix = await git('rev-parse', '--show-prefix').catch(error => {
      if (error.code === 128) throw new UpdateError('Updates require a Git clone of Budget Terminal.')
      throw error
    })
    if (prefix) throw new UpdateError('Updates require a Git clone of Budget Terminal.')
    if (await git('branch', '--show-current') !== 'main') {
      throw new UpdateError('Switch this checkout to the main branch before updating.')
    }
    return git('rev-parse', '--verify', 'HEAD')
  }

  const assertClean = async () => {
    if (await git('status', '--porcelain', '--untracked-files=normal')) {
      throw new UpdateError('This checkout has local changes. Commit, stash, or move them before updating.')
    }
  }

  const isAncestor = (older, newer) => git('merge-base', '--is-ancestor', older, newer).then(() => true, error => {
    if (error.code === 1) return false
    throw error
  })

  const check = async () => {
    const current = await currentRevision()
    const remote = await git('ls-remote', '--exit-code', source, branch).catch(() => {
      throw new UpdateError('Could not reach the Budget Terminal update source. Check your internet connection and try again.')
    })
    const [revision, ref] = remote.split(/\s+/)
    if (!commitPattern.test(revision) || ref !== branch) {
      throw new UpdateError('The update source did not return a valid main branch revision.')
    }
    if (revision === current) return { status: 'current', revision }
    await git('fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', source, revision).catch(() => {
      throw new UpdateError('Could not download the Budget Terminal update. Try again.')
    })
    if (await isAncestor(current, revision)) return { status: 'available', revision, current }
    // Unpublished local commits on top of the published branch: nothing to update.
    if (await isAncestor(revision, current)) return { status: 'ahead', revision, current }
    throw new UpdateError('Local main has commits outside the published main branch. Budget Terminal requires a fast-forward update.')
  }

  return {
    check,
    async install(update) {
      if (update.status !== 'available') return update
      const current = await currentRevision()
      if (current === update.revision) return { status: 'updated', revision: update.revision, previous: update.current }
      if (current !== update.current) throw new UpdateError('The checkout changed during the update. Check for updates again.')
      await assertClean()
      // Dependency changes are installed by the launcher after the running app closes.
      await git('-c', 'core.hooksPath=/dev/null', '-c', 'merge.autoStash=false', 'merge', '--ff-only', '--no-overwrite-ignore', update.revision).catch(() => {
        throw new UpdateError('Git could not apply the update. Check for conflicting files or another Git operation and try again.')
      })
      return { status: 'updated', revision: update.revision, previous: update.current }
    },
    // Undo a fast-forward this launch applied. Only moves HEAD back when it is still exactly the update.
    async rollback({ revision, previous }) {
      if (!commitPattern.test(revision) || !commitPattern.test(previous)) throw new UpdateError('The update to undo is not a valid revision.')
      if (await currentRevision() !== revision) throw new UpdateError('The checkout changed after the update, so it was left as it is.')
      // --keep refuses instead of discarding local edits, such as a lockfile npm rewrote.
      await git('-c', 'core.hooksPath=/dev/null', 'reset', '--keep', previous).catch(() => {
        throw new UpdateError('Git could not return to the previous version because files changed after the update.')
      })
      return { status: 'rolled-back', revision, previous }
    },
  }
}

/** The per-user folder the launchers share: launcher logs live here too. */
function updateStateDirectory(env = process.env, platform = process.platform) {
  if (env.BUDGET_TERMINAL_UPDATE_STATE_DIR) return env.BUDGET_TERMINAL_UPDATE_STATE_DIR
  const root = platform === 'win32' ? env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local')
    : platform === 'darwin' ? path.join(homedir(), 'Library', 'Application Support')
      : env.XDG_STATE_HOME || path.join(homedir(), '.local', 'state')
  return path.join(root, 'BudgetTerminal')
}

function readUpdateState(directory = updateStateDirectory()) {
  try {
    const state = JSON.parse(readFileSync(path.join(directory, stateFile), 'utf8'))
    return { failed: typeof state?.failed === 'string' && commitPattern.test(state.failed) ? state.failed : undefined }
  } catch {
    return {}
  }
}

function writeUpdateState(state, directory = updateStateDirectory()) {
  mkdirSync(directory, { recursive: true })
  const target = path.join(directory, stateFile)
  const temporary = `${target}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify(state))
  renameSync(temporary, target)
}

function updatesSkipped(env = process.env) {
  const value = env[skipVariable]
  return Boolean(value) && value !== '0'
}

/**
 * Before a launch builds: apply a published fast-forward when it is safe. Never throws, because a
 * launch must still open the version on disk when updating is impossible or unnecessary.
 */
async function launchUpdate({ updater = createUpdater(), directory = updateStateDirectory(), env = process.env } = {}) {
  if (updatesSkipped(env)) return { status: 'skipped', reason: `Turned off by ${skipVariable}.` }
  try {
    const update = await updater.check()
    if (update.status !== 'available') return update
    if (readUpdateState(directory).failed === update.revision) return { status: 'failed-before', revision: update.revision }
    return await updater.install(update)
  } catch (error) {
    return { status: 'skipped', reason: updateErrorMessage(error) }
  }
}

/** After the updated commit failed to install or build: return to the previous commit and remember the failure. */
async function rollbackUpdate({ revision, previous }, { updater = createUpdater(), directory = updateStateDirectory() } = {}) {
  // Record the failure first, so a launch never retries this commit even when the rollback fails.
  try { writeUpdateState({ failed: revision }, directory) } catch { /* the rollback matters more */ }
  try {
    return await updater.rollback({ revision, previous })
  } catch (error) {
    return { status: 'failed', reason: updateErrorMessage(error) }
  }
}

async function runUpdate() {
  const updater = createUpdater()
  console.log('Checking for Budget Terminal updates…')
  try {
    const result = await updater.install(await updater.check())
    if (result.status === 'current') console.log('Budget Terminal source is up to date.')
    else if (result.status === 'ahead') console.log('This checkout already has every published commit, plus unpublished local commits.')
    else console.log(`Budget Terminal source updated to ${result.revision.slice(0, 12)}. ${reopenMessage}`)
  } catch (error) {
    // Git stderr can include local paths and configuration. Display only our messages.
    console.error(`Budget Terminal update failed. ${updateErrorMessage(error)}`)
    process.exitCode = 1
  }
}

function updateErrorMessage(error) {
  return error instanceof UpdateError ? error.message : 'Git could not check this checkout. Verify Git is working and try again.'
}

// The launcher runs synchronously, so it calls these steps in a child process and reads one JSON line.
if (require.main === module) {
  const [step, revision, previous] = process.argv.slice(2)
  const result = step === '--launch' ? launchUpdate()
    : step === '--rollback' ? rollbackUpdate({ revision, previous })
      : Promise.resolve({ status: 'failed', reason: 'Unknown update step.' })
  void result.then(value => process.stdout.write(`${JSON.stringify(value)}\n`))
}

module.exports = {
  createUpdater, launchUpdate, rollbackUpdate, readUpdateState, writeUpdateState, updateStateDirectory,
  updatesSkipped, skipVariable, reopenMessage, runUpdate, updateErrorMessage,
}
