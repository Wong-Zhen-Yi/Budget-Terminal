const { spawn: spawnProcess, spawnSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { closeSync, mkdirSync, openSync } = require('node:fs')
const { once } = require('node:events')
// Mobile RPC releases browser connections during provider waits; rebuild all entry points here.
// Ethereum Research workbench and current MCP sources rebuild through this shared path.
// Macro cycle compass shows nine states and release changes through the shared build path.
// Agents includes the Summarize macro quick prompt; rebuild current source through the shared launcher.
// Macro Focus, shared economic startup data and MCP screenshot schemas rebuild through the shared launcher.
// Heatmap historical replay speed follows the selected timeframe; rebuild desktop and MCP through the shared launcher.
// Anthropic funding, customer depth, compute ratios and capital visualisations rebuild through the shared launcher.
// Anthropic Focus research, source update checks and MCP tools rebuild through the shared launcher.
// Finnhub streaming-first refresh, visible-stock priorities and idle/session savings rebuild through the shared launcher.
// Shared snapshot validation, account quotas and typed cloud contracts rebuild here; backend policies deploy separately.
// Auth lifecycle passed live two-device acceptance; the shared launcher rebuilds current source.
// Auth workspace ownership, async credential storage and session controls rebuild on every launch.
// Auth restores saved sign-in before opening and remembers the device's Don't show again preference.
// Google sign-in rebuilds here for every launcher. Provider credentials are configured in Convex.
// Convex Auth v2 runs in the main process; launch always builds current desktop and MCP sources.
// Windows terminal command: btd restart saves, rebuilds and reopens the app.
// Telegram: natural screenshot requests use MCP and send photos without captions or follow-up text.
const path = require('node:path')
const { supportedNodeVersion, supportedNpmVersion, runtimeEnvironment, assertCertificateEnvironment } = require('./runtime.cjs')
const { engines, version } = require('../package.json')
const { verifyDesktopBuild } = require('./verify-desktop-build.cjs')

const root = path.resolve(__dirname, '..')
const desktopRoot = path.join(root, 'apps', 'desktop')

function platformName(platform) {
  if (platform === 'win32') return 'Windows'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return null
}

const stageCount = 6

// Use the app's semantic accents, with plain text for redirected logs and NO_COLOR.
function createLauncherOutput({ log = console, environment = process.env, terminal = Boolean(process.stdout.isTTY), now = Date.now } = {}) {
  const colour = terminal && !('NO_COLOR' in environment) && environment.TERM !== 'dumb'
  const palette = { accent: '47;111;208', muted: '125;142;166', up: '38;194;129', down: '240;85;78', warn: '214;178;94' }
  const paint = (role, text) => colour ? `\x1b[38;2;${palette[role]}m${text}\x1b[0m` : text
  const started = now()
  let stageStarted = started
  const elapsed = start => `${Math.max(0, (now() - start) / 1000).toFixed(1)}s`
  const rule = paint('muted', '  ' + '-'.repeat(58))
  return {
    header(mode, os) {
      log.log('')
      log.log(paint('accent', '  BUDGET TERMINAL') + paint('muted', `  /  ${version}`))
      log.log(paint('muted', `  ${mode}  |  ${os}`))
      log.log(rule)
    },
    stage(number, title) {
      stageStarted = now()
      log.log('')
      log.log(paint('accent', `  [${number}/${stageCount}]`) + ` ${title}`)
    },
    note(message) { log.log(paint('muted', `        ${message}`)) },
    warn(message) { log.log(paint('warn', `  [NOTE] ${message}`)) },
    done(message) { log.log(paint('up', '  [ OK ]') + ` ${message}` + paint('muted', `  (${elapsed(stageStarted)})`)) },
    ready(message) {
      log.log('')
      log.log(rule)
      log.log(paint('up', `  ${message}`) + paint('muted', `  |  ${elapsed(started)}`))
    },
    error(message) {
      log.error('')
      log.error(paint('down', '  [FAIL]') + ` ${message}`)
      log.error(paint('muted', '         Fix the error above, then run the launcher again.'))
    },
  }
}

// Chromium moves only its main process into its own systemd scope. Its zygote, GPU, network and
// renderer processes stay in the scope of whatever started it (a terminal tab or an agent session),
// and systemd kills them when that scope stops, so the app aborts with "GPU process isn't usable".
// On Linux, start the whole app in its own user scope so closing the launcher cannot take it down.
function detachedDesktopCommand(executable, { platform = process.platform, session = randomUUID(), env = process.env, spawn = spawnSync } = {}) {
  const direct = { command: executable, args: ['.'] }
  if (platform !== 'linux') return direct
  const scope = ['--user', '--scope', '--quiet', '--collect']
  const check = spawn('systemd-run', [...scope, 'true'], { env, stdio: 'ignore', timeout: 10000 })
  if (check.error || check.status !== 0) return direct
  return { command: 'systemd-run', args: [...scope, `--unit=budget-terminal-${session}`, '--description=Budget Terminal', '--', executable, '.'] }
}

async function startDetachedDesktop(env, output) {
  // Resolve Electron only after installation and build verification have passed.
  const executable = require('electron')
  const logRoot = process.platform === 'win32' ? env.LOCALAPPDATA
    : process.platform === 'darwin' ? path.join(require('node:os').homedir(), 'Library', 'Logs')
      : env.XDG_STATE_HOME || path.join(require('node:os').homedir(), '.local', 'state')
  const logDirectory = path.join(logRoot, 'BudgetTerminal', 'launcher-logs')
  mkdirSync(logDirectory, { recursive: true })
  const session = randomUUID()
  const stdout = openSync(path.join(logDirectory, `${session}.log`), 'wx')
  try {
    const stderr = openSync(path.join(logDirectory, `${session}.error.log`), 'wx')
    try {
      // Windows must allow Electron to show its first window.
      const { command, args } = detachedDesktopCommand(executable, { session, env })
      const app = spawnProcess(command, args, {
        cwd: desktopRoot, env, detached: true, stdio: ['ignore', stdout, stderr],
      })
      await once(app, 'spawn')
      app.unref()
    } finally {
      closeSync(stderr)
    }
  } finally {
    closeSync(stdout)
  }
  output.ready('BUDGET TERMINAL LAUNCHED')
  output.note('You can close this terminal.')
  output.note(`Desktop logs: ${logDirectory}`)
  return 0
}

const sandboxFailure = Symbol('linux sandbox')
const short = revision => String(revision || '').slice(0, 7)

// Runs one scripts/update.cjs step in a child process (the launcher is synchronous) and reads its JSON result.
function runUpdateStep(args, env) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'update.cjs'), ...args], {
    cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 120_000,
  })
  try { return JSON.parse(result.stdout.trim().split('\n').pop()) } catch {
    return { status: 'skipped', reason: result.error?.code === 'ETIMEDOUT' ? 'The update check timed out.' : 'The update check could not run.' }
  }
}

