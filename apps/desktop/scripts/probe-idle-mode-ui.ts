/**
 * End-to-end low-resource idle mode in the built app (docs/idle-mode.md), mobile first.
 *
 *   npm run build
 *   npm run probe:idle-mode-ui --workspace budget-terminal-desktop
 *
 * Launches the real app in a synthetic regular (non-demo) profile seeded with the demo
 * fixtures, with a saved one-minute idle timeout and the connected mobile window, which
 * uses the same authenticated Mobile Access server as a phone. Downloads, Codex and Claude
 * Code homes and all app data point at a temporary directory; the running install is never
 * touched. Then, without desktop input:
 * - the saved custom timeout loads at startup and the desktop UI goes idle;
 * - the idle page stops animations and its per-second clock;
 * - the phone reads and saves while idle, served on the same link without pairing or
 *   desktop input, and these routine requests do not count as activity;
 * - touching the phone counts as phone activity but leaves the desktop UI idle;
 * - real desktop input wakes the desktop UI at once on the same page and selections;
 * - turning idle mode off persists; SIGTERM still quits cleanly through the save drain.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const port = 9800 + Math.floor(Math.random() * 150)
const wait = (ms: number) => new Promise(resolveWait => setTimeout(resolveWait, ms))

class Cdp {
  private id = 0
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()
  private constructor(private socket: WebSocket) {
    socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data))
      const entry = message.id ? this.pending.get(message.id) : undefined
      if (!entry) return
      this.pending.delete(message.id)
      if (message.error) entry.reject(new Error(message.error.message))
      else entry.resolve(message.result)
    })
  }
  static async connect(url: string): Promise<Cdp> {
    const socket = new WebSocket(url)
    await new Promise((resolveOpen, reject) => { socket.addEventListener('open', resolveOpen); socket.addEventListener('error', reject) })
    return new Cdp(socket)
  }
  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = ++this.id
    this.socket.send(JSON.stringify({ id, method, params }))
    return new Promise((resolveSend, reject) => this.pending.set(id, { resolve: resolveSend, reject }))
  }
  async evaluate<T>(expression: string): Promise<T> {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value as T
  }
  close() { this.socket.close() }
}

async function target(match: (target: { type: string; url: string }) => boolean, label: string) {
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>
      const found = targets.find(entry => entry.type === 'page' && match(entry))
      if (found) return found
    } catch { /* The debugger endpoint opens shortly after launch. */ }
    await wait(500)
  }
  throw new Error(`The ${label} window did not open`)
}

interface Status { enabled: boolean; timeoutMinutes: number; desktopIdle: boolean; appIdle: boolean; lastMobileActivity: number; saved: boolean }

