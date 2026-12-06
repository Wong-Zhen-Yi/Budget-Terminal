/**
 * Background server lifecycle in the built app (run `npm run build` first). Linux only: it writes
 * the sign-in entry in a scratch XDG_CONFIG_HOME, while on Windows that entry lives in the real
 * registry. Uses a scratch profile and ports 14487/14488, so a running install is never touched.
 *
 *   npm run probe:background-mode-ui --workspace budget-terminal-desktop
 *
 * Checks: the sign-in start listens with no renderer and loads no services until a phone calls;
 * unauthenticated requests are refused; opening the desktop hands off; closing the window returns
 * to the background; a second sign-in start is ignored; SIGTERM stays a quit; with Mobile Access
 * off the sign-in start exits by itself. An authorised phone call needs a real Tailscale route
 * and is checked by hand (docs/mobile-access.md, "Start only the phone server at sign-in").
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { autostartFile, setAutostart } from '../electron/services/linuxAutostart.js'

if (process.platform !== 'linux') {
  console.log('background mode UI probe skipped: it runs on Linux, where the sign-in entry can live in a scratch profile')
  process.exit(0)
}

const appDir = resolve(import.meta.dirname, '..')
const electron = createRequire(import.meta.url)('electron') as unknown as string
assert.ok(existsSync(join(appDir, 'out', 'main', 'main.js')), 'Run npm run build first.')
const scratch = mkdtempSync(join(tmpdir(), 'bt-background-'))
const HTTP_PORT = 14487
const DEBUG_PORT = 14489
const env: NodeJS.ProcessEnv = {
  ...process.env,
  APPDATA: join(scratch, 'roaming'), LOCALAPPDATA: join(scratch, 'local'), BUDGET_TERMINAL_DATA_DIR: join(scratch, 'data'),
  XDG_CONFIG_HOME: join(scratch, 'config'), XDG_STATE_HOME: join(scratch, 'state'),
  BUDGET_TERMINAL_MOBILE_PORT: String(HTTP_PORT), BUDGET_TERMINAL_MOBILE_DIRECT_PORT: String(HTTP_PORT + 1),
}
for (const name of ['BUDGET_TERMINAL_DEMO_DIR', 'BUDGET_TERMINAL_MOBILE_PREVIEW', 'BUDGET_TERMINAL_OPEN_MOBILE', 'ELECTRON_RENDERER_URL']) delete env[name]
const profile = join(scratch, 'data', 'electron-profile')
const mobileSetting = join(profile, 'mobile-access.json')
mkdirSync(profile, { recursive: true })
writeFileSync(mobileSetting, '{"enabled":true}\n')
setAutostart(autostartFile(env), true, 'Budget Terminal', {
  path: electron, args: [appDir, '--background'], icon: join(appDir, 'resources', 'budget-terminal-icon.png'),
})

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
const children: ChildProcess[] = []
function start(...args: string[]) {
  const child = spawn(electron, [appDir, ...args], { env, stdio: 'ignore' })
  children.push(child)
  return child
}
/** Main processes of this build, by mode. Chromium helpers carry --type=. */
function mains() {
  const listing = spawnSync('ps', ['-axww', '-o', 'pid=,args='], { encoding: 'utf8' }).stdout
  return listing.split('\n').map(line => line.trim().match(/^(\d+)\s+(.*)$/)).filter(match => match !== null)
    .filter(([, , args]) => args.startsWith(`${electron} `) && args.includes(appDir) && !/\s--type=/.test(args))
    .map(([, pid, args]) => ({ pid: Number(pid), background: /\s--background(\s|$)/.test(args) }))
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
async function until<T>(read: () => T | undefined | false | Promise<T | undefined | false>, what: string, timeout = 45_000): Promise<T> {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await sleep(250)
  }
}
const listening = () => new Promise<boolean>(done => {
  const socket = connect(HTTP_PORT, '127.0.0.1', () => { socket.destroy(); done(true) })
  socket.once('error', () => done(false))
})
async function server(background: boolean) {
  const found = await until(() => mains().find(main => main.background === background), background ? 'the background server' : 'the desktop')
  await until(listening, 'the Mobile Access listener')
  return found.pid
}
/** A renderer descended from this app's main process. Other Electron probes may run alongside. */
async function anyRenderer() {
  const roots = new Set(mains().map(main => main.pid))
  const listing = spawnSync('ps', ['-axww', '-o', 'pid=,ppid=,args='], { encoding: 'utf8' }).stdout
  const rows = listing.split('\n').map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(match => match !== null)
  const parent = new Map(rows.map(([, pid, ppid]) => [Number(pid), Number(ppid)]))
  const ours = (pid: number) => {
    for (let at: number | undefined = pid, depth = 0; at && depth < 8; at = parent.get(at), depth++) if (roots.has(at)) return true
    return false
  }
  return rows.some(([, pid, , args]) => args.includes('--type=renderer') && ours(Number(pid)))
}

