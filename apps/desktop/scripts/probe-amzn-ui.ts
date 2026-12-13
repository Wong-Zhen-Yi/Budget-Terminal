import { join } from 'node:path'
import { DESKTOP_ROOT, runElectronUiProbe } from './lib/electronHarness.js'

const screenshot = join(DESKTOP_ROOT, 'out/amzn-smoke.png')
await runElectronUiProbe({
  prefix: 'budget-amzn-ui-',
  label: 'AMZN UI probe',
  width: 1500,
  height: 1050,
  rendererCode: `
    import { createRoot } from 'react-dom/client'
    import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
    import { AmznPage } from './src/pages/AmznPage'
    import { amznFixture } from './scripts/fixtures/amzn'
    import { emptyAmznPayload } from './electron/shared/amzn'
    import { buildTasks } from './src/api/prefetch'
    import { reads } from './src/api/reads'
    import { useRefreshRead } from './src/api/useRead'
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnMount: false, refetchOnWindowFocus: false, gcTime: Infinity } } })
    const check = (value, message) => { if (!value) throw Error(message) }
    const settle = () => new Promise(resolve => setTimeout(resolve, 200))
    const diagnostics = () => client.getQueryCache().getAll().map(query => String(query.state.error ?? '')).join(' ')
    const text = () => document.body.innerText
    const button = label => [...document.querySelectorAll('button')].find(button => button.textContent.toLowerCase() === label.toLowerCase())
    let calls = 0, mode = 'success', lastRequest, opened = '', navigation, releaseLoading
    window.api.amzn = async request => {
      calls++; lastRequest = request
      if (mode === 'waiting') await new Promise(resolve => { releaseLoading = resolve })
      const data = mode === 'failed' ? emptyAmznPayload() : amznFixture()
      if (mode === 'partial') { data.earnings = null; data.progress.earnings = 'unavailable' }
      const errors = mode === 'success' || mode === 'waiting' ? [] : [{ symbol: 'earnings', source: 'fixture', operation: 'amzn-earnings', reason: 'HTTP 503' }]
      return { data, errors, meta: { source: 'AMZN UI fixture', fetchedAt: Date.now(), freshness: mode === 'waiting' || mode === 'success' ? 'fresh' : mode === 'partial' ? 'partial' : mode === 'stale' ? 'stale' : 'failed', failureReason: errors.length ? 'earnings: HTTP 503' : undefined } }
    }
    window.api.openExternal = async url => { opened = url }
    function Page() {
      const refreshRead = useRefreshRead()
      const reload = () => refreshRead(reads.amzn())
      window.reloadAmzn = reload
      return <AmznPage onStatusChange={() => {}} onNavigate={(tab, symbol) => { navigation = [tab, symbol] }} />
    }
    const host = createRoot(document.getElementById('root'))
    const render = () => host.render(<QueryClientProvider client={client}><Page /></QueryClientProvider>)
    window.runProbe = async () => {
      const task = buildTasks(undefined, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' }, { year: 2026, month: 9, earningsYear: 2026, ipoYear: 2026 }).find(task => task.tab === 'amzn')
      await task.run(client, 9)
      check(lastRequest.background && lastRequest.backgroundOrder === 9, 'AMZN did not use startup background priority')
      render(); await settle()
      check(calls === 1, 'First visit re-fetched warmed AMZN content')
      check(text().includes('AMZN · Amazon.com') && text().includes('AWS') && text().includes('Online stores'), 'AMZN headline or segment/category metrics missing')
      check(text().toLowerCase().includes('third quarter 2026') && text().includes('Trailing twelve months'), 'Guidance or cash-flow period missing')
      check(document.querySelectorAll('canvas').length > 0, 'Stock chart did not render')
      for (const chart of document.querySelectorAll('[data-amzn-chart]')) {
        const frame = chart.getBoundingClientRect(), svg = chart.querySelector('svg').getBoundingClientRect()
        check(svg.bottom <= frame.bottom && svg.right <= frame.right, 'Financial chart is clipped by its panel')
      }
      const range = button('3M'); range.click(); await settle()
      check(calls === 1 && document.querySelector('[data-amzn-price-range]').dataset.amznPriceRange === '3M', 'Chart range did not change locally')
      button('Charts').click(); check(navigation.join(':') === 'charts:AMZN', 'Charts navigation lost ticker')
      button('Fundamentals').click(); check(navigation.join(':') === 'fundamentals:AMZN', 'Fundamentals navigation lost ticker')
      button('Investor relations').click(); check(opened.includes('ir.aboutamazon.com'), 'IR link failed')
      button('Earnings release ↗').click(); check(opened.includes('sec.gov/Archives/edgar/data/1018724/'), 'SEC source link failed')
      for (const tab of ['options', 'valuation']) { button(tab).click(); check(navigation.join(':') === tab + ':AMZN', 'Navigation lost AMZN ticker') }
      void window.reloadAmzn().catch(() => {}); await settle(); check(lastRequest.force, 'Refresh did not force service request')
      mode = 'partial'; void window.reloadAmzn().catch(() => {}); await settle()
      check(diagnostics().includes('HTTP 503') && text().includes('Amazon announces second-quarter results'), 'Partial failure hid healthy panels')
      mode = 'stale'; void window.reloadAmzn().catch(() => {}); await settle()
      check(diagnostics().length > 0 && text().includes('Online stores'), 'Stale results disappeared')
      mode = 'failed'; void window.reloadAmzn().catch(() => {}); await settle()
      check(diagnostics().length > 0 && text().includes('Online stores'), 'Failed refresh must retain the snapshot and expose diagnostics')
      mode = 'waiting'; void window.reloadAmzn().catch(() => {}); await settle()
      check(text().includes('Loading AMZN'), 'Refresh activity missing')
      mode = 'success'; releaseLoading(); await settle()
      check(!document.querySelector('[role=alert]'), 'Successful refresh did not recover')
      await window.reloadAmzn(); await settle(); check(lastRequest.force, 'Explicit reload did not force AMZN')
      host.render(null); await settle(); const before = calls; render(); await settle()
      check(calls === before, 'Returning to AMZN triggered initial loading again')
      check(client.getQueryData(['amzn']).meta.freshness === 'fresh' && text().includes('Amazon announces second-quarter results') && !document.querySelector('[role=alert]'), 'Final populated AMZN state did not settle')
      return 'PASS: startup warming, first visit, chart ranges, SEC/IR links, ticker navigation, forced refresh/F5, loading, partial/total outages, recovery and revisit'
    }
  `,
  afterLoad: `
    console.log(await win.webContents.executeJavaScript('window.runProbe()'))
    await new Promise(resolve => setTimeout(resolve, 300))
    await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
    await new Promise(resolve => setTimeout(resolve, 100))
    fs.writeFileSync(${JSON.stringify(screenshot)}, (await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG())
    await win.webContents.executeJavaScript('document.querySelector("[data-amzn-page]").scrollTop = 1000')
    await new Promise(resolve => setTimeout(resolve, 300))
    await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
    await new Promise(resolve => setTimeout(resolve, 100))
    fs.writeFileSync(path.join(root, 'out/amzn-smoke-details.png'), (await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG())
    await win.webContents.executeJavaScript('document.querySelector("[data-amzn-page]").scrollTop = 0')
    win.setSize(720, 850); await new Promise(resolve => setTimeout(resolve, 300))
    if (await win.webContents.executeJavaScript('document.documentElement.scrollWidth > window.innerWidth')) throw Error('AMZN layout overflows at narrow width')
    fs.writeFileSync(path.join(root, 'out/amzn-smoke-narrow.png'), (await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG())
    console.log('PASS: normal and narrow viewport smoke tests')
  `,
})
console.log(`Screenshot: ${screenshot}`)
