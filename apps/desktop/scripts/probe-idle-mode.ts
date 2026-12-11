/**
 * Offline checks for low-resource idle mode (docs/idle-mode.md):
 * settings defaults, validation and persistence in a temporary profile; default, custom and
 * disabled timeouts; sleep/wake; desktop versus phone activity; the coalesced quote buffer;
 * paused startup maintenance that never blocks initial loads or unhealthy retries; renderer
 * focus gating and input reporting; and Mobile Access through idle on the same link.
 *
 *   npm run probe:idle-mode --workspace budget-terminal-desktop
 */
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const directory = await mkdtemp(join(tmpdir(), 'budget-terminal-idle-'))
process.env.APPDATA = join(directory, 'roaming')
process.env.LOCALAPPDATA = join(directory, 'local')
process.env.BUDGET_TERMINAL_DATA_DIR = join(directory, 'roaming', 'BudgetTerminalElectron')

const {
  IDLE_MODE_DEFAULTS, createIdleController, createIdleUpdateBuffer, idleSettingsChange, normalizeIdleSettings, parseIdleTimeout,
} = await import('../electron/shared/idleMode.js')
const idleHost = await import('../electron/services/idleMode.js')
// TanStack disables interval refetches when there is no window; give it a minimal one.
;(globalThis as { window?: unknown }).window ??= globalThis
const { createStartupScheduler } = await import('../src/api/startupScheduler.js')
const { QueryClient, QueryObserver, focusManager } = await import('@tanstack/react-query')
const renderer = await import('../src/api/idleMode.js')
const { startMobileActivity, MOBILE_ACTIVITY_REPORT_MS } = await import('../src/mobile/client.js')
const { createMobileHttp } = await import('../electron/services/mobileHttp.js')
const { createMobileRoutes } = await import('../electron/services/mobileRoutes.js')
type IdleModeStatus = import('../electron/shared/idleMode.js').IdleModeStatus

const MINUTE = 60_000
const pass = (name: string) => console.log(`ok - ${name}`)

/** A clock and timer queue the controller can be driven with, including time that passes asleep. */
function fakeTime(start = 1_700_000_000_000) {
  let time = start
  let id = 0
  const timers = new Map<number, { at: number; run: () => void }>()
  return {
    now: () => time,
    setTimer: (run: () => void, ms: number) => { timers.set(++id, { at: time + ms, run }); return id },
    clearTimer: (timer: unknown) => { timers.delete(timer as number) },
    /** Advance while awake: due timers fire in order. */
    advance(ms: number) {
      const end = time + ms
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        time = due[1].at
        due[1].run()
      }
      time = end
    },
    /** Sleep: the wall clock jumps and no timer fires until something re-checks. */
    sleep(ms: number) { time += ms },
    pending: () => timers.size,
  }
}

