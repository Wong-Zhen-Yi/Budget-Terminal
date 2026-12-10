// Source updates for Git checkouts. Every launcher (start, restart, mobile) calls launchUpdate before it
// builds, btd update and Settings call check/install directly, and the launcher rolls a fast-forward back
// with rollback when the updated commit fails to install or build. See docs/updates.md.
const { spawn, spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { homedir } = require('node:os')
const path = require('node:path')

const repositoryUrl = 'https://github.com/Wong-Zhen-Yi/Budget-Terminal.git'
const branch = 'refs/heads/main'
const commitPattern = /^[a-f0-9]{40}$/
const reopenMessage = 'Close Budget Terminal if it is open, then reopen it with the launcher to build and run the update.'
/** Set to anything but 0 to stop launches and the running app from checking for updates. */
const skipVariable = 'BUDGET_TERMINAL_SKIP_UPDATES'
const stateFile = 'update.json'

class UpdateError extends Error {}

// A fetch can start git-remote-https and other helpers. Terminate the whole tree before
// returning, so it cannot outlive the update step and overlap with the build.
function runGit(command, args, { timeout, ...options }) {
  const windows = process.platform === 'win32'
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderrLength = 0
    let failure
    function stop(message) {
      if (failure || !child.pid) return
      failure = new UpdateError(message)
      if (windows) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, timeout: 5_000 })
      try { windows ? child.kill() : process.kill(-child.pid, 'SIGKILL') } catch { /* already exited */ }
    }
    function collect(stream, append) {
      stream.setEncoding('utf8').on('data', chunk => {
        if (append(chunk) > 1024 ** 2) stop('Git returned too much output to check for updates.')
      })
    }
    collect(child.stdout, chunk => (stdout += chunk).length)
    collect(child.stderr, chunk => (stderrLength += chunk.length))
    const timer = setTimeout(() => stop('The update check timed out.'), timeout)
    child.once('error', error => { failure ??= error })
    child.once('close', code => {
      clearTimeout(timer)
      if (failure) reject(failure)
      else if (code !== 0) reject(Object.assign(new Error('Git command failed.'), { code }))
      else resolve({ stdout })
    })
  })
}

function createUpdater(cwd = path.resolve(__dirname, '..'), run = runGit, deadline = Infinity) {
  // Work against this checkout even when the terminal is inside another Git operation.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')))
  env.GIT_TERMINAL_PROMPT = '0'
  const git = async (...args) => {
    const timeout = Math.min(60_000, deadline - Date.now())
    if (timeout <= 0) throw new UpdateError('The update check timed out.')
    try {
      const { stdout } = await run('git', [
        '-c', 'http.sslVerify=true', '-c', 'credential.helper=',
        '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
        ...args,
      ], { cwd, env, windowsHide: true, encoding: 'utf8', timeout })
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
    const remote = await git('ls-remote', '--exit-code', repositoryUrl, branch).catch(error => {
      if (error instanceof UpdateError) throw error
      throw new UpdateError('Could not reach the Budget Terminal update source. Check your internet connection and try again.')
    })
    const [revision, ref] = remote.split(/\s+/)
    if (!commitPattern.test(revision) || ref !== branch) {
      throw new UpdateError('The update source did not return a valid main branch revision.')
    }
    if (revision === current) return { status: 'current', revision }
    await git('fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', repositoryUrl, revision).catch(error => {
      if (error instanceof UpdateError) throw error
      throw new UpdateError('Could not download the Budget Terminal update. Try again.')
    })
    if (await isAncestor(current, revision)) {
      await assertClean()
      return { status: 'available', revision, current }
    }
    // Unpublished local commits on top of the published branch: nothing to update.
    if (await isAncestor(revision, current)) return { status: 'ahead', revision, current }
    throw new UpdateError('Local main has commits outside the published main branch. Budget Terminal requires a fast-forward update.')
  }

  return {
    checkout: path.resolve(cwd),
    check,
    currentRevision,
    assertClean,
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
      const current = await currentRevision()
      if (current === previous) return { status: 'rolled-back', revision, previous }
      if (current !== revision) throw new UpdateError('The checkout changed after the update, so it was left as it is.')
      // --keep refuses instead of discarding local edits, including changes made while the updated build was running.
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
  writeJson(target, state)
}

function writeJson(target, state) {
  const temporary = `${target}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify(state))
  renameSync(temporary, target)
}

function rollbackFile(directory, checkout) {
  const key = createHash('sha256').update(checkout).digest('hex')
  return path.join(directory, `rollback-${key}.json`)
}

function pendingRollback(file) {
  try {
    const pending = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof pending?.revision === 'string' && commitPattern.test(pending.revision) &&
        typeof pending.previous === 'string' && commitPattern.test(pending.previous)) return pending
  } catch { /* there is no pending rollback */ }
  return null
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
  try {
    const file = rollbackFile(directory, updater.checkout)
    const pending = pendingRollback(file)
    if (pending) {
      const current = await updater.currentRevision()
      if (current === pending.revision || current === pending.previous) {
        const recovered = await updater.rollback(pending)
        rmSync(file, { force: true })
        return recovered
      }
      // The checkout has since moved on. Recovery must never move that new HEAD.
      rmSync(file, { force: true })
    }
    if (updatesSkipped(env)) return { status: 'skipped', reason: `Turned off by ${skipVariable}.` }
    const update = await updater.check()
    if (update.status !== 'available') return update
    if (readUpdateState(directory).failed === update.revision) return { status: 'failed-before', revision: update.revision }
    return await updater.install(update)
  } catch (error) {
    return { status: 'skipped', reason: updateErrorMessage(error) }
  }
}

/** Return to the previous commit, leaving a recovery record if Git cannot complete the rollback. */
async function rollbackUpdate({ revision, previous }, { updater = createUpdater(), directory = updateStateDirectory(), hold = true } = {}) {
  const file = rollbackFile(directory, updater.checkout)
  try {
    mkdirSync(directory, { recursive: true })
    writeJson(file, { revision, previous })
    if (hold) writeUpdateState({ failed: revision }, directory)
  } catch { /* attempt recovery even when the state folder is unavailable */ }
  try {
    const result = await updater.rollback({ revision, previous })
    rmSync(file, { force: true })
    return result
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
  const [step, revision, previous, retry] = process.argv.slice(2)
  // Leave time to terminate Git helpers and report back before the outer launcher timeout.
  const updater = createUpdater(undefined, undefined, Date.now() + 105_000)
  const result = step === '--launch' ? launchUpdate({ updater })
    : step === '--rollback' ? rollbackUpdate({ revision, previous }, { updater, hold: retry !== '--retry' })
      : Promise.resolve({ status: 'failed', reason: 'Unknown update step.' })
  void result.then(value => process.stdout.write(`${JSON.stringify(value)}\n`))
}

module.exports = {
  createUpdater, launchUpdate, rollbackUpdate, readUpdateState, writeUpdateState, updateStateDirectory,
  updatesSkipped, skipVariable, reopenMessage, runUpdate, updateErrorMessage, repositoryUrl,
}
