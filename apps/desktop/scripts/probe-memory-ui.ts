import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, relative } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const scratch = await mkdtemp(join(tmpdir(), 'budget-memory-ui-'))
const screenshot = join(root, 'out/memory-smoke.png')
try {
  const assets = join(root, 'out/renderer/assets')
  const css = (await readdir(assets)).find(name => name.endsWith('.css'))
  assert(css, 'Run npm run build before this probe')
  await writeFile(join(scratch, 'theme.css'), await readFile(join(assets, css)))
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client'
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
      import { MemoryPage } from './src/pages/MemoryPage'
      import { memoryPayloadFixture } from './scripts/fixtures/memory'
      import { buildTasks } from './src/api/prefetch'
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnMount: false, refetchOnWindowFocus: false, gcTime: Infinity } } })
      const check = (value, message) => { if (!value) throw Error(message) }
      const settle = (ms = 200) => new Promise(resolve => setTimeout(resolve, ms))
      const text = () => document.body.innerText
      const button = label => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === label)
      const lines = () => document.querySelectorAll('.mem-history .mem-chart__line').length
      const historyChart = () => document.querySelector('.mem-history .mem-chart')
      let calls = 0, lastRequest, opened = '', running = false
      window.api.memoryPrices = async request => {
        calls++; lastRequest = request
        return { data: await memoryPayloadFixture({ running }), errors: [], meta: { source: 'Memory UI fixture', fetchedAt: Date.now(), freshness: 'fresh' } }
      }
      window.api.openExternal = async url => { opened = url }
      window.checkMemoryLayout = () => {
        const frame = document.querySelector('.mem-frame').getBoundingClientRect()
        for (const selector of ['.mem-tiles', '.mem-history', '.mem-board', '.mem-longrun']) {
          const box = document.querySelector(selector).getBoundingClientRect()
          check(box.height > 40 && box.bottom <= frame.bottom + 1 && box.right <= frame.right + 1, selector + ' escaped the page frame')
        }
        for (const chart of document.querySelectorAll('.mem-chart')) {
          const bounds = chart.getBoundingClientRect()
          check(bounds.height >= 120, 'A chart collapsed')
          for (const label of chart.querySelectorAll('text')) {
            const box = label.getBoundingClientRect()
            check(box.right <= bounds.right + 1 && box.bottom <= bounds.bottom + 1 && box.left >= bounds.left - 1, 'Chart label clipped: ' + label.textContent)
          }
        }
      }
      const host = createRoot(document.getElementById('root'))
      const render = () => host.render(<QueryClientProvider client={client}><MemoryPage onStatusChange={() => {}} /></QueryClientProvider>)
      window.runProbe = async () => {
        const task = buildTasks(undefined, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' }, { year: 2026, month: 12, earningsYear: 2026, ipoYear: 2026 }).find(task => task.tab === 'memory')
        check(task, 'Memory has no startup warm task')
        await task.run(client, 7)
        check(lastRequest.background && lastRequest.backgroundOrder === 7, 'Memory did not use startup background priority')
        render(); await settle()
        check(calls === 1, 'First visit re-fetched warmed Memory content')
        check(text().includes('$33.83') && text().includes('$0.215') && text().includes('$15.27'), 'Per-GB tiles missing')
        check(text().includes('vs a year ago'), 'Year-over-year change missing')
        check(/[0-9]{2,3}×/.test(text()), 'DRAM ÷ NAND multiple missing')
        check(text().includes('DDR5 16Gb (2Gx8) 4800/5600') && text().includes('$59.43') && text().includes('$29.72') && text().includes('−0.95%'), 'Spot board row missing')
        check(text().includes('eTT'), 'eTT marker missing')
        check(text().includes('Monthly since Mar 2014'), 'History coverage missing')
        check(!document.querySelector('[role=alert]'), 'Unexpected alert')
        window.checkMemoryLayout()
        const visible = lines()
        check(visible === 6, 'Default chart should draw six memory types, drew ' + visible)
        check(document.querySelectorAll('.mem-longrun .mem-chart__line').length === 4, 'Long-run chart lines missing')

        button('DRAM modules').click(); await settle()
        check(lines() === visible - 1 && button('DRAM modules').getAttribute('aria-pressed') === 'false', 'Legend toggle did not hide a line')
        button('DRAM modules').click(); await settle()
        button('All').click(); await settle()
        check(calls === 1, 'Range change triggered a provider fetch')
        check(button('USB flash (mCOB)'), 'Historical-only boards missing from the legend')
        button('Indexed = 100').click(); await settle()
        check(document.querySelector('.mem-history .mem-chart__reference'), 'Indexed view lacks its 100 reference line')
        button('$/GB · log').click(); button('1Y').click(); await settle()

        const chart = historyChart(); const box = chart.getBoundingClientRect()
        chart.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: box.left + box.width * 0.5, clientY: box.top + 40 }))
        await settle()
        const tip = document.querySelector('.mem-history .mem-chart__tip')
        check(tip && tip.querySelectorAll('span').length >= 4 && /\\$/.test(tip.textContent), 'Hover tooltip missing values')
        chart.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); await settle()
        check(!document.querySelector('.mem-history .mem-chart__tip'), 'Tooltip did not clear')
        chart.focus(); chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); await settle()
        check(document.querySelector('.mem-history .mem-chart__tip'), 'Keyboard stepping did not show the tooltip')
        chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle()

        button('DDR5 16Gb (2Gx8) 4800/5600').click(); await settle()
        check(lines() === visible + 1 && [...document.querySelectorAll('.mem-history .mem-chart__end text')].some(label => label.textContent.startsWith('DDR5 16Gb')), 'Board row did not add its own line')
        check(button('DDR5 16Gb (2Gx8) 4800/5600').getAttribute('aria-pressed') === 'true', 'Selected board row not marked')
        button('DRAMeXchange ↗').click(); await settle(); check(opened.includes('dramexchange.com'), 'Source link failed')
        button('Our World in Data ↗').click(); await settle(); check(opened.includes('ourworldindata.org'), 'Long-run source link failed')

        running = true; await client.refetchQueries({ queryKey: ['memoryPrices'] }); await settle()
        check(text().includes('Reading archive 40/144 months'), 'Backfill progress missing')
        running = false; await client.refetchQueries({ queryKey: ['memoryPrices'] }); await settle()
        host.render(null); await settle(); const before = calls; render(); await settle()
        check(calls === before, 'Returning to Memory triggered initial loading again')
        button('DDR5 16Gb (2Gx8) 4800/5600').click(); await settle()
        return 'PASS: startup warming, tiles, board, legend, ranges, indexed scale, hover/keyboard crosshair, part overlay, sources, backfill progress and revisit'
      }
    ` },
    bundle: true, jsx: 'automatic', write: false, format: 'iife', outfile: join(scratch, 'renderer.js'),
    alias: { '@': join(root, 'src'), '@shared': join(root, 'electron/shared') },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  for (const file of bundle.outputFiles) await writeFile(file.path, file.contents)
  await writeFile(join(scratch, 'index.html'), '<html><head><meta charset="UTF-8"><link rel="stylesheet" href="theme.css"></head><body><div id="root" style="height:100vh;display:flex"></div><script>window.api = { platform: "win32" };</script><script src="renderer.js"></script></body></html>')
  await writeFile(join(scratch, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron'); const fs = require('fs');
    app.setPath('userData', ${JSON.stringify(join(scratch, 'userData'))});
    app.whenReady().then(async () => {
      const window = new BrowserWindow({ show: false, width: 1500, height: 1050, webPreferences: { backgroundThrottling: false, offscreen: true } });
      try {
        await window.loadFile(${JSON.stringify(join(scratch, 'index.html'))});
        console.log(await window.webContents.executeJavaScript('window.runProbe()'));
        await new Promise(resolve => setTimeout(resolve, 300));
        if (await window.webContents.executeJavaScript('document.documentElement.scrollHeight > window.innerHeight + 1')) throw Error('Memory page scrolls at 1500x1050');
        await window.webContents.executeJavaScript("(() => { const c = document.querySelector('.mem-history .mem-chart'); const b = c.getBoundingClientRect(); c.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: b.left + b.width * 0.62, clientY: b.top + 60 })) })()");
        await new Promise(resolve => setTimeout(resolve, 200));
        fs.writeFileSync(${JSON.stringify(screenshot)}, (await window.webContents.capturePage()).toPNG());
        window.setSize(1280, 760); await new Promise(resolve => setTimeout(resolve, 300));
        const layout = await window.webContents.executeJavaScript('(() => { try { window.checkMemoryLayout(); return "ok" } catch (error) { return String(error) } })()'); if (layout !== 'ok') throw Error('1280x760: ' + layout);
        fs.writeFileSync(${JSON.stringify(join(root, 'out/memory-smoke-1280.png'))}, (await window.webContents.capturePage()).toPNG());
        window.setSize(720, 850); await new Promise(resolve => setTimeout(resolve, 300));
        if (await window.webContents.executeJavaScript('document.documentElement.scrollWidth > window.innerWidth')) throw Error('Memory layout overflows at narrow width');
        fs.writeFileSync(${JSON.stringify(join(root, 'out/memory-smoke-narrow.png'))}, (await window.webContents.capturePage()).toPNG());
        console.log('PASS: 1500x1050, 1280x760 and narrow viewport smoke tests'); app.exit(0);
      } catch (error) { console.error(error); app.exit(1); }
    });
  `)
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: scratch, LOCALAPPDATA: scratch }
  delete env.ELECTRON_RUN_AS_NODE
  const result = await new Promise<{ code: number | null; output: string }>((resolveRun, reject) => {
    const child = spawn(require('electron') as string, [join(scratch, 'main.cjs')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Memory UI probe timed out')) }, 60_000)
    child.on('error', error => { clearTimeout(timeout); reject(error) })
    child.on('exit', code => { clearTimeout(timeout); resolveRun({ code, output }) })
  })
  assert.equal(result.code, 0, result.output)
  console.log(result.output.trim())
  console.log(`Screenshot: ${screenshot}`)
} finally {
  assert(!relative(tmpdir(), scratch).startsWith('..'))
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