try {
  // 1. Sign-in start: listener only.
  start('--background', `--remote-debugging-port=${DEBUG_PORT}`)
  const first = await server(true)
  await sleep(2_000)
  assert.equal(await anyRenderer(), false, 'the background server must start no renderer process')
  assert.equal(existsSync(join(scratch, 'local', 'BudgetTerminalElectron')), false, 'services must not load before a phone calls')
  assert.equal(existsSync(join(scratch, 'data', '.mcp', 'runtime.json')), false, 'background server must not start the external MCP bridge')
  const refused = await fetch(`http://127.0.0.1:${HTTP_PORT}/`)
  assert.equal(refused.status, 403, 'a request without a same-account Tailscale identity must be refused')
  const call = await fetch(`http://127.0.0.1:${HTTP_PORT}/api/call/dashboard:portfolio`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[]' })
  assert.equal(call.status, 403, 'an unauthenticated service call must be refused')
  assert.equal(existsSync(join(scratch, 'local', 'BudgetTerminalElectron')), false, 'a refused call must not load services')
  console.log('ok  sign-in start listens with no renderer and no services loaded')

  // 2. Opening Budget Terminal hands off to a desktop process on the build on disk.
  const launch = start()
  await new Promise(done => launch.once('exit', done))
  await until(() => !alive(first), 'the background server to hand off')
  const desktop = await server(false)
  await until(() => anyRenderer(), 'the desktop window')
  console.log('ok  opening Budget Terminal hands off to the desktop')

  // 3. Closing the window the way the title-bar button does returns to the background.
  const page = await until(async () => {
    try {
      const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json() as { type: string; url: string; webSocketDebuggerUrl: string }[]
      return list.find(target => target.type === 'page' && target.url.endsWith('index.html'))
    } catch { return undefined }
  }, 'the desktop page')
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise(done => socket.addEventListener('open', done))
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'setTimeout(() => window.close(), 50); true' } }))
  await new Promise(done => socket.addEventListener('message', done))
  socket.close()
  const closing = Date.now()
  // The close drains saves and the startup preload's cache writes; verify runs other Electron probes alongside.
  await until(() => !alive(desktop), 'the desktop to close', 120_000)
  const second = await server(true)
  await sleep(2_000)
  assert.equal(await anyRenderer(), false, 'the returned background server must have no renderer')
  console.log(`ok  closing the window returns to the background server (${((Date.now() - closing) / 1000).toFixed(1)}s)`)

  // 4. Another sign-in start is ignored.
  const repeat = start('--background')
  await new Promise(done => repeat.once('exit', done))
  assert.deepEqual(mains().map(main => main.pid), [second], 'a second sign-in start must leave the one server running')
  console.log('ok  a second sign-in start is ignored')

  // 5. SIGTERM stops the server for good.
  process.kill(second, 'SIGTERM')
  await until(() => !alive(second), 'the background server to stop')
  await sleep(3_000)
  assert.equal(mains().length, 0, 'SIGTERM must not relaunch anything')
  console.log('ok  SIGTERM stops the background server')

  // 6. SIGTERM on the desktop (btd restart, signing out) stays a quit even with the sign-in entry on.
  start()
  const quitting = await server(false)
  await until(() => anyRenderer(), 'the desktop window')
  await sleep(4_000)
  process.kill(quitting, 'SIGTERM')
  await until(() => !alive(quitting), 'the desktop to quit', 60_000)
  await sleep(3_000)
  assert.equal(mains().length, 0, 'a quit must not come back as the background server')
  console.log('ok  SIGTERM on the desktop stays a quit')

  // 7. With Mobile Access and Telegram receiving both off there is nothing to serve.
  renameSync(mobileSetting, `${mobileSetting}.off`)
  const idle = start('--background')
  const code = await new Promise(done => idle.once('exit', done))
  assert.equal(code, 0, 'the idle sign-in start must exit cleanly')
  assert.equal(mains().length, 0, 'nothing may keep running with Mobile Access and Telegram off')
  console.log('ok  with Mobile Access and Telegram off the sign-in start exits')
  console.log('background mode UI probe passed')
} finally {
  for (const main of mains()) try { process.kill(main.pid, 'SIGKILL') } catch { /* already gone */ }
  for (const child of children) if (child.exitCode === null) child.kill('SIGKILL')
  rmSync(scratch, { recursive: true, force: true })
}
