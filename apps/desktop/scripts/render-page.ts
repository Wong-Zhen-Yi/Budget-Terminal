/**
 * Render one page of the real built app at several window sizes, save screenshots and
 * report layout problems (page scroll, sideways overflow, clipped text, controls past
 * the window edge).
 *
 *   npm run render -- ipo
 *   npm run render -- ipo --sizes 1600x1000,1280x760,960x700
 *   npm run render -- portfolio --mobile             (phone preview window, phone sizes)
 *   npm run render -- charts --wait 40 --keep-going  (longer settle, never exit non-zero)
 *
 * It runs `out/` (run `npm run build` first) in a temporary copy of the demo profile
 * (fixtures/demo-user-data.json), so it never touches real data. Pages still load live
 * public market data, exactly as `btd -Demo` does. Screenshots and report.json are written
 * to apps/desktop/out/renders/. The real window is resized; CDP device emulation is not
 * used because the app sizes its own phone viewport from the window. The window opens on
 * screen while it runs (hidden windows do not paint), and the window manager may enforce a
 * minimum size; the report names each render by the requested size and records the viewport it actually got.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { TABS } from '../electron/shared/contract'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const repo = resolve(root, '../..')
const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const option = (name: string) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : undefined
}
const page = args.find((value, index) => !value.startsWith('--') && !['--sizes', '--wait'].includes(args[index - 1] ?? ''))
const mobile = flag('mobile')
const keepGoing = flag('keep-going')
const usage = 'Usage: npm run render -- <page-id> [--sizes 1600x1000,1280x760] [--mobile] [--wait 25] [--keep-going]'
const waitSeconds = Number(option('wait') ?? 25)
if (!Number.isFinite(waitSeconds) || waitSeconds < 0) {
  console.error(`Bad --wait "${option('wait')}". Give a number of seconds, e.g. --wait 40.`)
  console.error(usage)
  process.exit(2)
}
const sizes = (option('sizes') ?? (mobile ? '320x568,390x844,844x390' : '1600x1000,1280x760,960x700'))
  .split(',').map(size => {
    const [width, height] = size.split('x').map(Number)
    if (!width || !height) throw new Error(`Bad size "${size}". Use WIDTHxHEIGHT, e.g. 1280x760.`)
    return { width, height }
  })

const tab = TABS.find(entry => entry.id === page)
if (!tab) {
  console.error(usage)
  console.error(`Page ids: ${TABS.filter(entry => entry.implemented).map(entry => entry.id).join(', ')}`)
  process.exit(2)
}
if (!existsSync(join(root, 'out/main/main.js'))) {
  console.error('No build found. Run npm run build first.')
  process.exit(2)
}

const output = join(root, 'out/renders')
await mkdir(output, { recursive: true })
const { createDemoSession } = require(join(repo, 'scripts/demo-session.cjs')) as {
  createDemoSession: (environment: NodeJS.ProcessEnv) => { directory: string; env: NodeJS.ProcessEnv; close: () => void }
}
const session = createDemoSession(process.env)
const dataDir = session.env.BUDGET_TERMINAL_DATA_DIR!
const settingsFile = join(dataDir, 'settings.json')
const settings = JSON.parse(await readFile(settingsFile, 'utf8'))
settings.mainPage = tab.id
settings.hiddenTabs = (settings.hiddenTabs ?? []).filter((id: string) => id !== tab.id)
if (tab.lab) settings.enabledLabs = [...new Set([...(settings.enabledLabs ?? []), tab.lab])]
await writeFile(settingsFile, JSON.stringify(settings, null, 2))

const env: NodeJS.ProcessEnv = { ...session.env, ...(mobile ? { BUDGET_TERMINAL_MOBILE_PREVIEW: '1' } : {}) }
delete env.ELECTRON_RUN_AS_NODE
// The main-process inspector is the control channel: Electron's CDP cannot resize windows,
// and the window must be really resized for the app's own viewport logic to run.
const child = spawn(require('electron') as string, ['--inspect=0', root], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
let log = ''
const inspectorUrl = new Promise<string>(resolveUrl => {
  child.stderr.on('data', data => {
    log += data
    const match = /ws:\/\/127\.0\.0\.1:\d+\/[\w-]+/.exec(log)
    if (match) resolveUrl(match[0])
  })
})
child.stdout.on('data', data => { log += data })
const exited = new Promise<void>(resolveExit => child.once('exit', () => resolveExit()))

const sleep = (ms: number) => new Promise(resolveSleep => setTimeout(resolveSleep, ms))
async function until<T>(what: string, seconds: number, probe: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + seconds * 1000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`The app exited while waiting for ${what}.\n${log.slice(-3000)}`)
    const value = await probe().catch(() => undefined)
    if (value !== undefined) return value
    await sleep(250)
  }
  throw new Error(`Timed out waiting for ${what}.\n${log.slice(-3000)}`)
}

/** Evaluates expressions in Electron's main process through the Node inspector protocol. */
class MainProcess {
  private next = 1
  private pending = new Map<number, { resolve: (message: any) => void; reject: (error: Error) => void }>()
  private closed: Error | undefined
  private constructor(private socket: WebSocket) {
    socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data))
      const waiter = message.id ? this.pending.get(message.id) : undefined
      if (waiter) { this.pending.delete(message.id); waiter.resolve(message) }
    })
    // If the app exits or the socket drops, fail every call still waiting instead of hanging.
    const fail = (reason: string) => {
      this.closed ??= new Error(reason)
      for (const waiter of this.pending.values()) waiter.reject(this.closed)
      this.pending.clear()
    }
    socket.addEventListener('close', () => fail('The inspector connection closed (the app probably exited).'))
    socket.addEventListener('error', () => fail('The inspector connection failed.'))
  }
  static async connect(url: string): Promise<MainProcess> {
    const socket = new WebSocket(url)
    await new Promise((resolveOpen, reject) => {
      socket.addEventListener('open', resolveOpen, { once: true })
      socket.addEventListener('error', () => reject(new Error('Inspector connection failed')), { once: true })
    })
    return new MainProcess(socket)
  }
  async evaluate<T>(expression: string, seconds = 60): Promise<T> {
    if (this.closed) throw this.closed
    const id = this.next++
    const message = await new Promise<any>((resolveMessage, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`An inspector call got no answer within ${seconds}s.`))
      }, seconds * 1000)
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolveMessage(value) },
        reject: error => { clearTimeout(timer); reject(error) },
      })
      this.socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
    })
    if (message.error) throw new Error(message.error.message)
    if (message.result.exceptionDetails) throw new Error(message.result.exceptionDetails.exception?.description ?? message.result.exceptionDetails.text)
    return message.result.result.value as T
  }
  close() { this.socket.close() }
}
const ELECTRON = "process.getBuiltinModule('module').createRequire(process.cwd() + '/render.cjs')('electron')"
const WINDOW = `${ELECTRON}.BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && /^(file|https?):/.test(w.webContents.getURL()))`