try {
  // ------------------------------------------------------------- settings
  assert.deepEqual(normalizeIdleSettings(undefined), { enabled: true, timeoutMinutes: 5 })
  assert.deepEqual(IDLE_MODE_DEFAULTS, { enabled: true, timeoutMinutes: 5 })
  assert.deepEqual(normalizeIdleSettings({ enabled: false, timeoutMinutes: 12 }), { enabled: false, timeoutMinutes: 12 })
  assert.deepEqual(normalizeIdleSettings({ enabled: 'yes', timeoutMinutes: 0 }), { enabled: true, timeoutMinutes: 5 }, 'Malformed saved fields fall back to defaults')
  assert.equal(parseIdleTimeout('15'), 15)
  for (const bad of [0, 1441, 2.5, -1, '', 'ten', null, Number.NaN]) assert.equal(parseIdleTimeout(bad), undefined, `rejects ${String(bad)}`)
  assert.throws(() => idleSettingsChange(IDLE_MODE_DEFAULTS, { timeoutMinutes: 0 }), /whole minutes/)
  assert.throws(() => idleSettingsChange(IDLE_MODE_DEFAULTS, { enabled: 'off' }), /idle mode is on/)
  assert.throws(() => idleSettingsChange(IDLE_MODE_DEFAULTS, null), /idle mode settings/)
  assert.deepEqual(idleSettingsChange(IDLE_MODE_DEFAULTS, { timeoutMinutes: 30 }), { enabled: true, timeoutMinutes: 30 })
  pass('settings defaults and validation')

  // ------------------------------------------------------- default timeout
  {
    const clock = fakeTime()
    const changes: IdleModeStatus[] = []
    const idle = createIdleController({ ...clock, onChange: status => changes.push(status) })
    assert.equal(idle.status().desktopIdle, false)
    clock.advance(5 * MINUTE - 1_000)
    assert.equal(idle.status().desktopIdle, false, 'Not idle before five minutes')
    clock.advance(1_000)
    assert.equal(idle.status().desktopIdle, true, 'Desktop idle at five minutes by default')
    assert.equal(idle.status().appIdle, true, 'No phone activity: the app is idle too')
    assert.equal(changes.length, 1)
    assert.equal(clock.pending(), 0, 'An idle app arms no timers of its own')
    idle.noteActivity('desktop')
    assert.equal(idle.status().desktopIdle, false, 'Desktop input wakes the desktop UI at once')
    assert.equal(idle.status().appIdle, false)
    assert.equal(changes.length, 2)
    // Frequent input only stores a timestamp; the single pending timer is re-armed on expiry.
    for (let index = 0; index < 50; index++) { clock.advance(10_000); idle.noteActivity('desktop') }
    assert.equal(idle.status().desktopIdle, false, 'Continuous use never idles')
    assert.equal(clock.pending(), 1)
    idle.stop()
    pass('default five-minute timeout, wake on desktop input')
  }

  // ---------------------------------------------- custom timeout, disabled
  {
    const clock = fakeTime()
    const idle = createIdleController({ ...clock, settings: { enabled: true, timeoutMinutes: 2 } })
    clock.advance(2 * MINUTE)
    assert.equal(idle.status().desktopIdle, true, 'Custom two-minute timeout')
    idle.configure({ enabled: true, timeoutMinutes: 30 })
    assert.equal(idle.status().desktopIdle, false, 'Changing the timeout counts as activity')
    clock.advance(29 * MINUTE)
    assert.equal(idle.status().desktopIdle, false)
    clock.advance(MINUTE)
    assert.equal(idle.status().desktopIdle, true, 'New timeout applies')
    idle.configure({ enabled: false, timeoutMinutes: 30 })
    assert.equal(idle.status().desktopIdle, false, 'Turning idle mode off restores normal behaviour immediately')
    assert.equal(idle.status().appIdle, false)
    clock.advance(24 * 60 * MINUTE)
    assert.equal(idle.status().desktopIdle, false, 'Disabled: never idle')
    assert.equal(clock.pending(), 0, 'Disabled: no timer')
    clock.sleep(10 * 60 * MINUTE)
    idle.evaluate()
    assert.equal(idle.status().desktopIdle, false, 'Disabled: not idle after sleep either')
    idle.stop()
    pass('custom timeout and disabled case')
  }

  // ------------------------------------------------------------ sleep/wake
  {
    const clock = fakeTime()
    const idle = createIdleController({ ...clock })
    clock.advance(MINUTE)
    clock.sleep(60 * MINUTE)
    assert.equal(idle.status().desktopIdle, false, 'Nothing changes while the computer sleeps')
    idle.evaluate()
    assert.equal(idle.status().desktopIdle, true, 'Resume re-check: time asleep counts as inactivity')
    assert.equal(idle.status().desktopIdleSince, clock.now())
    clock.sleep(30 * MINUTE)
    idle.evaluate()
    assert.equal(idle.status().desktopIdle, true, 'Waking alone does not resume the desktop UI')
    idle.noteActivity('desktop')
    assert.equal(idle.status().desktopIdle, false, 'Input after wake resumes it')
    // A short nap below the timeout leaves the remaining time intact.
    clock.advance(2 * MINUTE)
    clock.sleep(2 * MINUTE)
    idle.evaluate()
    assert.equal(idle.status().desktopIdle, false)
    clock.advance(MINUTE)
    assert.equal(idle.status().desktopIdle, true, 'Timer re-armed for the remaining minute after the nap')
    idle.stop()
    pass('sleep and wake')
  }

  // ------------------------------------------------ phone activity scope
  {
    const clock = fakeTime()
    const idle = createIdleController({ ...clock })
    clock.advance(5 * MINUTE)
    assert.deepEqual([idle.status().desktopIdle, idle.status().appIdle], [true, true])
    idle.noteActivity('mobile')
    assert.equal(idle.status().desktopIdle, true, 'A phone never wakes the desktop UI')
    assert.equal(idle.status().appIdle, false, 'A phone in use keeps phone-facing services at normal pace')
    clock.advance(4 * MINUTE)
    idle.noteActivity('mobile')
    clock.advance(4 * MINUTE)
    assert.equal(idle.status().appIdle, false)
    clock.advance(MINUTE)
    assert.equal(idle.status().appIdle, true, 'The app idles once the phone has been unused for the timeout')
    idle.stop()
    pass('phone activity keeps the app, not the desktop UI, awake')
  }

  // ---------------------------------------------------------- persistence
  {
    const profile = join(directory, 'roaming', 'BudgetTerminalElectron', 'electron-profile')
    const file = join(profile, 'idle-mode.json')
    await idleHost.startIdleMode({ directory: profile })
    assert.deepEqual((({ enabled, timeoutMinutes, saved }) => ({ enabled, timeoutMinutes, saved }))(await idleHost.idleModeStatus()),
      { enabled: true, timeoutMinutes: 5, saved: true }, 'No file: defaults')
    const changed: IdleModeStatus[] = []
    const stop = idleHost.subscribeIdleMode(status => changed.push(status))
    await idleHost.configureIdleMode({ timeoutMinutes: 9 })
    await idleHost.configureIdleMode({ enabled: false })
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { enabled: false, timeoutMinutes: 9 })
    assert.ok(changed.length >= 2, 'Subscribers hear settings changes')
    await assert.rejects(idleHost.configureIdleMode({ timeoutMinutes: 'soon' }), /whole minutes/)
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { enabled: false, timeoutMinutes: 9 }, 'A rejected change never touches the file')
    // Restart: the preference survives.
    await idleHost.startIdleMode({ directory: profile })
    const restored = await idleHost.idleModeStatus()
    assert.deepEqual([restored.enabled, restored.timeoutMinutes, restored.saved], [false, 9, true], 'Saved preference restored on restart')
    assert.ok(changed.length >= 3, 'Subscriptions survive a restart of the controller')
    // A damaged file keeps the defaults and is reported as unsaved, not thrown.
    await writeFile(file, '{not json')
    await idleHost.startIdleMode({ directory: profile })
    const damaged = await idleHost.idleModeStatus()
    assert.deepEqual([damaged.enabled, damaged.timeoutMinutes, damaged.saved], [true, 5, false])
    await idleHost.configureIdleMode({ enabled: true, timeoutMinutes: 5 })
    assert.equal((await idleHost.idleModeStatus()).saved, true, 'Saving again repairs it')
    stop()
    idleHost.stopIdleMode()
    pass('settings persist in the profile and survive restart')
  }

  // ------------------------------------------- main-process idle cadence
  {
    const profile = join(directory, 'cadence-profile')
    let time = Date.now()
    await idleHost.startIdleMode({ directory: profile, now: () => time })
    await idleHost.configureIdleMode({ enabled: true, timeoutMinutes: 1 })
    let runs = 0
    const stop = idleHost.idleAwareInterval(() => { runs++ }, 20, 60_000)
    await new Promise(resolve => setTimeout(resolve, 110))
    assert.ok(runs >= 3, 'Normal cadence while active')
    time += 2 * MINUTE
    idleHost.evaluateIdleMode()
    assert.equal(idleHost.isAppIdle(), true)
    await new Promise(resolve => setTimeout(resolve, 30))
    const idleRuns = runs
    await new Promise(resolve => setTimeout(resolve, 150))
    assert.equal(runs, idleRuns, 'Idle cadence holds back periodic work')
    idleHost.noteIdleActivity('mobile')
    assert.equal(runs, idleRuns + 1, 'An overdue task runs at once when the app wakes')
    stop()
    const stopped = runs
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.equal(runs, stopped, 'Stopped')
    idleHost.stopIdleMode()
    pass('main-process cadence slows while idle and catches up on wake')
  }

  // ------------------------------------------------------ quote buffering
  {
    const buffer = createIdleUpdateBuffer(3)
    const quote = (symbol: string, price: number) => ({ symbol, price }) as never
    const candle = (time: number) => ({ symbol: 'AAPL', market: 'perp', interval: '1m', candle: { time, open: 1, high: 1, low: 1, close: time, volume: 0 } }) as never
    for (let index = 0; index < 100; index++) buffer.add({ quotes: [quote('AAPL', index), quote('MSFT', index * 2)], candles: [candle(1_000 + (index % 2))] })
    assert.equal(buffer.received, 100)
    const drained = buffer.drain()!
    assert.deepEqual(drained.quotes.map(entry => [(entry as { symbol: string }).symbol, (entry as { price: number }).price]), [['AAPL', 99], ['MSFT', 198]],
      'One latest quote per symbol after 100 idle updates')
    assert.deepEqual(drained.candles.map(entry => entry.candle.time), [1_000, 1_001], 'Every candle bucket kept, latest value each')
    assert.equal(buffer.drain(), undefined, 'Drained once')
    for (let index = 0; index < 10; index++) buffer.add({ quotes: [quote(`S${index}`, index)], candles: [] })
    assert.deepEqual(buffer.drain()!.quotes.map(entry => (entry as { symbol: string }).symbol), ['S7', 'S8', 'S9'], 'Bounded memory keeps the newest')
    pass('idle quote buffer coalesces and stays bounded')
  }

  // ------------------------------------------- startup maintenance pause
  {
    let paused = false
    let id = 0
    const timers = new Map<number, { run: () => void; delay: number }>()
    const runs: string[] = []
    const fire = async () => {
      const due = [...timers]
      timers.clear()
      for (const [, timer] of due) timer.run()
      await new Promise(resolve => setImmediate(resolve))
    }
    const scheduler = createStartupScheduler({
      paused: () => paused,
      setTimer: ((run: () => void, delay: number) => { timers.set(++id, { run, delay }); return id }) as unknown as typeof setTimeout,
      clearTimer: ((timer: number) => { timers.delete(timer) }) as unknown as typeof clearTimeout,
      onChange: () => {}, onSnapshot: () => {},
    })
    paused = true
    scheduler.reconcile([
      { id: 'healthy', tab: 'stocks', label: 'Healthy', refresh: true, refreshIntervalMs: 60_000,
        run: async (_observe, maintenance) => { runs.push(`healthy:${maintenance ? 'refresh' : 'initial'}`) } },
      { id: 'broken', tab: 'news', label: 'Broken', refresh: 'until-ready',
        run: async (_observe, maintenance) => { runs.push(`broken:${maintenance ? 'refresh' : 'initial'}`); throw new Error('down') } },
    ])
    // Initial loads run in full while idle.
    for (let attempt = 0; attempt < 40 && scheduler.snapshot().active; attempt++) await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(scheduler.snapshot().active, false, 'Initial page loads complete while idle (startup readiness)')
    assert.ok(runs.includes('healthy:initial') && runs.includes('broken:initial'))
    runs.length = 0
    await fire()
    assert.deepEqual(runs.filter(run => run.startsWith('healthy')), [], 'Healthy maintenance waits while idle')
    assert.ok(runs.includes('broken:refresh'), 'Unhealthy pages keep retrying while idle')
    assert.equal(scheduler.deferredCount(), 1)
    paused = false
    runs.length = 0
    scheduler.resume()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(runs, ['healthy:refresh'], 'Wake runs the refresh that came due')
    assert.equal(scheduler.deferredCount(), 0)
    scheduler.stop()
    pass('startup maintenance pauses without blocking readiness')
  }

  // ---------------------------------------------- renderer focus gating
  {
    const client = new QueryClient()
    let fetches = 0
    const observer = new QueryObserver(client, { queryKey: ['idle-probe'], queryFn: async () => ++fetches, refetchInterval: 40, refetchIntervalInBackground: false })
    const stop = observer.subscribe(() => {})
    await new Promise(resolve => setTimeout(resolve, 150))
    assert.ok(fetches >= 2, 'Polling runs while active')
    renderer.applyDesktopIdle(true)
    assert.equal(focusManager.isFocused(), false)
    await new Promise(resolve => setTimeout(resolve, 60))
    const idleStart = fetches
    await new Promise(resolve => setTimeout(resolve, 250))
    assert.equal(fetches, idleStart, 'Foreground polling stops while idle')
    // Active work is not cancelled: a fetch started now completes while idle.
    const finished = await client.fetchQuery({ queryKey: ['idle-in-flight'], queryFn: async () => { await new Promise(resolve => setTimeout(resolve, 30)); return 'done' } })
    assert.equal(finished, 'done', 'Requests made while idle complete normally')
    let woke = 0
    const offWake = renderer.onDesktopWake(() => { woke++ })
    renderer.applyDesktopIdle(false)
    await new Promise(resolve => setTimeout(resolve, 150))
    assert.ok(fetches > idleStart, 'Polling resumes on wake')
    assert.equal(woke, 1)
    offWake()
    stop()
    client.clear()

    // Input reporting: an idle window reports the first input at once; an active one is throttled.
    const target = new EventTarget() as EventTarget & { api: unknown }
    const reports: number[] = []
    let push!: (status: IdleModeStatus) => void
    const status = (desktopIdle: boolean): IdleModeStatus => ({ enabled: true, timeoutMinutes: 5, desktopIdle, appIdle: desktopIdle,
      lastDesktopActivity: 0, lastMobileActivity: 0, desktopIdleSince: 0, saved: true })
    target.api = {
      onIdleModeChanged: (listener: (status: IdleModeStatus) => void) => { push = listener; return () => {} },
      idleActivity: async () => { reports.push(Date.now()) },
      idleModeStatus: async () => status(false),
    }
    const idleClient = new QueryClient()
    const stopIdle = renderer.startDesktopIdleMode(idleClient, target as unknown as Window)
    await new Promise(resolve => setImmediate(resolve))
    target.dispatchEvent(new Event('pointermove'))
    target.dispatchEvent(new Event('keydown'))
    target.dispatchEvent(new Event('wheel'))
    assert.equal(reports.length, 1, `Active input reports at most once per ${renderer.ACTIVITY_REPORT_MS / 1000}s`)
    push(status(true))
    assert.equal(renderer.isDesktopIdleNow(), true)
    assert.equal((idleClient.getQueryData(renderer.idleQueryKey) as IdleModeStatus).desktopIdle, true, 'Settings sees the pushed state')
    target.dispatchEvent(new Event('pointerdown'))
    assert.equal(reports.length, 2, 'First input while idle reports at once')
    assert.equal(renderer.isDesktopIdleNow(), false, 'And wakes the UI locally without waiting for the main process')
    // Gamepad presses have no DOM event; controller navigation reports them directly.
    push(status(true))
    renderer.reportDesktopActivity()
    assert.equal(reports.length, 3, 'A gamepad press while idle reports activity')
    assert.equal(renderer.isDesktopIdleNow(), false, 'And wakes the UI')
    stopIdle()
    renderer.reportDesktopActivity()
    assert.equal(reports.length, 3, 'No reporting after stop')
    // Bridges without idle support (phone, UI fixtures) are left alone.
    assert.doesNotThrow(() => renderer.startDesktopIdleMode(idleClient, { api: {} } as unknown as Window)())
    idleClient.clear()
    pass('renderer pauses polling while idle and reports input')
  }

  // ------------------------------------------------- phone page activity
  {
    const page = new EventTarget() as EventTarget & { document: EventTarget & { visibilityState: string } }
    page.document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    let sent = 0
    const stop = startMobileActivity(page as unknown as Window, async () => { sent++ })
    assert.equal(sent, 1, 'Opening the phone page is activity')
    page.dispatchEvent(new Event('touchstart'))
    page.dispatchEvent(new Event('pointerdown'))
    assert.equal(sent, 1, `Phone reports at most once per ${MOBILE_ACTIVITY_REPORT_MS / 1000}s`)
    stop()
    const hidden = new EventTarget() as EventTarget & { document: EventTarget & { visibilityState: string } }
    hidden.document = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
    let hiddenSent = 0
    startMobileActivity(hidden as unknown as Window, async () => { hiddenSent++ })()
    assert.equal(hiddenSent, 0, 'A background tab is not activity')
    pass('phone page reports opening and input only')
  }

  // ------------------------------------- Mobile Access through idle mode
  {
    const ui = join(directory, 'renderer')
    await mkdir(ui, { recursive: true })
    await writeFile(join(ui, 'mobile.html'), '<!doctype html><html data-terminal-mobile><body>phone</body></html>')
    const clock = fakeTime()
    const idle = createIdleController({ ...clock })
    clock.advance(5 * MINUTE)
    assert.equal(idle.status().appIdle, true)
    const host = 'fixture.test-tailnet.ts.net:8443'
    const origin = `https://${host}`
    const login = 'fixture-owner'
    let refused = 0
    let served = 0
    const routes = createMobileRoutes(async () => ({}) as never, {
      dispatcher: { createMobileServiceRoutes: () => new Map() } as never,
      noteMobileActivity: () => idle.noteActivity('mobile'),
    })
    const run = async (channel: string, args: unknown[]) => {
      if (channel === 'test:portfolio') { served++; return { holdings: 3 } }
      // Slower than the server's short wait for a quick answer, so the phone has to collect it.
      if (channel === 'test:slow') return new Promise(resolve => setTimeout(() => resolve({ holdings: 3 }), 350))
      if (channel === 'test:save') { served++; return { saved: true } }
      return routes(channel, args)
    }
    const server = await createMobileHttp(ui, run, {
      getTailnet: () => ({ origin, login, serving: true }), port: 0, onRefused: () => { refused++ },
    })
    try {
      const headers = { Host: host, 'tailscale-user-login': login, 'x-forwarded-proto': 'https' }
      const send = (path: string, extra: Record<string, string> = {}, method = 'GET', body?: string) =>
        new Promise<{ status?: number; body: string }>((resolveResponse, reject) => {
          const req = request({ host: '127.0.0.1', port: server.port, path, method, headers: { ...headers, ...extra,
            ...(body !== undefined ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}) } }, res => {
            let data = ''
            res.setEncoding('utf8')
            res.on('data', chunk => { data += chunk })
            res.on('end', () => resolveResponse({ status: res.statusCode, body: data }))
          })
          req.on('error', reject).end(body)
        })
      const call = (channel: string, extra: Record<string, string> = {}) => send(`/api/call/${channel}`,
        { Origin: origin, 'x-budget-terminal': 'mobile', 'Content-Type': 'application/json', ...extra }, 'POST', '[]')
      // Opening the same saved link while idle: same origin, same Tailscale identity, no pairing.
      const opened = await send('/')
      assert.equal(opened.status, 200)
      assert.match(opened.body, /data-terminal-mobile/)
      // A phone read and a save are served while idle without desktop input.
      assert.deepEqual(JSON.parse((await call('test:portfolio')).body), { holdings: 3 })
      assert.deepEqual(JSON.parse((await call('test:save')).body), { saved: true })
      assert.equal(served, 2)
      assert.deepEqual([idle.status().desktopIdle, idle.status().appIdle], [true, true], 'Routine phone requests are not activity')
      // Async request results polling (the phone's job queue) works and is not activity.
      const job = await call('test:slow', { prefer: 'respond-async' })
      assert.equal(job.status, 202)
      const { id } = JSON.parse(job.body) as { id: string }
      await new Promise(resolve => setTimeout(resolve, 400))
      const result = await send(`/api/results/${id}`, { 'x-budget-terminal': 'mobile' })
      assert.deepEqual(JSON.parse(result.body), { holdings: 3 })
      assert.equal(idle.status().appIdle, true, 'Result polling is not activity')
      // The phone's own input report counts, but never wakes the desktop UI.
      assert.equal((await call('mobile:activity')).status, 200)
      assert.deepEqual([idle.status().desktopIdle, idle.status().appIdle], [true, false], 'Phone use resumes only phone-facing work')
      // Trust checks are unchanged while idle.
      assert.equal((await send('/', { 'tailscale-user-login': 'someone-else' })).status, 403)
      assert.equal((await call('mobile:activity', { Origin: 'https://evil.example' })).status, 403)
      assert.equal(refused, 1, 'A refused request asks for a fresh tailnet check')
      assert.equal(idle.status().lastMobileActivity, clock.now())
    } finally {
      await server.close()
      idle.stop()
    }
    pass('Mobile Access serves the same link through idle; only phone input counts')
  }

  console.log('PASS: idle mode')
} finally {
  await rm(directory, { recursive: true, force: true })
}