// Stage 2. Returns the applied update or recovery result, or null if the revision did not move.
function checkForLaunchUpdate({ update, development, sampleData, setupOnly, env, output, updateStep }) {
  const skip = development ? 'Live development uses the working copy as it is.'
    : sampleData ? 'Demo and phone-preview launches use the current source.'
      : setupOnly ? 'Setup checks the current source.'
        : !update ? 'This launch does not update.' : null
  if (skip) {
    output.done(`Skipped. ${skip}`)
    return null
  }
  output.note('Comparing this checkout with the published main branch...')
  const result = updateStep(['--launch'], env)
  if (result.status === 'updated') {
    output.done(`Updated ${short(result.previous)} -> ${short(result.revision)}`)
    return result
  }
  if (result.status === 'rolled-back') {
    output.done(`Recovered the previous version (${short(result.previous)})`)
    return result
  }
  if (result.status === 'current') output.done(`Up to date (${short(result.revision)})`)
  else if (result.status === 'ahead') output.done('Up to date, with unpublished local commits')
  else if (result.status === 'failed-before') {
    output.warn(`Update ${short(result.revision)} failed to build here before.`)
    output.done('Keeping this version until a newer update is published')
  } else {
    output.warn(`Update skipped: ${result.reason || 'the update check did not finish.'}`)
    output.done('Opening the version on disk')
  }
  return null
}

