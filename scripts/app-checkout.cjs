// Chooses the checkout the desktop shortcut updates. A clean main checkout hosts
// itself. Anything else gets a separate clone. The setup checkout is never changed.
const { spawnSync } = require('node:child_process')
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { repositoryUrl, updateStateDirectory } = require('./update.cjs')

class AppCheckoutError extends Error {}

function appCheckoutDirectory(env = process.env, platform = process.platform) {
  return path.join(updateStateDirectory(env, platform), 'app')
}

function appHomeFile(env = process.env, platform = process.platform) {
  return path.join(updateStateDirectory(env, platform), 'app-home.txt')
}

function git(cwd, args) {
  return spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=always', ...args], {
    cwd, encoding: 'utf8', timeout: 180_000, windowsHide: true,
  })
}

function canHostDailyApp(directory) {
  if (!directory || !existsSync(path.join(directory, '.git'))) return false
  const prefix = git(directory, ['rev-parse', '--show-prefix'])
  if (prefix.status !== 0 || prefix.stdout.trim() !== '') return false
  const branch = git(directory, ['branch', '--show-current'])
  if (branch.status !== 0 || branch.stdout.trim() !== 'main') return false
  const status = git(directory, ['status', '--porcelain', '--untracked-files=normal'])
  return status.status === 0 && status.stdout.trim() === ''
}

function ensureAppCheckout({ directory, sourceUrl }) {
  if (!existsSync(path.join(directory, '.git'))) {
    mkdirSync(path.dirname(directory), { recursive: true })
    const cloned = git(path.dirname(directory), ['clone', '--branch', 'main', sourceUrl, directory])
    if (cloned.status !== 0) throw new AppCheckoutError('Could not prepare the daily app checkout. Check Git and the network, then run setup again.')
    return { directory, status: 'cloned' }
  }
  if (!canHostDailyApp(directory)) throw new AppCheckoutError('The daily app checkout is not a clean main branch. It was left unchanged.')
  return { directory, status: 'ready' }
}

function chooseDailyApp(setupRoot, { sourceUrl = repositoryUrl, env = process.env, platform = process.platform } = {}) {
  const selected = canHostDailyApp(setupRoot)
    ? { directory: path.resolve(setupRoot), status: 'current' }
    : ensureAppCheckout({ directory: appCheckoutDirectory(env, platform), sourceUrl })
  mkdirSync(path.dirname(appHomeFile(env, platform)), { recursive: true })
  writeFileSync(appHomeFile(env, platform), selected.directory)
  return selected
}

function readAppHome(env = process.env, platform = process.platform) {
  try { return readFileSync(appHomeFile(env, platform), 'utf8').trim() || null } catch { return null }
}

if (require.main === module) {
  try {
    const selected = chooseDailyApp(path.resolve(__dirname, '..'))
    process.stdout.write(selected.directory)
  } catch (error) {
    console.error(error instanceof AppCheckoutError ? error.message : 'Could not prepare the daily app checkout. Check Git and the network, then run setup again.')
    process.exitCode = 1
  }
}

module.exports = {
  AppCheckoutError, appCheckoutDirectory, appHomeFile, canHostDailyApp, chooseDailyApp, readAppHome, repositoryUrl,
}