/** Runs in the page. Reports what a person would see as broken, with a short selector path. */
const scan = String.raw`(() => {
  const path = element => {
    const parts = []
    for (let node = element; node && node !== document.body && parts.length < 4; node = node.parentElement) {
      let part = node.tagName.toLowerCase()
      if (node.id) { part += '#' + node.id; parts.unshift(part); break }
      const named = node.getAttribute('aria-label') || node.dataset.pageId
      if (named) part += '[' + named.slice(0, 40) + ']'
      else if (typeof node.className === 'string' && node.className.trim()) part += '.' + node.className.trim().split(/\s+/).slice(0, 2).join('.')
      parts.unshift(part)
    }
    return parts.join(' > ')
  }
  const visible = element => {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    // A closed <details> keeps laying out its body for measurement, but nothing in it is shown.
    const shut = element.parentElement?.closest('details:not([open])')
    return style.visibility !== 'hidden' && style.display !== 'none' && box.width > 0 && box.height > 0 && !(shut && !element.closest('summary'))
  }
  const clamped = style => style.textOverflow === 'ellipsis' || (style.webkitLineClamp && style.webkitLineClamp !== 'none')
  const issues = []
  const doc = document.documentElement
  if (doc.scrollHeight > innerHeight + 1) issues.push({ kind: 'page-scroll', detail: 'page scrolls vertically: ' + doc.scrollHeight + 'px of ' + innerHeight + 'px' })
  if (doc.scrollWidth > innerWidth + 1) issues.push({ kind: 'sideways-scroll', detail: 'page scrolls sideways: ' + doc.scrollWidth + 'px of ' + innerWidth + 'px' })
  const scrollers = new Set()
  for (const element of document.querySelectorAll('body *')) {
    if (!visible(element)) continue
    const style = getComputedStyle(element)
    if (/(auto|scroll)/.test(style.overflowX + style.overflowY)) scrollers.add(element)
    const box = element.getBoundingClientRect()
    const inScroller = () => { for (let node = element.parentElement; node; node = node.parentElement) if (scrollers.has(node)) return true; return false }
    const control = element.matches('button, input, select, textarea, a, [role=button], [role=tab]')
    const label = () => (element.textContent || element.getAttribute('aria-label') || element.getAttribute('placeholder') || '').trim().slice(0, 40)
    if (control && (box.right > innerWidth + 1 || box.left < -1) && !inScroller())
      issues.push({ kind: 'control-offscreen', detail: path(element) + ' "' + label() + '" spans ' + Math.round(box.left) + '..' + Math.round(box.right) + 'px' })
    // A control another element paints over (a field sliding across a button, say) cannot be tapped.
    // Only the part left visible by every clipping ancestor counts, so rows scrolled out of a list are skipped.
    // Chart and map marks overlap by design, and the chart library's logo sits under its own overlay.
    if (control && style.pointerEvents !== 'none' && !element.closest('svg, .leaflet-pane') && element.id !== 'tv-attr-logo') {
      let left = Math.max(box.left, 0), top = Math.max(box.top, 0), right = Math.min(box.right, innerWidth), bottom = Math.min(box.bottom, innerHeight)
      for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
        if (!/(hidden|clip|auto|scroll)/.test(getComputedStyle(node).overflowX + getComputedStyle(node).overflowY)) continue
        const clip = node.getBoundingClientRect()
        left = Math.max(left, clip.left); top = Math.max(top, clip.top); right = Math.min(right, clip.right); bottom = Math.min(bottom, clip.bottom)
      }
      if (right - left >= 8 && bottom - top >= 8) {
        const points = [[(left + right) / 2, (top + bottom) / 2], [left + 3, (top + bottom) / 2], [right - 3, (top + bottom) / 2]]
        const covers = points.map(([x, y]) => document.elementFromPoint(x, y)).filter(hit => hit && !element.contains(hit) && !hit.contains(element) && !hit.closest('label')?.contains(element))
        if (covers.length) issues.push({ kind: 'control-covered', detail: path(element) + ' "' + label() + '" is under ' + path(covers[0]) })
      }
    }
    const ownText = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())
    if (!ownText) continue
    // Screen-reader-only labels are intentionally 1×1 with overflow hidden.
    if (/(^| )(sr-only|agents-sr-only|crypto-sr-only)( |$)/.test(typeof element.className === 'string' ? element.className : '')) continue
    if (style.clipPath.includes('inset(50%)')) continue
    const clips = /(hidden|clip)/.test(style.overflowX)
    if (clips && element.scrollWidth > element.clientWidth + 1 && !clamped(style))
      issues.push({ kind: 'text-clipped', detail: path(element) + ' "' + element.textContent.trim().slice(0, 40) + '" needs ' + element.scrollWidth + 'px, has ' + element.clientWidth + 'px' })
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      // Content inside a scrolling area is reachable by scrolling, so the scroller is the boundary.
      if (scrollers.has(parent)) break
      // Map markers past the edge are reached by panning the map.
      if (parent.classList.contains('leaflet-container')) break
      const parentStyle = getComputedStyle(parent)
      if (!/(hidden|clip)/.test(parentStyle.overflowX + parentStyle.overflowY)) continue
      // Ellipsis truncation is intentional; a 1px sort chevron peeking past a header is not a layout bug.
      // A cell that clamps or ellipsizes its own content (an inline span inside a truncating cell) is intentional too.
      if (clamped(style) || clamped(parentStyle) || element.textContent.trim() === '▼') break
      const outer = parent.getBoundingClientRect()
      if (box.right > outer.right + 2 || box.bottom > outer.bottom + 2)
        issues.push({ kind: 'text-cut-by-container', detail: path(element) + ' "' + element.textContent.trim().slice(0, 40) + '" extends past ' + path(parent) })
      break
    }
  }
  // Collapse repeats (every cell of one column, say) into one line with a count.
  const groups = new Map()
  for (const issue of issues) {
    const key = issue.kind + ' ' + issue.detail.replace(/ "[^"]*"/, '').replace(/ (needs|spans) .*$/, '')
    const group = groups.get(key)
    if (group) group.count++
    else groups.set(key, { ...issue, count: 1 })
  }
  return [...groups.values()].slice(0, 40).map(({ count, ...issue }) => count > 1 ? { ...issue, detail: issue.detail + ' (+' + (count - 1) + ' similar)' } : issue)
})()`