function viteVersion() {
  try { return require(path.join(root, 'node_modules', 'vite', 'package.json')).version } catch { return '(version unknown)' }
}

// Every double-click launcher builds the current desktop, mobile and MCP bundles.
function launch({ development = false, demo = false, mobilePreview = false, mobile = false, logs = false, setupOnly = false, detach = false, update = false, updateStep = runUpdateStep, platform = process.platform, nodeVersion = process.versions.node, environment = process.env, spawn = spawnSync, verifyBuild = verifyDesktopBuild, openDetached = startDetachedDesktop, linuxSandbox = (options) => require('./linux-sandbox.cjs').ensureLinuxSandbox(options), log = console } = {}) {
  const output = createLauncherOutput({ log, environment })
  const os = platformName(platform)
  const sampleData = demo || mobilePreview
  output.header(mobile ? 'Connected mobile window' : mobilePreview ? 'Mobile preview' : demo ? 'Demo data' : setupOnly ? 'Setup check' : development ? 'Live development' : 'Desktop launcher', os || platform)
  output.stage(1, 'Check toolchain')
  if (!os) {
    output.error(`Budget Terminal supports Windows, macOS, and Linux; found ${platform}.`)
    return 1
  }
  if (!supportedNodeVersion(nodeVersion)) {
    output.error(`Unsupported Node.js ${nodeVersion}. Required: ${engines.node}. Latest Node.js 24 LTS is recommended.`)
    return 1
  }

  const env = runtimeEnvironment(environment)
  try { assertCertificateEnvironment(env) } catch (error) {
    output.error(error.message)
    return 1
  }
  if (logs) env.BUDGET_TERMINAL_OPEN_DIAGNOSTICS = '1'
  if (setupOnly && (development || logs || sampleData)) {
    output.error('Setup cannot be combined with launch options.')
    return 1
  }
  if (mobile && (development || sampleData || setupOnly || logs)) {
    output.error('Run btd mobile to open the connected mobile window.')
    return 1
  }

  // Agents run on the user's own signed-in CLIs, found by the app. The launcher never starts or signs in to them.
  if (!sampleData) output.note('Agents: your signed-in Claude Code or Codex CLI. Autonomous mode starts off.')

  const npm = (args, capture = false, childEnv = env) => {
    const command = platform === 'win32' ? env.ComSpec || 'cmd.exe' : 'npm'
    const commandArgs = platform === 'win32' ? ['/d', '/s', '/c', `npm ${args.join(' ')}`] : args
    return spawn(command, commandArgs, { cwd: root, env: childEnv, stdio: capture ? 'pipe' : 'inherit', encoding: 'utf8' })
  }
  const installed = npm(['--version'], true)
  if (installed.error || installed.status !== 0) {
    output.error('npm is required. Install the latest Node.js 24 LTS with npm, then relaunch Budget Terminal.')
    return 1
  }
  const npmVersion = installed.stdout?.trim()
  if (!supportedNpmVersion(npmVersion)) {
    output.error(`Unsupported npm ${npmVersion || '(unknown)'}. Required: ${engines.npm}. npm 11 is recommended.`)
    return 1
  }
  output.done(`Node.js ${nodeVersion}  /  npm ${npmVersion}`)

  output.stage(2, 'Check for updates')
  const updateResult = checkForLaunchUpdate({ update, development, sampleData, setupOnly, env, output, updateStep })
  const updated = updateResult?.status === 'updated' ? updateResult : null

  // Stages 3 to 5. Only build and bundle verification failures hold an update.
  const prepare = (first, locked) => {
    output.stage(3, 'Check and install dependencies')
    if (first) output.note('First launch may take a few minutes. Installation output follows.')
    const install = npm([locked ? 'ci' : 'install', '--no-audit', '--no-fund', '--strict-ssl=true'])
    if (install.error || install.status !== 0) return { message: 'Dependency installation failed. See the npm error above.', hold: false }
    output.done('Dependencies ready')

    output.stage(4, 'Verify Electron runtime')
    const electron = npm(['run', 'ensure:electron'])
    if (electron.error || electron.status !== 0) return { message: 'Electron runtime could not start. See the error above.', hold: false }
    // Ubuntu 23.10+ restricts the user namespaces Chromium's sandbox needs; repair it here, where sudo can prompt.
    if (platform === 'linux' && !linuxSandbox({ output, spawn, environment: env })) return sandboxFailure
    output.done('Electron ready')

    output.stage(5, development ? 'Build local MCP tools' : 'Build desktop app')
    const build = npm(['run', development ? 'build:mcp' : 'build'])
    if (build.error || build.status !== 0) {
      return { hold: true, message: development
        ? 'MCP tools could not build. See the error above.'
        : 'Budget Terminal could not build. See the error above. If an MCP bundle remains locked, close Budget Terminal and disconnect its MCP connection in Codex or other MCP clients, then run this launcher again.' }
    }
    if (!development) {
      output.note('Verifying desktop and mobile files and assets...')
      try { verifyBuild() } catch (error) { return { message: error.message, hold: true } }
    }
    output.done(development ? 'MCP tools built' : 'Desktop build verified')
    return null
  }
  let failure = prepare(true, Boolean(updateResult))
  // An update that cannot install or build must not stop the app opening: go back to the previous commit,
  // hold build failures and retry dependency failures later. Build the previous version before reopening.
  // The sandbox is a property of this computer, not of the update.
  if (failure && failure !== sandboxFailure && updated) {
    const reason = failure.hold ? 'did not build' : 'could not prepare its dependencies'
    output.warn(`Update ${short(updated.revision)} ${reason}. Returning to ${short(updated.previous)}.`)
    const args = ['--rollback', updated.revision, updated.previous]
    if (!failure.hold) args.push('--retry')
    const rolledBack = updateStep(args, env)
    if (rolledBack.status === 'rolled-back') {
      output.note(failure.hold ? 'Later launches skip this update until a newer one is published.' : 'A later launch can retry this update.')
      failure = prepare(false, true)
    } else {
      output.note(`Could not return to the previous version: ${rolledBack.reason || 'unknown error'}`)
    }
  }
  if (failure === sandboxFailure) return 1
  if (failure) {
    output.error(failure.message)
    return 1
  }
  if (development) output.note(`Vite ${viteVersion()} serves the desktop and phone UI with hot reload; its dev server URL prints below.`)

  if (setupOnly) {
    output.stage(6, 'Finish setup check')
    output.ready('SETUP COMPLETE')
    output.note('All checks passed. Run the launcher to open the desktop app.')
    log.log('')
    return 0
  }
  output.stage(6, mobile ? 'Open connected mobile window' : mobilePreview ? 'Open mobile preview' : development ? 'Open live development' : 'Open desktop app')
  output.ready('LAUNCH CHECKS PASSED')
  if (mobile) env.BUDGET_TERMINAL_OPEN_MOBILE = '1'
  if (detach && !development && !sampleData) {
    return openDetached(env, output).catch(error => {
      output.error(`Budget Terminal could not start: ${error.message}`)
      return 1
    })
  }
  output.note('Keep this terminal open while using Budget Terminal.')
  output.note(mobilePreview ? (development ? 'Live edits reload the phone UI automatically.' : 'F5 reloads the mobile UI. Relaunch after editing the source.')
    : development ? 'Live edits rebuild automatically. Close any existing app window first.' : 'F5 reloads the current page. Startup details are in Settings.')
  log.log('')
  let session
  let app
  try {
    if (sampleData) {
      session = require('./demo-session.cjs').createDemoSession(env)
      if (mobilePreview) session.env.BUDGET_TERMINAL_MOBILE_PREVIEW = '1'
      output.note('Demo edits are temporary. Each launch starts with the repository sample data.')
    }
    app = npm(['run', development ? 'dev' : 'preview', '--workspace', 'budget-terminal-desktop'], false, session?.env)
  } catch (error) {
    output.error(error.message)
    return 1
  } finally {
    try { session?.close() } catch { output.warn('The temporary demo profile could not be removed after exit.') }
  }
  if (app.error || app.status !== 0) {
    output.error('Budget Terminal stopped with an error. See the output above.')
    // Ubuntu 23.10+ restricts unprivileged user namespaces, which Chromium's sandbox needs.
    if (platform === 'linux') output.note('If the output mentions "No usable sandbox", run: npm run setup:linux-sandbox')
    return app.status || 1
  }
  output.done('Session ended')
  return 0
}

