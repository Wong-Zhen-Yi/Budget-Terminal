#!/usr/bin/env node
/**
 * One command to check a change before committing it.
 *
 *   npm run verify                 typecheck + the page registry + offline probes for the files you changed
 *   npm run verify -- --ui         also build and run the matching Electron *-ui probes
 *   npm run verify -- --base main  compare against a ref instead of the working tree vs HEAD
 *   npm run verify -- --all        every offline probe and a build, whatever changed (what CI runs)
 *   npm run verify -- --list       print the plan without running it
 *   npm run verify -- ipo charts   add probes by name (probe-<name>.ts)
 *
 * Probes are chosen from the changed paths: a file named IpoPage.tsx, ipoQueries.ts or
 * shared/ipo.ts selects probe-ipo.ts (and probe-ipo-ui.ts with --ui); shared plumbing such as
 * prefetch.ts, contract.ts, launchers and MCP selects its own probes (see RULES). Each probe
 * runs with --offline in its own temporary APPDATA/LOCALAPPDATA/BUDGET_TERMINAL_DATA_DIR, so
 * nothing touches real data. Exit code is non-zero if anything fails.
 */
const { spawn, spawnSync } = require('node:child_process')
const { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { basename, dirname, join, resolve } = require('node:path')

const repo = resolve(__dirname, '..')
const desktop = join(repo, 'apps/desktop')
const probeDir = join(desktop, 'scripts')
const args = process.argv.slice(2)
const has = name => args.includes(`--${name}`)
const valueOf = name => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : undefined }
const ui = has('ui')
const all = has('all')
const listOnly = has('list')
const base = valueOf('base')
const named = args.filter((value, index) => !value.startsWith('--') && args[index - 1] !== '--base')

const probes = new Set(readdirSync(probeDir).filter(file => /^probe-.+\.ts$/.test(file)).map(file => file.slice(6, -3)))
/** Needs `npm run build` first: Electron UI probes and anything that reads the built app in out/. */
const needsBuild = new Map()
const isUi = name => {
  if (name.endsWith('-ui') || ['navigation', 'security', 'mac-relaunch'].includes(name)) return true
  if (!needsBuild.has(name)) needsBuild.set(name, /out\/(main|renderer|mcp)\b|'out', '(main|renderer)'/.test(readFileSync(join(probeDir, `probe-${name}.ts`), 'utf8')))
  return needsBuild.get(name)
}
/** Reads the built app in out/ but never opens Electron, so it also runs where there is no display. (probe:mcp covers mcp.) */
const isHeadlessBuild = name => name === 'mobile'
/** Offline probes that open Electron. A CI runner has no display, so `--all` leaves these to a desktop machine. */
const startsElectron = name => ['auth-acceptance', 'browser', 'cloud-session', 'controller', 'hood-electron', 'notifications-native', 'renderer-startup'].includes(name)
const hasDisplay = process.platform !== 'linux' || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
/** Never picked automatically: live-only probes, the maintenance runners and long benchmarks. */
const manualOnly = name => name.endsWith('-live') || name.startsWith('maintenance') || name === 'cpu-idle'

