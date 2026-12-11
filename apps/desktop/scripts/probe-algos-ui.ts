import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const scratch = await mkdtemp(join(tmpdir(), 'budget-algos-ui-'))
try {
  const assets = join(root, 'out/renderer/assets')
  const css = (await readdir(assets)).find(name => name.endsWith('.css'))
  assert(css, 'Run npm run build before this probe')
  await writeFile(join(scratch, 'theme.css'), await readFile(join(assets, css)))
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client'
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
      import { AlgosPage } from './src/pages/AlgosPage'
      import { useAlgosPage } from './src/stores/algos'
      import { buildTasks } from './src/api/prefetch'
      import { runAlgos } from './electron/shared/algos'
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnMount: false, refetchOnWindowFocus: false, gcTime: Infinity } } })
      const check = (value, message) => { if (!value) throw Error(message) }
      const settle = (ms = 200) => new Promise(resolve => setTimeout(resolve, ms))
      const text = () => document.body.innerText
      const closes = Array.from({ length: 90 }, (_, index) => 100 + Math.sin(index / 5) * 12 + index * 0.2)
      const bars = closes.map((close, index) => ({ time: Math.floor(Date.parse('2023-01-03T00:00:00Z') / 1000) + index * 86400, close }))
      const payload = { ...runAlgos(bars), symbol: 'AAPL' }
      let calls = 0
      let hold
      window.api.algos = async request => {
        calls += 1
        await hold
        return { data: { ...payload, symbol: String(request.symbol || 'AAPL').toUpperCase() }, errors: [], meta: { source: 'Algos fixture', fetchedAt: Date.now(), freshness: 'fresh' } }
      }
      window.checkLayout = () => {
        const page = document.querySelector('.algos-page')
        check(page && page.scrollHeight <= page.clientHeight + 2, 'Algos page scrolls')
        check(page.scrollWidth <= page.clientWidth + 2, 'Algos page overflows sideways')
        check(document.querySelectorAll('.algos-chart svg').length === 2, 'A chart is missing')
        for (const chart of document.querySelectorAll('.algos-chart svg')) {
          check(chart.getBoundingClientRect().height >= 60, 'A chart collapsed')
        }
        const board = document.querySelector('.algos-leaderboard')
        const body = board.querySelector('tbody')
        const original = body.children.length
        for (let index = 0; index < 30; index += 1) body.append(body.children[index % original].cloneNode(true))
        check(page.scrollHeight <= page.clientHeight + 2, 'Thirty more algos make the page scroll')
        check(board.scrollHeight > board.clientHeight, 'A long leaderboard does not scroll')
        check(board.getBoundingClientRect().height < page.clientHeight / 2, 'A long leaderboard squeezes the charts')
        while (body.children.length > original) body.lastChild.remove()
        check(![...document.querySelectorAll('button')].some(button => /refresh/i.test(button.textContent)), 'Algos has a refresh button')
      }
      const host = createRoot(document.getElementById('root'))
      const render = () => host.render(<QueryClientProvider client={client}><AlgosPage onStatusChange={() => {}} /></QueryClientProvider>)
      window.runProbe = async () => {
        const task = buildTasks(undefined, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' }, { year: 2026, month: 12, earningsYear: 2026, ipoYear: 2026 }).find(task => task.tab === 'algos')
        check(task, 'Algos has no startup warm task')
        await task.run(client, 4)
        check(calls === 1, 'Warm task did not load algos')
        render(); await settle()
        check(calls === 1, 'First visit re-fetched warmed algos')
        check(text().includes('Buy & hold') && text().includes('SMA 20/50') && text().includes('EMA 8/21') && text().includes('MACD 12/26/9') && text().includes('Bollinger 20/2'), 'Leaderboard missing an algo')
        check(text().includes('$10,000 equity'), 'Equity chart missing')
        check(/Buy|Sell|Flat/.test(text()), 'Current stance missing')
        const row = id => document.querySelector('tr[data-algo="' + id + '"]')
        const returns = () => [...document.querySelectorAll('tr[data-algo]')].map(entry => Number.parseFloat(entry.cells[4].textContent))
        const header = label => [...document.querySelectorAll('.algos-leaderboard th button')].find(button => button.textContent.startsWith(label))
        const lines = () => document.querySelector('[aria-label="Equity curves"] svg').querySelectorAll('path').length
        const ordered = descending => returns().every((value, index, all) => !index || (descending ? all[index - 1] >= value : all[index - 1] <= value))
        check(ordered(true), 'Leaderboard is not ranked by return')
        header('Return').click(); await settle()
        check(ordered(false), 'Return header did not reverse the ranking')
        header('Return').click(); await settle()
        check(row('hold').cells[5].textContent === '—', 'Buy and hold is compared with itself')
        check(/pts$/.test(row('sma').cells[5].textContent), 'SMA is not compared with buy and hold')
        check(lines() === 5, 'An algo is missing from the equity chart')
        row('hold').querySelector('input').click(); await settle()
        check(lines() === 4 && !row('hold').dataset.selected, 'The checkbox did not hide one line')
        row('hold').querySelector('input').click(); await settle()
        row('hold').click(); await settle()
        check(row('hold').dataset.selected && text().includes('Close'), 'Buy and hold did not select')
        row('ema').querySelector('button').click(); await settle()
        check(row('ema').dataset.selected, 'EMA row did not select')
        check(text().includes('EMA 8'), 'EMA overlays missing')
        document.querySelector('[aria-label="Range"] button').click(); await settle()
        check(calls === 1, 'Range change fetched again')
        let release; hold = new Promise(resolve => { release = resolve })
        useAlgosPage.getState().setSymbol('MSFT'); await settle()
        check([...document.querySelectorAll('.algos-stance')].every(stance => stance.textContent === '—'), 'The previous symbol\\'s stance is shown under the new symbol')
        release(); await settle(300)
        check([...document.querySelectorAll('.algos-stance')].every(stance => /Buy|Sell|Flat/.test(stance.textContent)), 'The new symbol\\'s stance did not load')
        check(calls === 2, 'Symbol change did not load the new book')
        check(document.querySelector('[aria-label="Symbol"]').value === 'MSFT', 'Symbol field did not follow the saved symbol')
        window.checkLayout()
        return 'PASS: warmed algos, ranked leaderboard, show and hide, strategy switch, range slice and symbol change'
      }
    ` },
    bundle: true, jsx: 'automatic', write: false, format: 'iife', outfile: join(scratch, 'renderer.js'),
    alias: { '@': join(root, 'src'), '@shared': join(root, 'electron/shared') },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  for (const file of bundle.outputFiles) await writeFile(file.path, file.contents)
  await writeFile(join(scratch, 'index.html'), '<html><head><meta charset="UTF-8"><link rel="stylesheet" href="theme.css"></head><body><div id="root" style="height:100vh;display:flex"></div><script>window.api = { platform: "linux" };</script><script src="renderer.js"></script></body></html>')
  await writeFile(join(scratch, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron')
    app.disableHardwareAcceleration()
    app.setPath('userData', ${JSON.stringify(join(scratch, 'userData'))})
    app.whenReady().then(async () => {
      const window = new BrowserWindow({ show: false, width: 1600, height: 1000, webPreferences: { backgroundThrottling: false, offscreen: true } })
      try {
        await window.loadFile(${JSON.stringify(join(scratch, 'index.html'))})
        console.log(await window.webContents.executeJavaScript('window.runProbe()'))
        for (const [width, height] of [[1600, 1000], [1280, 760], [960, 700]]) {
          window.setContentSize(width, height)
          await new Promise(resolve => setTimeout(resolve, 250))
          const layout = await window.webContents.executeJavaScript('(() => { try { window.checkLayout(); return "ok" } catch (error) { return String(error) } })()')
          if (layout !== 'ok') throw Error(width + 'x' + height + ': ' + layout)
        }
        console.log('PASS: 1600x1000, 1280x760 and 960x700')
        app.exit(0)
      } catch (error) { console.error(error); app.exit(1) }
    })
  `)
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: scratch, LOCALAPPDATA: scratch }
  delete env.ELECTRON_RUN_AS_NODE
  const result = await new Promise<{ code: number | null; output: string }>((resolveRun, reject) => {
    const child = spawn(require('electron') as string, [join(scratch, 'main.cjs')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Algos UI probe timed out')) }, 60_000)
    child.on('error', error => { clearTimeout(timeout); reject(error) })
    child.on('exit', code => { clearTimeout(timeout); resolveRun({ code, output }) })
  })
  assert.equal(result.code, 0, result.output)
  console.log(result.output.trim())
} finally {
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