// Keep this reference identical to the Windows help in launch-windows.ps1: btd has 1:1 parity.
const commandHelp = `Budget Terminal command help

Usage
  btd [start|restart] [-Dev] [-Logs] [-Attached]
  btd mobile
  btd -Demo [-Dev] [-Logs]
  btd -MobilePreview [-Dev]
  btd update
  btd -Setup
  btd -RuntimeOnly
  btd --help

Commands
  start         Show startup checks and build output, then open the desktop app.
                You can close the terminal once the app has been launched.
                Running btd without a command also starts the app.
  restart       Close the app gracefully, wait for saves, rebuild and reopen it.
                If the app is already closed, start it.
  mobile        Save and close the running desktop, rebuild, then open the
                phone viewport with your workspace. No Tailscale setup.
                In an open desktop, use Settings > Labs > Mobile Access to
                open the viewport without rebuilding.
  update        Check for and apply source updates from the published main branch.
                Run btd restart afterward to build and use the update.
                start, restart and mobile apply updates before building.
                Set BUDGET_TERMINAL_SKIP_UPDATES=1 to turn that off.

Options
  -Dev          Run in development mode on the Vite dev server with hot reload,
                including the phone UI. Keep the terminal open.
  -Demo         Open a temporary workspace with sample data. Keep the terminal open.
  -MobilePreview Open the responsive phone UI with temporary sample data.
  -Logs         Open Settings diagnostics when the app opens.
  -Attached     Keep the app and its runtime output attached to this terminal.
                Keep the terminal open while the app runs.
  -Setup        Install dependencies, verify Electron, build the app and install
                the btd command without opening the app.
  -RuntimeOnly  Locate or install a supported Node.js runtime and print its path.
  --help, -Help Show this command reference.`