const { createDemoSession } = require('../../../scripts/demo-session.cjs') as { createDemoSession: (env: NodeJS.ProcessEnv) => { directory: string; env: NodeJS.ProcessEnv; close: () => void } }
const session = createDemoSession(process.env)
const env: NodeJS.ProcessEnv = { ...session.env, BUDGET_TERMINAL_OPEN_MOBILE: '1' }
// A regular profile: Mobile Access and the connected mobile window are unavailable in demos.
delete env.BUDGET_TERMINAL_DEMO_DIR
delete env.ELECTRON_RUN_AS_NODE
const profile = join(env.BUDGET_TERMINAL_DATA_DIR!, 'electron-profile')
const idleFile = join(profile, 'idle-mode.json')
const downloads = join(session.directory, 'downloads')
await mkdir(profile, { recursive: true })
await writeFile(idleFile, JSON.stringify({ enabled: true, timeoutMinutes: 1 }))
const entry = join(session.directory, 'idle-probe.cjs')
const quitMarker = join(session.directory, 'request-quit')
await writeFile(entry, `
  const { app } = require('electron')
  // Windows child.kill('SIGTERM') terminates immediately, bypassing Electron's save drain.
  if (process.platform === 'win32') {
    const timer = setInterval(() => {
      if (require('node:fs').existsSync(${JSON.stringify(quitMarker)})) {
        clearInterval(timer)
        app.quit()
      }
    }, 100)
    timer.unref()
  }
  app.setAppPath(${JSON.stringify(root)})
  // Regular profiles back up into Downloads; keep that inside the synthetic profile.
  app.setPath('downloads', ${JSON.stringify(downloads)})
  import(${JSON.stringify(pathToFileURL(join(root, 'out/main/main.js')).href)})
`)
const child = spawn(require('electron') as string, [entry, `--remote-debugging-port=${port}`], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false })
let output = ''
child.stdout.on('data', data => { output += data })
child.stderr.on('data', data => { output += data })
let exitCode: number | null | undefined
const exited = new Promise<void>(resolveExit => child.once('exit', code => { exitCode = code; resolveExit() }))
let desktop: Cdp | undefined
let phone: Cdp | undefined
try {
  desktop = await Cdp.connect((await target(entry => /renderer\/index\.html/.test(entry.url), 'desktop')).webSocketDebuggerUrl)
  const phoneTarget = await target(entry => /^http:\/\/127\.0\.0\.1:\d+\/$/.test(entry.url), 'connected mobile')
  phone = await Cdp.connect(phoneTarget.webSocketDebuggerUrl)
  const link = phoneTarget.url
  const status = () => desktop!.evaluate<Status>('window.api.idleModeStatus()')
  const initial = await status()
  assert.deepEqual([initial.enabled, initial.timeoutMinutes, initial.saved], [true, 1, true], 'Saved custom timeout loads at startup')
  const startedAt = Date.now()

  // ---------------------------------------------------- idle without input
  await phone.evaluate(`new Promise(resolve => { const ready = () => document.querySelector('.terminal-shell') ? resolve(true) : setTimeout(ready, 200); ready() })`)
  for (;;) {
    const current = await status()
    if (current.desktopIdle && current.appIdle) break
    assert(Date.now() - startedAt < 180_000, `Idle did not start: ${JSON.stringify(current)}`)
    await wait(1_000)
  }
  const idleAfter = Math.round((Date.now() - startedAt) / 1000)
  console.log(`ok - desktop UI and app idle ${idleAfter}s after launch with a saved one-minute timeout`)
  const page = await desktop.evaluate<string>('document.querySelector("[data-page-id]:not([hidden])")?.getAttribute("data-page-id") ?? ""')
  assert(await desktop.evaluate<boolean>('document.documentElement.hasAttribute("data-idle")'), 'Idle state reached the desktop page')
  assert.equal(await desktop.evaluate<number>('document.getAnimations().filter(animation => animation.playState === "running").length'), 0, 'No animation runs while idle')
  const clock = () => desktop!.evaluate<string>('document.querySelector(".terminal-clock")?.textContent ?? ""')
  const frozen = await clock()
  await wait(2_500)
  assert.equal(await clock(), frozen, 'The per-second clock stops while idle')
  console.log('ok - idle desktop page stops animations and its clock')

  // ------------------------------------------------- phone use while idle
  assert.equal(await phone.evaluate<string>('location.href'), link)
  const before = await phone.evaluate<boolean>('window.api.settings().then(result => result.data.time12h)')
  const saved = await phone.evaluate<{ freshness: string; value: boolean }>(
    `window.api.mutateSettings({ type: 'setTime12h', value: ${!before} }).then(result => ({ freshness: result.meta.freshness, value: result.data.time12h }))`)
  assert.equal(saved.value, !before, 'The phone saved a change while the computer was idle')
  assert.notEqual(saved.freshness, 'failed')
  assert.equal(await desktop.evaluate<boolean>('window.api.settings().then(result => result.data.time12h)'), !before, 'The save is on disk')
  const afterRequests = await status()
  assert.deepEqual([afterRequests.desktopIdle, afterRequests.appIdle], [true, true], 'Routine phone reads and saves are not activity')
  console.log('ok - phone read and save served on the same link while idle, without desktop input')

  await phone.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 40, y: 40 }] })
  await phone.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await phone.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 40, y: 40, button: 'left', clickCount: 1 })
  await phone.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 40, y: 40, button: 'left', clickCount: 1 })
  for (let attempt = 0; attempt < 20 && (await status()).appIdle; attempt++) await wait(250)
  const touched = await status()
  assert.equal(touched.appIdle, false, 'Phone input counts as activity')
  assert.equal(touched.desktopIdle, true, 'Phone input never wakes the desktop UI')
  assert.equal(await phone.evaluate<string>('location.href'), link, 'Same link, no re-pairing')
  assert(await desktop.evaluate<boolean>('document.documentElement.hasAttribute("data-idle")'))
  console.log('ok - phone input resumes phone-facing work only')

  // --------------------------------------------------------- desktop wake
  const wokeAt = Date.now()
  await desktop.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 400 })
  await desktop.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 610, y: 410 })
  for (let attempt = 0; attempt < 40 && (await status()).desktopIdle; attempt++) await wait(50)
  assert.equal((await status()).desktopIdle, false, 'Desktop input wakes the desktop UI')
  const wakeMs = Date.now() - wokeAt
  assert(!(await desktop.evaluate<boolean>('document.documentElement.hasAttribute("data-idle")')), 'The page resumed')
  assert.equal(await desktop.evaluate<string>('document.querySelector("[data-page-id]:not([hidden])")?.getAttribute("data-page-id") ?? ""'), page, 'Same page after wake')
  const resumed = await clock()
  await wait(2_200)
  assert.notEqual(await clock(), resumed, 'The clock ticks again')
  console.log(`ok - desktop input resumed the UI in ${wakeMs} ms on the same page`)

  // ------------------------------------------------------- disable, quit
  const off = await desktop.evaluate<Status>('window.api.configureIdleMode({ enabled: false })')
  assert.deepEqual([off.enabled, off.desktopIdle, off.appIdle], [false, false, false])
  assert.deepEqual(JSON.parse(await readFile(idleFile, 'utf8')), { enabled: false, timeoutMinutes: 1 }, 'Turning idle mode off persists')
  console.log('ok - turning idle mode off persists')
  desktop.close(); desktop = undefined
  phone.close(); phone = undefined
  if (process.platform === 'win32') await writeFile(quitMarker, 'quit')
  else child.kill('SIGTERM')
  await Promise.race([exited, wait(30_000)])
  assert.equal(exitCode, 0, 'Quit drains and exits cleanly')
  console.log('ok - quit still drains and exits cleanly')
  console.log('PASS: idle mode end to end with mobile access in a synthetic profile')
} catch (error) {
  console.error(output.split('\n').filter(line => !/MESA|dri_gbm/.test(line)).slice(-60).join('\n'))
  throw error
} finally {
  desktop?.close()
  phone?.close()
  if (exitCode === undefined) child.kill()
  await Promise.race([exited, wait(10_000)])
  await wait(500)
  try { session.close() } catch { console.warn('The temporary profile could not be removed.') }
}