const results: Array<{ size: string; viewport: string; screenshot: string; issues: Array<{ kind: string; detail: string }> }> = []
let failed = false
let main: MainProcess | undefined
try {
  main = await MainProcess.connect(await until('the inspector', 60, async () => Promise.race([inspectorUrl, sleep(200).then(() => undefined)])))
  const app = main
  await until('the app window', 60, async () => (await app.evaluate<boolean>(`Boolean(${WINDOW})`)) || undefined)
  const inPage = <T>(script: string) => app.evaluate<T>(`${WINDOW}.webContents.executeJavaScript(${JSON.stringify(script)})`)
  const pageSelector = mobile ? 'body' : `[data-page-id="${tab.id}"]`
  await until(`page "${tab.id}" to mount`, 60, async () =>
    (await inPage<boolean>(`(() => { const el = document.querySelector('${pageSelector}'); return Boolean(el && el.getBoundingClientRect().height > 0) })()`)) || undefined)
  // Let startup data arrive: settle once the page text stops changing, capped by --wait.
  let previous = ''
  let stable = 0
  const settleUntil = Date.now() + waitSeconds * 1000
  while (Date.now() < settleUntil && stable < 6) {
    const text = await inPage<string>(`document.querySelector('${pageSelector}')?.innerText ?? ''`)
    stable = text === previous ? stable + 1 : 0
    previous = text
    await sleep(500)
  }
  for (const { width, height } of sizes) {
    await app.evaluate(`(() => { const w = ${WINDOW}; if (w.isMaximized()) w.unmaximize(); w.setContentSize(${width}, ${height}) })()`)
    // Phones never hover: move the pointer out so a hover preview the window opened under it closes before the scan.
    await app.evaluate(`${WINDOW}.webContents.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })`).catch(() => undefined)
    await sleep(900)
    const [innerW, innerH] = await inPage<[number, number]>('[innerWidth, innerHeight]')
    if (innerW !== width || innerH !== height) console.log(`NOTE  asked for ${width}x${height}; the window manager or minimum window size gave ${innerW}x${innerH}`)
    const issues = await inPage<Array<{ kind: string; detail: string }>>(scan)
    const png = await app.evaluate<string>(`${WINDOW}.webContents.capturePage().then(image => image.toPNG().toString('base64'))`)
    // Name files by the requested size: a clamped window can give two requests the same viewport.
    const label = `${width}x${height}`
    const viewport = `${innerW}x${innerH}`
    const file = join(output, `${tab.id}${mobile ? '-mobile' : ''}-${label}.png`)
    await writeFile(file, Buffer.from(png, 'base64'))
    results.push({ size: label, viewport, screenshot: file, issues })
    if (issues.length) failed = true
    console.log(`${issues.length ? 'ISSUES' : 'OK'}  ${tab.id} ${label}${viewport === label ? '' : ` (viewport ${viewport})`}  ${file}`)
    for (const issue of issues) console.log(`  - ${issue.kind}: ${issue.detail}`)
  }
  await writeFile(join(output, 'report.json'), JSON.stringify({ page: tab.id, mobile, generatedAt: new Date().toISOString(), results }, null, 2) + '\n')
  console.log(`Report: ${join(output, 'report.json')}`)
  await app.evaluate(`setTimeout(() => ${ELECTRON}.app.exit(0), 50), true`).catch(() => undefined)
} catch (error) {
  failed = true
  console.error(error instanceof Error ? error.message : error)
} finally {
  main?.close()
  if (child.exitCode === null) {
    const timer = setTimeout(() => child.kill(), 5000)
    await exited
    clearTimeout(timer)
  }
  try { session.close() } catch { console.warn(`Could not remove the temporary demo profile at ${session.directory}`) }
}
process.exitCode = failed && !keepGoing ? 1 : 0