// Accept btd spellings (-Demo, -MobilePreview, restart, mobile) the same way on every platform.
// Unknown commands and options fail here so Linux matches Windows ValidateSet/param binding.
function parseCommandLine(argv) {
  const aliases = { mobilepreview: 'mobile-preview', runtimeonly: 'runtime-only', h: 'help', '?': 'help' }
  const commands = new Set(['start', 'restart', 'mobile', 'update'])
  const knownFlags = new Set(['--dev', '--logs', '--demo', '--mobile-preview', '--setup', '--runtime-only', '--attached', '--help', '--detach', '--mobile'])
  let command = 'start'
  const flags = new Set()
  const unknown = []
  for (const [index, arg] of argv.entries()) {
    const bare = !arg.startsWith('-')
    const name = arg.replace(/^-{1,2}/, '').toLowerCase()
    // Windows passes --mobile to request the connected window after its own shutdown step.
    if (index === 0 && (bare || name === 'update') && commands.has(name)) command = name
    else if (index === 0 && bare) unknown.push(arg)
    else {
      const flag = `--${aliases[name] || name}`
      if (knownFlags.has(flag)) flags.add(flag)
      else unknown.push(arg)
    }
  }
  if (command === 'mobile') flags.add('--mobile')
  return { command, flags, unknown }
}

function sleepSync(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)
}

function processEnvironment(pid, platform) {
  if (platform === 'linux') {
    try { return require('node:fs').readFileSync(`/proc/${pid}/environ`, 'latin1') } catch { return '' }
  }
  const result = spawnSync('ps', ['-E', '-ww', '-p', String(pid), '-o', 'command='], { encoding: 'utf8' })
  return result.status === 0 ? result.stdout : ''
}