/** Path pattern → probes (desktop probe names) or root npm scripts (prefixed with npm:). */
const RULES = [
  [/^launchers\/|^scripts\/(launch|install|ensure-electron|runtime|linux-sandbox|update|bootstrap|dev\.cjs|demo-session|verify-desktop-build)|^package(-lock)?\.json$/, ['npm:probe:launcher']],
  [/^apps\/desktop\/(mcp\/|electron\/mcp\/)|^plugins\/|electron\/shared\/(contract|operationCatalog|createApi)\.ts$|electron\/(ipc\/serviceHandlers|services\/dispatcher|services\/mobileRoutes)\.ts$|src\/api\/client\.ts$/, ['operations', 'npm:build:mcp', 'npm:probe:mcp']],
  [/electron\/shared\/(contracts\/|contract\.ts|operationCatalog\.ts)|electron\/services\/(savedDataEvents|serviceEvents|dispatcher)\.ts$/, ['contracts']],
  [/agents|^scripts\/check-private-agent-data|\.githooks\//i, ['npm:probe:agent-privacy']],
  [/src\/api\//, ['reads']],
  [/src\/api\/(prefetch|reads|useRead|startupInputs|warmQueue|startupScheduler|queryPersistence|queries|progressiveQuery|snapshotResult)\.ts$|src\/App\.tsx$|electron\/shared\/navigation\.ts$|src\/stores\/dataHealth/, ['loading', 'readiness-ui', 'navigation']],
  [/src\/components\/chrome\//, ['navigation']],
  [/electron\/services\/(appUpdates|packagedUpdates)|electron\/shared\/appUpdate|electron\/buildInfo|electron\.vite\.config|^scripts\/update/, ['app-updates']],
  [/src\/components\/settings\/|src\/pages\/SettingsPage/, ['settings', 'settings-ui']],
  [/src\/mobile\//, ['mobile-access']],
  [/electron\/(main|services\/(mobileHost|mobileHttp|mobileDirect|telegramHost|launchOnStartup|linuxAutostart|linuxBackgroundService))\.ts$|electron\/shared\/backgroundMode\.ts$|^scripts\/launch(\.cjs|-windows\.ps1)$/, ['background-mode', 'background-mode-ui', 'launch-on-startup']],
  // Low-resource idle mode touches the shell, mobile host, quote stream and startup scheduler.
  [/[iI]dleMode|electron\/services\/mobile(Http|Host|Routes)\.ts$|src\/mobile\/(client|main)\.ts$|src\/api\/startupScheduler\.ts$|electron\/ipc\/handlers\.ts$|electron\/main\.ts$|electron\/services\/cloudSyncHost\.ts$/, ['idle-mode', 'idle-mode-ui']],
  [/electron\/services\/(finnhub|yahoo\/(quotes|chart|chartsPage|stocks|series)\.ts|hyperliquid|market\/|crypto)/, ['finnhub', 'hyperliquid-equities', 'stocks', 'charts', 'crypto']],
  [/electron\/(services|ipc)\//, ['market-data']],
  [/electron\/(headless\/|services\/(core|localHttp|operationRequests|dispatcher|dataSession)\.ts|shared\/(contracts\/|operationCatalog\.ts))/, ['headless']],
  [/electron\/services\/(ollamaClient|localAgentSetup)\.ts$/, ['cli-agents', 'local-agent-setup']],
  [/electron\/services\/(grokClient|cliAgentClient|claudeCodeClient|codexClient)\.ts$/, ['cli-agents']],
  [/electron\/services\/(portfolioStore|settingsStore|cardsStore|articlesStore|dataSession|mcpContext|ownerOnlyFile)\.ts$|electron\/shared\/canonical\.ts$/, ['store', 'articles', 'backup', 'cloud-sync']],
  [/electron\/services\/(cloudSync\w*|automaticBackup)\.ts$|electron\/shared\/(cloudSnapshot|cloudSync)\.ts$/, ['cloud-sync', 'backup', 'store']],
]
/** Words too generic to name a probe. */
const STOP = new Set(['index', 'types', 'type', 'utils', 'util', 'main', 'app', 'page', 'pages', 'shared', 'client', 'queries', 'query', 'api',
  'components', 'component', 'src', 'electron', 'services', 'service', 'lib', 'stores', 'store', 'styles', 'style', 'theme', 'scripts', 'desktop',
  'apps', 'docs', 'fixtures', 'use', 'panel', 'table', 'chart', 'charts-workstation', 'mobile', 'portrait', 'layout', 'ui', 'contract', 'chrome', 'probe'])

function git(...gitArgs) {
  const result = spawnSync('git', gitArgs, { cwd: repo, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`git ${gitArgs.join(' ')} failed: ${result.stderr}`)
  return result.stdout.split('\n').map(line => line.trim()).filter(Boolean)
}
/**
 * Files that must never be tracked, whatever .gitignore says: installed dependencies, and
 * links to a path that exists on one computer only. One committed node_modules link broke
 * every fresh worktree and source update.
 */
function trackedFileProblems() {
  const problems = []
  for (const entry of git('ls-files', '--stage')) {
    const [details, file] = entry.split('\t')
    if (file.split('/').includes('node_modules')) problems.push(`${file} is installed dependencies; run: git rm -r --cached ${file}`)
    else if (details.startsWith('120000 ') && /^([/\\~]|[A-Za-z]:)/.test(git('cat-file', 'blob', details.split(' ')[1]).join(''))) {
      problems.push(`${file} links to an absolute path on one computer`)
    }
  }
  return problems
}

const changed = [...new Set([
  ...git('diff', '--name-only', base ?? 'HEAD'),
  ...(base ? [] : git('ls-files', '--others', '--exclude-standard')),
])]

/** IpoPage.tsx → ipo; institutionQueries.ts → institution(s); probe-memory-ui.ts → memory-ui. */
function tokensFor(file) {
  const name = basename(file).replace(/\.(tsx?|cjs|mjs|js|css|json|html)$/, '')
  if (name.startsWith('probe-')) return [name.slice(6)]
  const words = name.replace(/(Page|Queries|Query|Panel|Store|Workspace|Section|View)$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().split(/[-_.]/).filter(Boolean)
  const tokens = [words.join('-'), words[0]]
  const folder = basename(file.slice(0, -basename(file).length - 1))
  if (folder && !STOP.has(folder.toLowerCase())) tokens.push(folder.toLowerCase())
  return [...new Set(tokens)].filter(token => token.length >= 3 && !STOP.has(token))
}

const selected = new Set(['page-registry'])
const scripts = new Set()
const reasons = new Map()
const skipped = []
const add = (name, why) => {
  if (name.startsWith('npm:')) { scripts.add(name.slice(4)); if (!reasons.has(name)) reasons.set(name, why); return }
  if (!probes.has(name) || manualOnly(name)) return
  if (isUi(name) && !ui && !(all && isHeadlessBuild(name))) return
  selected.add(name)
  if (!reasons.has(name)) reasons.set(name, why)
}
for (const file of changed) {
  for (const [pattern, targets] of RULES) if (pattern.test(file)) for (const target of targets) add(target, file)
  if (!/^apps\/desktop\/(src|electron|scripts|mcp)\//.test(file)) continue
  for (const token of tokensFor(file)) {
    for (const probe of probes) {
      const stem = probe.replace(/-ui$/, '')
      if (probe === token || stem === token || stem === `${token}s` || `${stem}s` === token) add(probe, file)
    }
  }
}
if (all) {
  for (const name of probes) {
    if (!isUi(name) && !hasDisplay && startsElectron(name)) skipped.push(name)
    else add(name, 'all')
  }
  for (const name of ['probe:launcher', 'probe:agent-privacy', 'probe:mcp']) add(`npm:${name}`, 'all')
}
for (const name of named) {
  if (!probes.has(name)) { console.error(`No probe named "${name}" (apps/desktop/scripts/probe-${name}.ts).`); process.exit(2) }
  selected.add(name); reasons.set(name, 'requested')
}

const offline = [...selected].filter(name => !isUi(name)).sort()
const electron = [...selected].filter(isUi).sort()
const build = all || electron.length > 0
console.log(`Changed files: ${changed.length}${base ? ` (vs ${base})` : ' (working tree vs HEAD, plus untracked)'}`)
console.log('Plan:')
console.log('  tracked files')
console.log('  typecheck')
for (const script of scripts) console.log(`  npm run ${script}   ← ${reasons.get(`npm:${script}`)}`)
for (const name of offline) console.log(`  probe-${name} --offline   ← ${reasons.get(name) ?? 'always'}`)
if (build) console.log(`  build${electron.length ? `, then: ${electron.map(name => `probe-${name}`).join(', ')}` : ''}`)
if (skipped.length) console.log(`  (no display, so not run: ${skipped.map(name => `probe-${name}`).join(', ')})`)
if (!ui && !all) console.log('  (add --ui to also build and run the Electron UI probes for these areas)')
if (listOnly) process.exit(0)

const scratch = mkdtempSync(join(tmpdir(), 'budget-verify-'))
const results = []
function run(label, command, commandArgs, options = {}) {
  return new Promise(resolveRun => {
    const started = Date.now()
    const timeout = options.timeout ?? 120_000
    // Only the Windows npm fallback uses cmd.exe with a fixed npm command.
    const child = spawn(command, commandArgs, { cwd: options.cwd ?? repo, env: options.env ?? process.env, windowsHide: true })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const timer = setTimeout(() => { output += `\nTimed out after ${timeout / 1000}s`; killTree(child) }, timeout)
    child.on('error', error => { output += String(error) })
    child.on('close', code => {
      clearTimeout(timer)
      const ok = code === 0
      results.push({ label, ok, seconds: (Date.now() - started) / 1000, output })
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${label} (${((Date.now() - started) / 1000).toFixed(1)}s)`)
      if (!ok) console.log(output.split('\n').filter(line => !/MESA-LOADER|dri_gbm/.test(line)).slice(-25).join('\n').replace(/^/gm, '      '))
      resolveRun(ok)
    })
  })
}
function isolated(name) {
  const directory = join(scratch, name)
  const env = { ...process.env, APPDATA: join(directory, 'roaming'), LOCALAPPDATA: join(directory, 'local'),
    BUDGET_TERMINAL_DATA_DIR: join(directory, 'roaming', 'BudgetTerminalElectron') }
  delete env.ELECTRON_RUN_AS_NODE
  return env
}
/** Ends a timed-out step and everything it started (tsx's node child, Electron) on both platforms. */
function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true })
  else child.kill()
}
// Prefer npm's JS entry point. A standalone Windows launch can still use the npm shim on PATH.
const npmCli = [process.env.npm_execpath, join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')]
  .find(file => file && /npm-cli\.js$/.test(file) && existsSync(file))
function npmRun(script) {
  if (npmCli) return [process.execPath, [npmCli, 'run', script]]
  if (process.platform === 'win32') return [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm run ${script}`]]
  return ['npm', ['run', script]]
}
const tsxCli = join(repo, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const tsxRun = (file, ...rest) => [process.execPath, [tsxCli, file, ...rest]]

;(async () => {
  try {
    const problems = trackedFileProblems()
    results.push({ label: 'tracked files', ok: !problems.length, seconds: 0, output: problems.join('\n') })
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  tracked files`)
    for (const problem of problems) console.log(`      ${problem}`)
    await run('typecheck', ...npmRun('typecheck'))
    // The build regenerates the MCP schemas, so check the committed ones first.
    if (scripts.has('probe:mcp')) await run('MCP schemas are current', ...tsxRun(join(desktop, 'mcp/generate-schemas.ts'), '--check'), { cwd: desktop })
    const built = build ? await run('build', ...npmRun('build'), { timeout: 300_000 }) : false
    if (!build && scripts.has('probe:mcp')) await run('build:mcp', ...npmRun('build:mcp'))
    for (const script of scripts) await run(`npm run ${script}`, ...npmRun(script), { timeout: 300_000 })
    // Offline probes are independent; run a few at a time.
    const queue = [...offline]
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const name = queue.shift()
        await run(`probe-${name}`, ...tsxRun(join(probeDir, `probe-${name}.ts`), '--offline'), { cwd: desktop, env: isolated(name) })
      }
    }))
    if (built) {
      for (const name of electron) await run(`probe-${name}`, ...tsxRun(join(probeDir, `probe-${name}.ts`), '--offline'), { cwd: desktop, env: isolated(name), timeout: 300_000 })
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  const failed = results.filter(result => !result.ok)
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed.`)
  if (!existsSync(join(desktop, 'out/main/main.js')) && !ui) console.log('Note: no desktop build yet; UI probes and npm run render need npm run build.')
  process.exitCode = failed.length ? 1 : 0
})()
