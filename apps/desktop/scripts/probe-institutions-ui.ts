import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, relative } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

import type {
  InstitutionActivityPayload,
  InstitutionActivityRow,
  InstitutionManagerRow,
  InstitutionTickerActivityPayload,
} from '../electron/shared/contract.js'
import { summarizeInstitutionQuarter } from '../electron/shared/institutions.js'

// Drives the real Institutions page against deterministic DATAROMA-shaped fixtures:
// warmed first paint, consensus and ledger selection driving the dossier, quarter
// switching, exports, and the single-viewport layout at desktop and narrow widths.

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'budget-institutions-ui-'))
const screenshot = join(root, 'out', 'institutions-smoke.png')
process.env.APPDATA = directory
process.env.LOCALAPPDATA = directory

const PERIODS = ['Q3 2026', 'Q2 2026', 'Q1 2026']
const SYMBOLS = ['NVDA', 'AMZN', 'GOOGL', 'MSFT', 'META', 'TSM', 'DHR', 'AVGO', 'MA', 'V', 'UNH', 'ASML', 'CRH', 'VEEV', 'AXON', 'MCO', 'HD', 'LIN', 'CP', 'WM', 'ADI', 'TMO', 'COF', 'GLW']
const MANAGERS = Array.from({ length: 18 }, (_, index) => ({
  id: `M${index + 1}`,
  name: index % 3 ? `Manager ${index + 1} - Fixture Capital ${index + 1}` : `Fixture Partners ${index + 1}`,
}))

function row(period: string, managerIndex: number, symbol: string, step: number): InstitutionActivityRow {
  const manager = MANAGERS[managerIndex]
  const side = (managerIndex + step) % 3 === 0 ? 'sell' : 'buy'
  const action = side === 'buy' ? (step % 4 === 0 ? 'Buy' : 'Add') : (step % 5 === 0 ? 'Sell' : 'Reduce')
  const size = action === 'Buy' ? '' : action === 'Sell' ? ' 100.00%' : ` ${(8 + step * 3.5).toFixed(2)}%`
  const change = Math.round((0.4 + ((managerIndex * 7 + step * 3) % 23) * 0.9) * 100) / 100
  const shares = 10_000 * (step + 1) * (managerIndex + 1)
  const flow = shares * (40 + step * 11)
  return {
    period, manager: manager.name, managerId: manager.id, symbol, company: `${symbol} Holdings Inc.`,
    activity: `${action}${size}`, action, side, shareChange: shares.toLocaleString('en-US'), shareChangeValue: shares,
    approxFlow: `$${(flow / 1e6).toFixed(2)}M`, approxFlowValue: flow, holdPrice: `$${40 + step * 11}.00`,
    changeToPortfolio: `${change.toFixed(2)}%`, changeToPortfolioPct: change,
    sourceUrl: `https://www.dataroma.com/m/stock.php?sym=${symbol}`,
    historyUrl: `https://www.dataroma.com/m/hist/hist.php?f=${manager.id}&s=${symbol}`,
  }
}

function quarterRows(period: string, offset: number): InstitutionActivityRow[] {
  const rows: InstitutionActivityRow[] = []
  MANAGERS.forEach((_, managerIndex) => {
    for (let step = 0; step < 6; step++) {
      // Low indices recur across managers so the consensus has a clear leader.
      const symbol = SYMBOLS[(managerIndex * step + step * step + offset) % (step < 3 ? 6 : SYMBOLS.length)]
      if (!rows.some((item) => item.managerId === MANAGERS[managerIndex].id && item.symbol === symbol)) {
        rows.push(row(period, managerIndex, symbol, step))
      }
    }
  })
  return rows
}

function activity(period: string): InstitutionActivityPayload {
  const rows = quarterRows(period, PERIODS.indexOf(period))
  const consensus = summarizeInstitutionQuarter(rows)
  const ranked = (side: 'buy' | 'sell') => rows.filter((item) => item.side === side)
    .sort((left, right) => right.changeToPortfolioPct - left.changeToPortfolioPct).slice(0, 50)
  const managerRows: InstitutionManagerRow[] = MANAGERS.map((manager) => {
    const own = rows.filter((item) => item.managerId === manager.id)
    return {
      manager: manager.name, managerId: manager.id, period,
      buyCount: own.filter((item) => item.side === 'buy').length,
      sellCount: own.filter((item) => item.side === 'sell').length,
      topActivity: own.slice(0, 5).map((item) => `${item.symbol} ${item.activity}`),
      sourceUrl: `https://www.dataroma.com/m/m_activity.php?m=${manager.id}&typ=a`,
    }
  })
  managerRows.push({ manager: 'Dormant Fixture Fund', managerId: 'DFF', period, buyCount: 0, sellCount: 0, topActivity: [], sourceUrl: '' })
  return {
    periods: PERIODS, activePeriod: period, buyRows: ranked('buy'), sellRows: ranked('sell'), managerRows,
    symbolRows: consensus.symbolRows, totals: consensus.totals,
    sourceUrls: { activity: 'https://www.dataroma.com/m/allact.php?typ=a' }, warnings: [], fetchedAt: '2026-12-01T00:00:00',
  }
}