// macOS and Linux counterpart of Stop-BudgetTerminal: ask this checkout's desktop to quit and wait for saves.
function stopRunningDesktop({ retryCommand = 'btd restart', platform = process.platform, log = console } = {}) {
  let electron
  try { electron = require('electron') } catch { return }
  const listing = spawnSync('ps', ['-axww', '-o', 'pid=,args='], { encoding: 'utf8' })
  if (listing.status !== 0) throw new Error(`Could not list running processes. Close Budget Terminal, then retry ${retryCommand}.`)
  const running = listing.stdout.split('\n').map(line => line.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean)
    .filter(([, , args]) => (args === electron || args.startsWith(`${electron} `)) && !/\s--type=/.test(args))
    // The background phone server hands off by itself when the new desktop starts, onto the build made here.
    .filter(([, , args]) => !/\s--background(\s|$)/.test(args))
    .map(([, pid]) => Number(pid))
    // Leave demo and phone-preview sessions alone, as Windows does.
    .filter(pid => !/BUDGET_TERMINAL_(DEMO_DIR|MOBILE_PREVIEW)=/.test(processEnvironment(pid, platform)))
  const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
  for (const pid of running) {
    if (!alive(pid)) continue
    log.log('Closing Budget Terminal and saving pending data...')
    try { process.kill(pid, 'SIGTERM') } catch { throw new Error(`Could not request a clean shutdown. Close Budget Terminal, then retry ${retryCommand}.`) }
    const deadline = Date.now() + 30_000
    while (alive(pid) && Date.now() < deadline) sleepSync(200)
    if (alive(pid)) throw new Error('Budget Terminal did not finish saving within 30 seconds. Restart stopped without forcing it closed. Check the app before trying again.')
    log.log('Budget Terminal closed. Preparing the latest desktop build...')
  }
}

function runCommandLine(argv) {
  const { command, flags, unknown } = parseCommandLine(argv)
  const has = flag => flags.has(flag)
  if (has('--help')) {
    console.log(commandHelp)
    return 0
  }
  const fail = message => { console.error(message); return 1 }
  if (unknown.length) return fail(`Unknown btd option: ${unknown[0]}. Run btd --help for commands.`)
  const launchOptions = ['--dev', '--logs', '--demo', '--mobile-preview', '--setup', '--runtime-only', '--attached']
  if (command === 'update') {
    if (flags.size) return fail('Update cannot be combined with launch options.')
    void require('./update.cjs').runUpdate()
    return undefined
  }
  if (has('--runtime-only')) {
    if (command !== 'start' || flags.size > 1) return fail('Run btd -RuntimeOnly by itself.')
    console.log(process.execPath)
    return 0
  }
  if (has('--demo') && (command !== 'start' || has('--setup'))) return fail('Demo is a launch mode. Run btd -Demo to open it.')
  if (has('--mobile-preview') && (command !== 'start' || has('--setup'))) return fail('Run btd -MobilePreview by itself or with -Dev to open the phone window.')
  if (command === 'mobile' && launchOptions.filter(flag => flag !== '--attached').some(has)) return fail('Run btd mobile to open the connected mobile window.')
  if (command === 'restart' && has('--setup')) return fail('Restart cannot be combined with setup or runtime-only options.')
  if (process.platform !== 'win32') {
    try {
      if (command === 'restart') stopRunningDesktop()
      if (command === 'mobile') stopRunningDesktop({ retryCommand: 'btd mobile' })
    } catch (error) {
      return fail(error.message)
    }
    // Like install-bt.ps1 on Windows, regular starts and setup keep the btd command current.
    if (process.platform === 'linux' && !has('--demo') && !has('--mobile-preview')) {
      try { require('./install-linux-launcher.cjs').installBtdCommand() } catch { /* the launch itself still proceeds */ }
    }
  }
  // Windows decides detaching in launch-windows.ps1 and passes --detach; elsewhere detach unless -Attached.
  const detach = has('--detach') || (process.platform !== 'win32' && !has('--attached'))
  // start, restart and mobile (and both double-click launchers, which run start) update before building.
  return launch({ development: has('--dev'), demo: has('--demo'), mobilePreview: has('--mobile-preview'), mobile: has('--mobile'), logs: has('--logs'), setupOnly: has('--setup'), detach, update: true })
}

if (require.main === module) {
  Promise.resolve(runCommandLine(process.argv.slice(2))).then(status => { if (status !== undefined) process.exitCode = status })
}

module.exports = { launch, detachedDesktopCommand, platformName, createLauncherOutput, parseCommandLine, commandHelp }
