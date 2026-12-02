import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'budget-ipo-ui-'))
const screenshot = join(root, 'out', 'ipo-smoke.png')
try {
  const assets = join(root, 'out/renderer/assets')
  const css = (await readdir(assets)).find(name => name.endsWith('.css'))
  assert.ok(css, 'Run npm run build before this UI probe')
  await writeFile(join(directory, 'theme.css'), await readFile(join(assets, css)))
  const bundle = await build({
    stdin: {
      resolveDir: root, loader: 'tsx', contents: `
        import { createRoot } from 'react-dom/client'
        import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
        import { IpoPage } from './src/pages/IpoPage'
        import { api, queryKeys } from './src/api/client'
        import { queryFreshness } from './src/api/queryPersistence'
        import { markReloadQuery } from './src/api/pageProgress'
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const check = (ok, message) => { if (!ok) throw Error(message) }
        const settle = () => new Promise(resolve => setTimeout(resolve, 250))
        const text = () => document.body.innerText
        const buttons = () => [...document.querySelectorAll('button')]
        const button = label => buttons().find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
        const panel = name => document.querySelector('section[aria-label="' + name + '"]')
        window.runProbe = async () => {
          const year = new Date().getFullYear()
          // Simulate startup prefetch before the user ever opens this page.
          await Promise.all([
            client.prefetchQuery({ queryKey: queryKeys.ipoUpcoming, queryFn: () => api.ipoUpcoming({}), staleTime: queryFreshness(queryKeys.ipoUpcoming) }),
            client.prefetchQuery({ queryKey: queryKeys.ipoCompleted(year), queryFn: () => api.ipoCompleted({}), staleTime: queryFreshness(queryKeys.ipoCompleted(year)) })
          ])
          createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><IpoPage onStatusChange={() => {}} /></QueryClientProvider>)
          await settle()
          check(window.upcomingCalls === 1 && window.completedCalls === 1, 'Opening a startup-loaded page must not fetch again')
          check(text().includes('Class of ' + year), 'Class panel missing')
          check(panel('Class of ' + year).innerText.includes('+10.0%'), 'Median return missing or wrong')
          check(panel('Class of ' + year).innerText.includes('3 of 4 at or above issue'), 'Breadth line missing or wrong')
          check(panel('Aftermarket').innerText.includes('Gain Company') && panel('Aftermarket').innerText.includes('Blank Acquisition Corp'), 'Aftermarket rows missing')

          const pipe = panel('Pipeline')
          check(pipe.innerText.includes('Scheduled Company'), 'Scheduled IPO should be the default pipeline view')
          check(!pipe.innerText.includes('Waiting Company'), 'Filed-only rows must not mix with scheduled listings')
          buttons().find(b => b.innerText.includes('Terms set')).click()
          await settle()
          check(pipe.innerText.includes('Terms Company') && pipe.innerText.includes('$20.0M'), 'Terms stage should list the band and implied raise')
          buttons().find(b => b.innerText.includes('Filed') && b.closest('.ipo-stages')).click()
          await settle()
          check(pipe.innerText.includes('Waiting Company') && pipe.innerText.includes('not a confirmed IPO'), 'Filed-only rows must carry the filing caveat')

          button('SPACs').click()
          await settle()
          check(panel('Aftermarket').innerText.includes('Blank Acquisition Corp') && !panel('Aftermarket').innerText.includes('Gain Company'), 'SPAC filter should narrow the aftermarket')
          button('All deals').click()
          await settle()

          const january = buttons().find(b => (b.getAttribute('aria-label') || '').startsWith('Jan:'))
          january.click()
          await settle()
          check(panel('Aftermarket').innerText.includes('Gain Company') && !panel('Aftermarket').innerText.includes('Loss Company'), 'Month filter should narrow the aftermarket')
          check(button('Clear month filter Jan'), 'Active month filter needs a clear chip')
          button('Clear month filter Jan').click()
          await settle()
          check(panel('Aftermarket').innerText.includes('Loss Company'), 'Clearing the month filter restores rows')

          button('Copy pipeline').click()
          await settle()
          check(window.copied.includes('TBD\t') && window.copied.includes('Filed'), 'Copy loses pending filing information')
          const sources = buttons().filter(b => b.textContent === 'Source')
          sources[1].click()
          check(window.opened === 'https://stockanalysis.com/ipos/filings/', 'Wrong source link')

          // Explicit refreshes go through the global reload (F5), never a page-level button.
          check(!button('Refresh'), 'IPO must not add its own Refresh button')
          // Same path as the title-bar reload (prefetch.ts): mark each page key, then refetch it.
          const reload = async () => {
            const keys = [queryKeys.ipoUpcoming, queryKeys.ipoCompleted(year)]
            keys.forEach(key => markReloadQuery(key, true))
            try { await Promise.all(keys.map(key => client.refetchQueries({ queryKey: key, exact: true }))) }
            finally { keys.forEach(key => markReloadQuery(key, false)) }
          }
          window.forcedUpcoming = window.forcedCompleted = undefined
          await reload()
          await settle()
          check(window.forcedUpcoming === true && window.forcedCompleted === true, 'The global reload must force both independent feeds')
          window.fail = true
          await reload()
          await settle()
          check(!/stale|refresh failed/i.test(text()), 'Retained IPO rows must not show saved-data warning banners')
          check(text().includes('Waiting Company') && text().includes('Gain Company'), 'Failure erased available rows')

          check(document.documentElement.scrollWidth <= innerWidth, 'Page overflows sideways')
          const frame = document.querySelector('.ipo-frame')
          check(frame.scrollHeight <= frame.clientHeight + 1, 'Desktop layout should fit one viewport without page scroll')
          for (const name of ['Class of ' + year, 'Aftermarket', 'Pipeline']) {
            const box = panel(name).getBoundingClientRect()
            check(box.right <= innerWidth && box.bottom <= innerHeight, name + ' panel outside viewport')
          }
          check(panel('Aftermarket').getBoundingClientRect().height >= 300, 'Aftermarket table collapsed')
          return 'PASS: startup-prefetched page, class summary, pipeline stages, SPAC and month filters, copy, source, forced global reload, no page Refresh button, failed reload and single-viewport fit'
        }
      `,
    },
    bundle: true, jsx: 'automatic', write: false, format: 'iife', outfile: join(directory, 'renderer.js'),
    alias: { '@': join(root, 'src'), '@shared': join(root, 'electron/shared') },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  for (const file of bundle.outputFiles) await writeFile(file.path, file.contents)
  await writeFile(join(directory, 'index.html'), `
    <html><head><link rel="stylesheet" href="theme.css"></head><body><div id="root" style="height:calc(100vh - 70px);width:calc(100vw - 220px);display:flex;min-width:0"></div>
    <script>
      window.upcomingCalls = 0; window.completedCalls = 0;
      const year = new Date().getFullYear();
      const base = { source: 'StockAnalysis Pending IPO Filings', sourceUrl: 'https://stockanalysis.com/ipos/filings/', fetchedAt: Date.now(), fromCache: false, cacheAgeSeconds: 0, stale: false, warning: '' };
      const common = { exchange: '--', priceRange: '-', sharesOffered: '-', dealSize: '--', marketCap: '--', revenue: '--' };
      const rows = [
        { ...common, date: '', dateDisplay: 'TBD', filingDate: year + '-01-01', symbol: 'WAIT', company: 'Waiting Company' },
        { ...common, date: '', dateDisplay: 'TBD', filingDate: year + '-01-02', symbol: 'TERM', company: 'Terms Company', priceRange: '$4.00 - $6.00', sharesOffered: '4,000,000' },
        { ...common, date: year + '-12-31', dateDisplay: 'Dec 31, ' + year, symbol: 'NEXT', company: 'Scheduled Company', priceRange: '$10.00', sharesOffered: '2,000,000' }
      ];
      const priced = (month, symbol, company, ipoPrice, currentPrice, returnPct) => ({ date: year + '-' + month + '-02', dateDisplay: month + ' 02', symbol, company, ipoPrice, currentPrice, returnPct });
      const completedRows = [
        priced('02', 'LOSS', 'Loss Company', '$20.00', '$18.00', '-10.00%'),
        priced('01', 'BLNK', 'Blank Acquisition Corp', '$10.00', '$10.00', '0.00%'),
        priced('01', 'GAIN', 'Gain Company', '$10.00', '$12.00', '20.00%'),
        priced('01', 'MOON', 'Moon Company', '$10.00', '$25.00', '150.00%'),
      ];
      const envelope = data => ({ data, meta: { source: data.source, fetchedAt: Date.now(), freshness: 'fresh' }, errors: [] });
      window.api = {
        ipoUpcoming: async request => {
          window.upcomingCalls++; window.forcedUpcoming = request.force;
          const result = envelope({ ...base, rows, endDate: year + '-12-31', estimatedDates: true });
          if (window.fail) {
            result.data.stale = true; result.data.warning = 'All upstream calendars unavailable';
            result.meta.freshness = 'stale'; result.errors = [{ source: 'ipo', reason: result.data.warning }];
          }
          return result;
        },
        ipoCompleted: async request => {
          window.completedCalls++; window.forcedCompleted = request.force;
          return envelope({ ...base, source: 'StockAnalysis Completed IPOs', sourceUrl: 'https://stockanalysis.com/ipos/' + year + '/', year, rows: completedRows });
        },
        writeClipboard: async content => { window.copied = content },
        openExternal: async url => { window.opened = url }
      };
    </script><script src="renderer.js"></script></body></html>
  `)
  await writeFile(join(directory, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron');
    const fs = require('fs');
    app.setPath('userData', ${JSON.stringify(join(directory, 'userData'))});
    app.whenReady().then(async () => {
      const window = new BrowserWindow({ show: false, width: 1600, height: 1000, webPreferences: { backgroundThrottling: false } });
      try {
        await window.loadFile(${JSON.stringify(join(directory, 'index.html'))});
        console.log(await window.webContents.executeJavaScript('window.runProbe().catch(error => { throw Error(error.stack) })'));
        fs.writeFileSync(${JSON.stringify(screenshot)}, (await window.webContents.capturePage()).toPNG());
        app.exit(0);
      } catch (error) { console.error(error); app.exit(1); }
    });
  `)
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: directory, LOCALAPPDATA: directory }
  delete env.ELECTRON_RUN_AS_NODE
  const result = await new Promise<{ code: number | null; output: string }>((resolveRun, reject) => {
    const child = spawn(require('electron') as string, [join(directory, 'main.cjs')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const timer = setTimeout(() => { child.kill(); reject(new Error('IPO UI probe timed out')) }, 40_000)
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('exit', code => { clearTimeout(timer); resolveRun({ code, output }) })
  })
  assert.equal(result.code, 0, result.output)
  console.log(result.output.trim())
  console.log(`Screenshot: ${screenshot}`)
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
