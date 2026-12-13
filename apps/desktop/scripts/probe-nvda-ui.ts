import { runElectronUiProbe } from './lib/electronHarness.js'

await runElectronUiProbe({
  prefix: 'budget-nvda-ui-',
  label: 'NVDA UI probe',
  width: 1400,
  height: 840,
  useContentSize: true,
  rendererCode: `
    import { createRoot } from 'react-dom/client'
    import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
    import { NvdaPage } from './src/pages/NvdaPage'
    import { nvdaFixture } from './scripts/fixtures/nvda'
    import { buildTasks } from './src/api/prefetch'
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
    const check = (value, message) => { if (!value) throw Error(message) }
    const settle = () => new Promise(resolve => setTimeout(resolve, 200))
    const node = selector => document.querySelector(selector)
    const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)
    let calls = 0, lastRequest, navigation, opened, statuses, fails = false
    window.api.nvda = async request => {
      calls++
      lastRequest = request
      const data = nvdaFixture()
      if (fails) data.earnings = null
      return { data, errors: fails ? [{ source: 'fixture', reason: 'HTTP 503', operation: 'nvda-earnings' }] : [],
        meta: { source: 'fixture', fetchedAt: Date.now(), freshness: fails ? 'partial' : 'fresh', failureReason: fails ? 'HTTP 503' : undefined } }
    }
    window.api.openExternal = async url => { opened = url }
    const host = createRoot(node('#root'))
    const render = () => host.render(<QueryClientProvider client={client}><NvdaPage
      onStatusChange={panels => { statuses = panels }} onNavigate={(...args) => { navigation = args }} /></QueryClientProvider>)
    window.runProbe = async () => {
      const tasks = buildTasks(undefined, { hiddenTabs: ['nvda'], favoriteTabs: [] }, { stocks: 'AAPL', fundamentals: 'AAPL' },
        { year: 2026, month: 11, earningsYear: 2026, ipoYear: 2026 })
      const task = tasks.find(task => task.tab === 'nvda')
      check(task, 'Hidden NVDA is absent from startup tasks')
      check(task.refreshIntervalMs === 60 * 60_000, 'NVDA snapshot cadence differs from startup freshness')
      await task.run(client, 7)
      check(lastRequest.background && lastRequest.backgroundOrder === 7, 'Startup priority lost')
      render(); await settle()
      check(calls === 1, 'First visit fetched warmed content again')
      check(node('.nvda-headline').textContent.includes('$115.8B') && node('.nvda-outlook').textContent.includes('$130.0B'), 'Results or guidance missing')
      check(document.querySelectorAll('canvas').length > 0, 'Market chart did not render')
      check([...document.querySelectorAll('.nvda-stack i')].every(item => item.getBoundingClientRect().height > 0), 'One or more revenue platforms are invisible')
      node('.nvda-quarter[aria-label^="Q3 FY2026,"]').click(); await settle()
      check(node('.nvda-economics').textContent.includes('73.4%') && node('.nvda-mix').textContent.includes('$35.1B'), 'Quarter selection did not change mix and economics')
      button('1Y').click(); await settle()
      check(button('1Y').getAttribute('aria-pressed') === 'true' && calls === 1, 'Chart range triggered another data load')
      button('CFO commentary ↗').click()
      check(opened === nvdaFixture().earnings.sourceUrl, 'Source navigation lost the official document')
      for (const [label, tab] of [['Open charts ↗', 'charts'], ['Fundamentals ↗', 'fundamentals'], ['Options ↗', 'options']]) {
        button(label).click(); check(navigation.join(':') === tab + ':NVDA', 'Ticker navigation failed')
      }
      fails = true
      await client.refetchQueries({ queryKey: ['nvda'] }); await settle()
      check(String(statuses[0].error).includes('HTTP 503'), 'Settings lost the provider failure')
      check(node('.nvda-mix').textContent.includes('$35.1B'), 'Refresh erased usable disclosure')
      check(!document.body.innerText.includes('HTTP 503'), 'Provider diagnostics surfaced in the content')
      fails = false
      await client.refetchQueries({ queryKey: ['nvda'] }); await settle()
      host.render(null); await settle()
      const before = calls
      render(); await settle()
      check(calls === before, 'Revisit repeated initial loading')
      return 'PASS: NVDA startup, quarter selection, stock chart, sources, failure retention and revisit'
    }
    window.verifyLayout = fit => {
      const page = node('[data-nvda-page]')
      check(page.scrollWidth <= page.clientWidth + 1, 'Page has horizontal overflow')
      if (fit) check(page.scrollHeight <= page.clientHeight + 1, 'Desktop layout requires scrolling')
      for (const section of page.querySelectorAll('section')) {
        check(section.scrollHeight <= section.clientHeight + 1 && section.scrollWidth <= section.clientWidth + 1, 'Clipped section: ' + section.className)
      }
    }
  `,
  afterLoad: `
    console.log(await win.webContents.executeJavaScript('window.runProbe()'))
    for (const [width, height, fit] of [[1400,840,true],[1240,730,true],[720,790,false],[400,760,false]]) {
      win.setContentSize(width, height)
      await new Promise(resolve => setTimeout(resolve, 140))
      const result = await win.webContents.executeJavaScript('try { window.verifyLayout(' + fit + '); "PASS" } catch (error) { error.message }')
      if (width === 1240) {
        await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
        await new Promise(resolve => setTimeout(resolve, 120))
        fs.writeFileSync(path.join(root, 'out/nvda-smoke.png'), (await win.webContents.capturePage()).toPNG())
      }
      if (result !== 'PASS') throw Error(width + 'x' + height + ': ' + result)
    }
    console.log('PASS: NVDA desktop, compact and narrow layouts')
  `,
})