function ticker(symbol: string): InstitutionTickerActivityPayload {
  const history = ['Q3 2026', 'Q2 2026', 'Q1 2026', 'Q4 2025', 'Q3 2025', 'Q2 2025', 'Q1 2025', 'Q4 2024', 'Q3 2024', 'Q2 2024']
  const activityRows = history.flatMap((period, quarterIndex) =>
    MANAGERS.slice(0, 2 + ((quarterIndex * 5 + symbol.length) % 7)).map((_, managerIndex) => ({
      ...row(period, managerIndex, symbol, quarterIndex % 6), company: '',
    })))
  return {
    symbol, company: `${symbol} Holdings Inc.`, sector: 'Information Technology', periods: history, activePeriod: history[0],
    activityRows, sourceUrls: { activity: `https://www.dataroma.com/m/activity.php?sym=${symbol}&typ=a` }, warnings: [], fetchedAt: '2026-12-01T00:00:00',
  }
}

try {
  const fixtures = Object.fromEntries(PERIODS.map((period) => [period, activity(period)]))
  const leader = fixtures[PERIODS[0]].symbolRows[0].symbol
  const tickers = Object.fromEntries(SYMBOLS.map((symbol) => [symbol, ticker(symbol)]))
  const assets = join(root, 'out/renderer/assets')
  const css = (await readdir(assets)).find((name) => name.endsWith('.css'))
  assert(css, 'Run npm run build before this UI probe')
  await writeFile(join(directory, 'theme.css'), await readFile(join(assets, css)))
  const bundle = await build({
    outdir: join(directory, 'bundle'),
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client'
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
      import { InstitutionsPage } from './src/pages/InstitutionsPage'
      import { api, queryKeys } from './src/api/client'
      import { institutionDossierSymbol } from './src/api/institutionQueries'
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const check = (ok, message) => { if (!ok) throw Error(message) }
      const settle = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms))
      const text = () => document.body.innerText
      const buttons = () => [...document.querySelectorAll('button')]
      const button = label => { const found = buttons().find(item => item.textContent.trim() === label); check(found, 'Missing button: ' + label); return found }
      const dossier = () => document.querySelector('#inst-dossier-title').textContent
      const page = () => <QueryClientProvider client={client}><InstitutionsPage onStatusChange={panels => { window.health = panels }} /></QueryClientProvider>
      window.runProbe = async () => {
        // Startup warms the latest quarter and the dossier stock exactly as the page asks.
        const latest = await client.fetchQuery({ queryKey: queryKeys.institutionActivity(''), queryFn: () => api.institutionActivity({ quarter: '', limit: 50 }) })
        const symbol = institutionDossierSymbol('', latest.data)
        check(symbol === ${JSON.stringify(leader)}, 'Dossier does not follow the top consensus stock: ' + symbol)
        await client.fetchQuery({ queryKey: queryKeys.institutionTickerActivity(symbol), queryFn: () => api.institutionTickerActivity({ symbol }) })
        const warmCalls = window.calls.length
        const root = createRoot(document.getElementById('root'))
        root.render(page())
        await settle(60)
        check(window.calls.length === warmCalls, 'Warmed page repeated a first load: ' + JSON.stringify(window.calls.slice(warmCalls)))
        check(dossier() === symbol && text().includes(symbol + ' Holdings Inc.'), 'Warmed dossier is not ready on first paint')
        check(document.querySelectorAll('.inst-consensus-list button').length === 20, 'Consensus list missing')
        check(document.querySelectorAll('.inst-ledger tbody tr').length === 50, 'Ledger rows missing')
        check(document.querySelectorAll('.inst-history button').length === 8, 'Dossier quarter history missing')
        check(document.querySelectorAll('.inst-manager-list > li').length === 18, 'Dormant managers are listed or active managers missing')
        check(!document.querySelector('[role=status], [role=alert]'), 'Page renders a status strip')
        check(text().includes(String(latest.data.totals.newPositions)) && document.querySelector('.inst-pulse').textContent.includes('Full exits'), 'Quarter pulse missing')
        check(window.health?.length === 2, 'Settings health panels not reported')

        // Consensus selection drives the dossier and persists the choice.
        const second = document.querySelectorAll('.inst-consensus-list button')[1]
        const secondSymbol = second.querySelector('.inst-consensus-symbol').firstChild.textContent
        second.click(); await settle()
        check(dossier() === secondSymbol && window.calls.at(-1) === 'ticker:' + secondSymbol, 'Consensus click did not open the dossier')
        check(second.getAttribute('aria-pressed') === 'true', 'Selected consensus row is not marked')
        check(JSON.parse(localStorage.getItem('institutions-page')).state.symbol === secondSymbol, 'Dossier symbol was not saved')

        // Consensus orderings.
        button('Net selling').click(); await settle()
        const selling = [...document.querySelectorAll('.inst-consensus-list button')].map(item => item.getAttribute('aria-label'))
        check(selling.length && selling.every(label => { const [, buy, sell] = /(\\d+) buying, (\\d+) selling/.exec(label); return Number(sell) > Number(buy) }), 'Net selling shows net buyers')
        button('Most traded').click(); await settle()

        // Dossier quarter filter.
        const quarterBar = document.querySelectorAll('.inst-history button')[7]
        quarterBar.click(); await settle()
        const period = quarterBar.getAttribute('aria-label').split(':')[0]
        const dossierRows = [...document.querySelectorAll('.inst-dossier tbody tr')]
        check(dossierRows.length && dossierRows.every(item => item.querySelector('td span[title]')?.title === period), 'Quarter filter did not narrow the dossier')
        quarterBar.click(); await settle()

        // Ledger side toggle and row selection.
        button('Selling').click(); await settle()
        check([...document.querySelectorAll('.inst-ledger .inst-move')].every(item => ['reduce', 'exit'].includes(item.dataset.kind)), 'Selling ledger shows buys')
        const ledgerRow = document.querySelector('.inst-ledger tbody tr')
        ledgerRow.click(); await settle()
        check(dossier() === ledgerRow.dataset.symbol, 'Ledger row did not open its stock')
        check(ledgerRow.className.includes('inst-row-selected'), 'Selected ledger row is not marked')
        ledgerRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await settle()
        check(window.opened.includes('hist.php'), 'Ledger double-click did not open DATAROMA history')

        // Ticker lookup and manager chips.
        const input = document.querySelector('.inst-lookup input')
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(input, 'msft'); input.dispatchEvent(new Event('input', { bubbles: true })); await settle(30)
        button('Open').click(); await settle()
        check(dossier() === 'MSFT' && input.value === '', 'Ticker lookup failed')
        const chip = document.querySelector('.inst-manager-chips button')
        chip.click(); await settle()
        check(dossier() === chip.textContent, 'Manager chip did not open its stock')

        // Exports confirm in place without inserting a notice.
        const before = document.querySelector('.inst-body').getBoundingClientRect().top
        button('Copy Activity').click(); await settle()
        check(window.clipboard.includes('## Manager Consensus') && button('Copied'), 'Activity export failed')
        check(document.querySelector('.inst-body').getBoundingClientRect().top === before, 'Export moved the page')

        // Quarter switching keeps the previous quarter in place until the next arrives.
        button('Q2 2026').click(); await settle(30)
        check(document.querySelector('.inst-frame').dataset.switching === 'true', 'Quarter switch did not hold the previous quarter')
        check(document.querySelector('.inst-body').getBoundingClientRect().top === before, 'Quarter switch moved the page')
        window.release(); await settle()
        check(window.calls.includes('activity:Q2 2026') && button('Q2 2026').getAttribute('aria-pressed') === 'true', 'Quarter switch failed')
        button('Q3 2026').click(); await settle()
        check(button('Q3 2026').getAttribute('aria-pressed') === 'true' && !window.calls.includes('activity:Q3 2026'), 'Newest quarter did not reuse the warmed latest entry')

        window.assertFit = () => {
          const frame = document.querySelector('.inst-frame')
          check(frame.scrollHeight <= frame.clientHeight + 1, 'Desktop page scrolls: ' + frame.scrollHeight + '/' + frame.clientHeight)
          check(document.documentElement.scrollWidth <= window.innerWidth, 'Page overflows horizontally')
          const head = document.querySelector('.inst-head')
          check(head.getBoundingClientRect().height < 70, 'Header wraps on desktop')
        }
        window.assertFit()
        return 'PASS: warmed first paint, consensus, orderings, dossier history filter, ledger, lookup, chips, exports, quarter switching and fit'
      }
    ` }, bundle: true, jsx: 'automatic', write: false, format: 'iife',
    alias: { '@': join(root, 'src'), '@shared': join(root, 'electron/shared') }, define: { 'process.env.NODE_ENV': '"production"' },
  })
  const script = bundle.outputFiles.find((file) => !file.path.endsWith('.css'))
  assert(script, 'Renderer bundle missing')
  await writeFile(join(directory, 'renderer.js'), script.text)
  // The page's own stylesheet, current even when out/ predates this change.
  const pageCss = bundle.outputFiles.filter((file) => file.path.endsWith('.css')).map((file) => file.text).join('\n')
  await writeFile(join(directory, 'page.css'), pageCss)
  await writeFile(join(directory, 'index.html'), `<html><head><link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="page.css"></head><body><div id="root" style="height:calc(100vh - 70px);width:calc(100vw - 220px);display:flex"></div>
    <script>
      const fixtures = ${JSON.stringify(fixtures)};
      const tickers = ${JSON.stringify(tickers)};
      window.calls = []; window.opened = ''; window.clipboard = '';
      let held = null;
      window.release = () => { const resume = held; held = null; resume?.() };
      const envelope = data => ({ data, meta: { source: 'UI fixture', fetchedAt: Date.now(), freshness: 'fresh' }, errors: [] });
      window.api = {
        openExternal: async url => { window.opened = url },
        writeClipboard: async value => { window.clipboard = value },
        institutionActivity: async request => {
          const quarter = request.quarter || '${PERIODS[0]}';
          window.calls.push('activity:' + (request.quarter || 'latest'));
          if (request.quarter === 'Q2 2026') await new Promise(resolve => { held = resolve });
          return envelope(fixtures[quarter]);
        },
        institutionTickerActivity: async request => {
          window.calls.push('ticker:' + request.symbol);
          return envelope(tickers[request.symbol] ?? { ...tickers.MSFT, symbol: request.symbol });
        },
      };
    </script><script src="renderer.js"></script></body></html>`)
  await writeFile(join(directory, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron'); const fs = require('fs');
    app.disableHardwareAcceleration();
    app.setPath('userData', ${JSON.stringify(join(directory, 'userData'))});
    app.whenReady().then(async () => {
      const window = new BrowserWindow({ show: false, width: 1600, height: 950, webPreferences: { backgroundThrottling: false, offscreen: true } });
      const capture = async path => { window.webContents.invalidate(); await new Promise(resolve => setTimeout(resolve, 350)); fs.writeFileSync(path, (await window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG()) };
      try {
        await window.loadFile(${JSON.stringify(join(directory, 'index.html'))});
        console.log(await window.webContents.executeJavaScript('window.runProbe()'));
        await capture(${JSON.stringify(screenshot)});
        window.setSize(1366, 768); await new Promise(resolve => setTimeout(resolve, 250));
        const fitError = await window.webContents.executeJavaScript('(() => { try { window.assertFit(); return "" } catch (error) { return error.message } })()');
        if (fitError) throw Error('1366x768: ' + fitError);
        await capture(${JSON.stringify(join(root, 'out', 'institutions-compact-smoke.png'))});
        window.setSize(820, 900); await new Promise(resolve => setTimeout(resolve, 250));
        if (await window.webContents.executeJavaScript('document.documentElement.scrollWidth > window.innerWidth')) throw Error('Narrow layout overflows');
        if (!await window.webContents.executeJavaScript('(() => { const frame = document.querySelector(".inst-frame"); return getComputedStyle(frame).overflowY === "auto" })()')) throw Error('Narrow layout cannot scroll');
        await capture(${JSON.stringify(join(root, 'out', 'institutions-narrow-smoke.png'))});
        console.log('PASS: responsive layout and screenshots'); app.exit(0);
      } catch (error) { await capture(${JSON.stringify(screenshot)}); console.error(error); app.exit(1); }
    });
  `)
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: directory, LOCALAPPDATA: directory }
  delete env.ELECTRON_RUN_AS_NODE
  const result = await new Promise<{ code: number | null; output: string }>((resolveRun, reject) => {
    const child = spawn(require('electron') as string, [join(directory, 'main.cjs')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (data) => { output += data })
    child.stderr.on('data', (data) => { output += data })
    const timer = setTimeout(() => { child.kill(); reject(new Error('Institutions UI probe timed out')) }, 45_000)
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('exit', (code) => { clearTimeout(timer); resolveRun({ code, output }) })
  })
  assert.equal(result.code, 0, result.output)
  console.log(result.output.trim())
  console.log(`Screenshot: ${screenshot}`)
} finally {
  assert.ok(!relative(tmpdir(), directory).startsWith('..'))
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
