import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const directory = await mkdtemp(join(tmpdir(), 'budget-dashboard-ui-'))
const bundle = await build({
  stdin: {
    resolveDir: resolve(import.meta.dirname, '..'), loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client'
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
      import { MacroBar } from './src/components/dashboard/MacroBar'
      import { useMacroCharts } from './src/api/dashboardQueries'
      import { createBatchedEquityUpdates } from './src/api/equityStream'
      import { markReloadQuery } from './src/api/pageProgress'
      import { queryKeys } from './src/api/client'
      import { MACRO_SYMBOLS, OPTION_BUCKETS } from './electron/shared/contract'
      import { DashboardPage } from './src/pages/DashboardPage'
      import { mobileTelegramKey } from './src/mobile/MobileShell'
      import { useDashboard } from './src/stores/dashboard'
      import { NEWS_REFRESH_MS } from './src/api/refreshRates'
      import { heatColor } from './src/components/charts/Treemap'
      import { PositionsTable } from './src/components/portfolio/PositionsTable'
      import { buildPositionRows } from './electron/shared/portfolioMath'
      const check = (value, message) => { if (!value) throw Error(message) }
      const settle = () => new Promise(resolve => setTimeout(resolve, 150))
      const client = new QueryClient({defaultOptions: {queries: {retry: false}}})
      const calls = []
      const fixture = symbol => ({data: {symbol, candles: Array.from({length: 40}, (_, i) => ({close: 100 + Math.sin(i) * 5 + i / 3}))}, meta: {freshness: 'fresh'}})
      window.api.chart = async request => { calls.push(request); return fixture(request.symbol) }
      const macro = Object.fromEntries(MACRO_SYMBOLS.map((entry, i) => [entry.label, {price: 100 + i, change: i % 2 ? -0.5 : 0.5}]))
      function Shell() {
        const charts = useMacroCharts()
        return <MacroBar macro={macro} loading={false} charts={charts} />
      }
      const root = createRoot(document.getElementById('root'))
      window.checkLayout = () => {
        check(document.documentElement.scrollWidth <= innerWidth, 'Horizontal overflow')
        for (const svg of document.querySelectorAll('svg')) {
          check(svg.getBoundingClientRect().height >= 20, 'Collapsed sparkline')
          const points = svg.querySelector('polyline').getAttribute('points')
          check(!/NaN|Infinity/.test(points), 'Invalid chart coordinates')
        }
        return 'PASS: layout at ' + innerWidth
      }
      window.checkDashboardLayout = () => {
        const left = document.querySelector('.dashboard-holdings').getBoundingClientRect()
        const agentPanel = document.querySelector('.dashboard-agents-column')
        const center = agentPanel.getBoundingClientRect()
        const rightPanel = document.querySelector('.dashboard-heatmap-column')
        const right = rightPanel.getBoundingClientRect()
        check(document.documentElement.scrollWidth <= innerWidth, 'Dashboard 2 horizontal overflow')
        check(center.height > 300, 'Central Agents pane collapsed')
        check(!document.querySelector('.dashboard-macro'), 'Dashboard 2 must not show SPY/DXY/VIX/GLD/WTI sparklines')
        check(!document.querySelector('.dashboard-options, .dashboard-options-column, [aria-label="Options ticker"]'), 'Dashboard 2 must not show options panels or obsolete ticker controls')
        check(agentPanel.querySelector('.agents-embedded textarea'), 'Agents must occupy the center pane')
        check(agentPanel.scrollWidth <= agentPanel.clientWidth, 'Embedded Agents horizontal overflow')
        check(agentPanel.querySelector('.agents-composer').getBoundingClientRect().bottom <= center.bottom + 1, 'Keep the Agents composer inside its panel')
        const composer = agentPanel.querySelector('.agents-composer').getBoundingClientRect()
        check(Math.abs(composer.left - center.left - 9) <= 1 && Math.abs(center.right - composer.right - 9) <= 1, 'Agents composer must fill the center pane with equal margins')
        check(rightPanel.querySelector('section h2').textContent === 'Portfolio Heatmap', 'Portfolio heatmap must occupy the right pane')
        check(rightPanel.scrollWidth <= rightPanel.clientWidth, 'Heatmap panel horizontal overflow')
        check(rightPanel.querySelector('.portfolio-heatmap-map').getBoundingClientRect().height >= 100, 'Heatmap tiles must retain usable height')
        check(!document.body.textContent.includes('Live News Feed'), 'Dashboard 2 must no longer show a live news feed')
        const pie = document.querySelector('.dashboard-holdings .dashboard-portfolio-pie')
        check(pie && pie.querySelector('svg path'), 'Portfolio pie must replace analyst targets below holdings')
        check(!document.querySelector('.dashboard-holdings').textContent.includes('Analyst Price Targets'), 'Remove Dashboard 2 analyst targets')
        check(pie.scrollWidth <= pie.clientWidth, 'Portfolio pie horizontal overflow')
        const pieSvg = pie.querySelector('svg').getBoundingClientRect()
        const pieBounds = pie.getBoundingClientRect()
        check(pieSvg.height >= 100 && pieSvg.bottom <= pieBounds.bottom, 'Pie chart must fit inside its panel')
        if (innerWidth > 1200) {
          check(left.right < center.left && center.right < right.left, 'Agents must be between holdings and the portfolio heatmap')
          check(Math.abs(center.top - left.top) < 2 && Math.abs(right.top - left.top) < 2, 'No empty macro strip above heatmap or Agents')
        }
        return 'PASS: Dashboard 2 layout at ' + innerWidth
      }
      window.runDashboard2Probe = async () => {
        root.render(null); await settle()
        const envelope = data => ({data, meta: {freshness: 'fresh', fetchedAt: Date.now(), source: 'fixture'}, errors: []})
        const books = ['AAPL', 'MSFT'].map(ticker => ({id: ticker, name: ticker + ' Portfolio', tickers: [ticker], holdings: {[ticker]: {ticker, shares: 1, avgPrice: 90, includeInWeight: true}}, cashBalance: 100, includeCashInWeight: true, marginDebt: 0, options: [], readOnly: false}))
        useDashboard.setState({symbol: 'AAPL', portfolioId: null, leftWidth: 400, optionsWidth: 320, agentsWidth: 400})
        client.setQueryData(queryKeys.portfolio, envelope({portfolios: books, activeId: 'AAPL', sourcePath: ''}))
        for (const ticker of ['AAPL', 'MSFT']) {
          client.setQueryData(queryKeys.quotes([ticker]), envelope({holdings: {[ticker]: {price: 100, change: 1, absChange: 1}}, macro}))
        }
        const agentState = {portfolioProposal: null, model: null, thinking: null, models: [], connected: false, busy: false, autonomy: false, objective: '', intervalMinutes: 15, runsRemaining: 0, nextRunAt: null, messages: [], error: '', navigation: null}
        client.setQueryData(queryKeys.agents, envelope(structuredClone(agentState)))
        const agentCommands = [], optionsCalls = [], targetCalls = []
        window.api.targets = async request => { targetCalls.push(request); return envelope({targets: []}) }
        let agentReads = 0
        window.api.agentsStatus = async () => { agentReads++; return envelope(agentState) }
        window.api.agentsCommand = async command => {
          agentCommands.push(command)
          if (command.type === 'connect') agentState.connected = true
          if (command.type === 'send') agentState.messages.push(
            {id: 'user', role: 'user', text: command.text, at: Date.now()},
            {id: 'reply', role: 'assistant', text: '## Portfolio research ready\\n\\nReview your **holdings** and news together.', at: Date.now()})
          return envelope(structuredClone(agentState))
        }
        window.api.options = async request => { optionsCalls.push(request); return envelope({buckets: []}) }
        client.removeQueries({queryKey: ['chart']})
        const chartCallsBefore = calls.length
        const newsCalls = [], intervals = [], returnCalls = []
        let reported, finishHistory
        window.api.onPortfolioChanged = () => () => {}
        window.api.news = async request => { newsCalls.push(request); return envelope({items: []}) }
        window.api.returns = async request => {
          returnCalls.push(request)
          if (request.window === '1d') await new Promise(resolve => { finishHistory = resolve })
          return request.window === '1w'
            ? {data: {returns: {}}, meta: {freshness: 'failed', fetchedAt: Date.now(), failureReason: 'Test heatmap history unavailable'}, errors: []}
            : { ...envelope({returns: Object.fromEntries(request.tickers.map(ticker => [ticker, 5]))}),
                meta: {source: 'yahoo history', freshness: 'cached', fetchedAt: Date.now(), asOf: Date.now() - 3600000, cacheAgeSeconds: 3600} }
        }
        const originalInterval = window.setInterval
        window.setInterval = (callback, delay, ...args) => {
          if (delay === NEWS_REFRESH_MS) intervals.push(callback)
          return originalInterval(callback, delay, ...args)
        }
        const render = () => root.render(<QueryClientProvider client={client}><div data-page-id="dashboard-2" className="flex h-full flex-col"><DashboardPage newsFocused onStatusChange={panels => { reported = panels }} /></div></QueryClientProvider>)
        render(); await settle()
        window.setInterval = originalInterval
        check(newsCalls.length === 0 && intervals.length === 0, 'Removed news feed must not fetch or install a polling timer')
        check(returnCalls.length === 0, 'Live heatmap must use startup quotes without fetching history on first visit')
        const heatmap = document.querySelector('.dashboard-portfolio-heatmap')
        check(heatmap.querySelector('[title="AAPL  +1.00%"]'), 'Warm quote changes must render as portfolio heatmap tiles')
        check(!heatmap.textContent.includes('Sector coverage:'), 'Portfolio heatmap must omit the sector coverage row')
        check(reported.some(panel => panel.label === 'Agents' && panel.envelope), 'Aggregate Agents health with Dashboard 2 holdings')
        check(!reported.some(panel => ['News', 'Options', 'Targets'].includes(panel.label) || panel.label.endsWith('history')), 'Removed panels must not affect Dashboard 2 health')
        check(agentReads === 0 && agentCommands.length === 0, 'Opening embedded Agents must use its startup cache without connecting automatically')
        check(calls.length === chartCallsBefore && optionsCalls.length === 0 && targetCalls.length === 0, 'Removed sparklines, options and targets must not fetch on Dashboard 2')
        const pie = document.querySelector('.dashboard-portfolio-pie')
        check([...pie.querySelectorAll('svg title')].map(title => title.textContent).join('|') === 'AAPL 50.0%|CASH 50.0%', 'Pie uses the selected holdings and counted cash')
        const agentPanel = document.querySelector('.dashboard-agents-column')
        const agentButton = text => [...agentPanel.querySelectorAll('button')].find(button => button.textContent === text)
        agentButton('Connect').click(); await settle()
        check(agentCommands.at(-1).type === 'connect', 'Embedded Agents can connect explicitly')
        const composer = document.getElementById('dashboard-agent-message')
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(composer, 'Review my portfolio news')
        composer.dispatchEvent(new Event('input', {bubbles: true})); await settle()
        agentPanel.querySelector('form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})); await settle()
        check(agentCommands.at(-1).text === 'Review my portfolio news' && agentPanel.querySelector('.agents-prose strong'), 'Embedded chat sends messages and formats replies')
        check(!document.getElementById('agent-message') && document.querySelector('label[for="dashboard-agent-message"]'), 'Embedded form controls have scoped IDs and labels')
        agentButton('Controls').click(); await settle()
        check(!document.getElementById('dashboard-agent-controls').hidden && getComputedStyle(agentPanel.querySelector('.agents-chat')).display === 'none', 'Controls fit inside the narrow Agents pane')
        agentButton('Controls').click(); await settle()
        const heatmapButton = label => [...heatmap.querySelectorAll('button')].find(button => button.textContent === label)
        const map = heatmap.querySelector('.portfolio-heatmap-map')
        const {top: mapTop, height: mapHeight} = map.getBoundingClientRect()
        const checkHeatmapFrame = stage => {
          const {top, height} = map.getBoundingClientRect()
          check(Math.abs(top - mapTop) < 1 && Math.abs(height - mapHeight) < 1, 'Heatmap shifted on ' + stage)
          check(!heatmap.querySelector('[aria-label="Data freshness"]') &&
            !/Snapshot:|Observed:|Snapshot age:|Cache age at retrieval:|Source: yahoo history|Loading .* returns|Data unavailable/i.test(heatmap.textContent),
            'Timeline diagnostics rendered on ' + stage)
        }
        heatmapButton('1D').click(); await settle()
        check(reported.some(panel => panel.label === 'Heatmap returns' && panel.loading), 'Report pending history to diagnostics')
        checkHeatmapFrame('interval loading')
        finishHistory(); await settle()
        check(returnCalls.length === 1 && returnCalls[0].window === '1d' && heatmap.querySelector('[title="AAPL  +5.00%"]'), 'Explicit historical interval updates tile returns')
        checkHeatmapFrame('cached interval result')
        check(reported.some(panel => panel.label === 'Heatmap returns' && panel.enabled && panel.envelope?.meta.freshness === 'cached'), 'Cached history health must reach diagnostics')
        heatmapButton('1W').click(); await settle()
        checkHeatmapFrame('failed interval')
        check(!heatmap.textContent.includes('Test heatmap history unavailable'), 'Provider failure must stay in diagnostics')
        check(reported.some(panel => panel.label === 'Heatmap returns' && panel.error?.message.includes('Test heatmap history unavailable')), 'Report historical heatmap failure details to diagnostics')
        heatmapButton('Live').click(); await settle()
        check(heatmap.querySelector('[title="AAPL  +1.00%"]'), 'Live restores quote changes without another history fetch')
        heatmap.querySelector('[title="AAPL  +1.00%"]').dispatchEvent(new MouseEvent('mouseover', {bubbles: true})); await settle()
        const selector = document.querySelector('.dashboard-holdings select')
        selector.value = 'MSFT'; selector.dispatchEvent(new Event('change', {bubbles: true})); await settle()
        check(heatmap.querySelector('[title="MSFT  +1.00%"]') && !heatmap.querySelector('[title^="AAPL "]'), 'Heatmap follows the selected portfolio using warm quotes')
        check(pie.textContent.includes('MSFT') && !pie.textContent.includes('AAPL'), 'Pie follows the selected portfolio')
        const ticker = document.querySelector('.dashboard-holdings tr[data-row-key="MSFT"] td span')
        check(ticker.textContent === 'MSFT' && ticker.getAnimations().length === 0, 'Loading a portfolio must not trigger a ticker flash')
        const stream = createBatchedEquityUpdates(client)
        const quote = { symbol: 'MSFT', source: 'Finnhub', price: 300, asOf: Date.now(), change: -2, absChange: -6 }
        const publish = update => stream.enqueue({ quotes: [{...quote, ...update}], candles: [] })
        const motionPreference = window.matchMedia
        window.matchMedia = () => ({matches: false})
        publish({}); await settle()
        const rise = ticker.getAnimations()[0]
        check(rise?.effect.getKeyframes()[0].backgroundColor.includes('--color-up'), 'Higher trade price must flash green despite a negative daily move')
        check(pie.querySelector('svg title').textContent === 'MSFT 75.0%', 'Pie updates with quote changes without another request')
        const falling = heatmap.querySelector('[title="MSFT  -2.00%"]')
        const red = document.createElement('div'); red.style.background = heatColor(-2)
        check(falling && falling.style.background === red.style.background, 'Quote updates recolor losing holdings red')
        client.setQueryData(queryKeys.quotes(['MSFT']), envelope({holdings: {MSFT: {...quote, sector: 'Financial Services'}}, macro})); await settle()
        check(ticker.getAnimations()[0] === rise, 'An unchanged price must not restart the flash')
        check(heatmap.textContent.includes('Sector: Financials'), 'Provider sectors must reach tiles and normalize aliases without a new request')
        publish({price: 280, asOf: quote.asOf + 1}); await settle()
        const fall = ticker.getAnimations()[0]
        check(fall?.effect.getKeyframes()[0].backgroundColor.includes('--color-down'), 'Lower trade price must flash red on the same ticker element')
        window.matchMedia = () => ({matches: true})
        publish({price: 290, asOf: quote.asOf + 2}); await settle()
        check(ticker.getAnimations().length === 0, 'Reduced motion must disable ticker flashes')
        window.matchMedia = motionPreference
        stream.stop()
        const unknownBook = {...books[1], tickers: ['UNKNOWNTICKER'], holdings: {UNKNOWNTICKER: {ticker: 'UNKNOWNTICKER', shares: 1, avgPrice: 90, includeInWeight: true}}}
        client.setQueryData(queryKeys.quotes(['UNKNOWNTICKER']), envelope({holdings: {UNKNOWNTICKER: {price: 100, change: 1, absChange: 1}}, macro}))
        client.setQueryData(queryKeys.portfolio, envelope({portfolios: [unknownBook], activeId: 'MSFT'})); await settle()
        check(heatmap.textContent.includes('Sector: Unclassified') && !heatmap.textContent.includes('Sector coverage:'), 'Unresolved sectors remain visible in the selected holding detail')
        client.setQueryData(queryKeys.portfolio, envelope({portfolios: books, activeId: 'MSFT'})); await settle()
        client.setQueryData(queryKeys.quotes(['MSFT']), envelope({holdings: {}, macro})); await settle()
        check(pie.textContent.includes('Priced holdings only') && pie.querySelector('svg title')?.textContent === 'CASH 100.0%' && pie.querySelector('p[title]')?.title.includes('MSFT'), 'Missing prices must not produce a misleading normalized pie')
        check(heatmap.textContent.includes('No market marks available') && !heatmap.querySelector('[title^="MSFT "]'), 'Heatmap must not hide missing valuation coverage')
        client.setQueryData(queryKeys.quotes(['MSFT']), envelope({holdings: {MSFT: {price: 100, change: 1, absChange: 1}}, macro})); await settle()
        client.setQueryData(queryKeys.portfolio, envelope({portfolios: [{...books[1], tickers: [], holdings: {}}], activeId: 'MSFT'})); await settle()
        check(heatmap.textContent.includes('No holdings to map') && newsCalls.length === 0, 'Cash-only portfolio must show an honest empty heatmap and never start news')
        client.setQueryData(queryKeys.portfolio, envelope({portfolios: books, activeId: 'AAPL', sourcePath: ''})); await settle()
        window.checkDashboardLayout()
        agentButton('Exposure').click(); await settle()
        check(agentPanel.textContent.includes('Return on cost'), 'Exposure must open inside the dashboard')
        agentButton('Sectors').click(); await settle()
        check(agentPanel.querySelector('input[type="range"]'), 'Sector shock control is missing')
        agentButton('Show heatmap here').click(); await settle()
        check(document.querySelector('.dashboard-heatmap-column .dashboard-portfolio-pie'), 'Swap allocation charts')
        agentButton('Show pie here').click(); await settle()
        agentButton('Agents').click(); await settle()
        window.checkDashboardLayout()
        return 'PASS: Dashboard 2 portfolio pie, central Agents and right-side portfolio heatmap, live quotes, historical intervals, missing/empty holdings, combined health, portfolio switching and no removed-news requests'
      }
      window.checkMobileDashboard2Layout = () => {
        const viewport = document.querySelector('[data-terminal-content]')
        const stack = viewport.querySelector('.dashboard-2-mobile')
        const panels = [...stack.children]
        check(panels.map(panel => panel.querySelector('h2').textContent).join('|') ===
          'Fixture holdings (2)|Portfolio Pie|Portfolio Heatmap|Agent Chat', 'Mobile Dashboard 2 panel order')
        const boxes = panels.map(panel => panel.getBoundingClientRect())
        check(boxes.every((box, index) => !index || box.top >= boxes[index - 1].bottom), 'Mobile panels must stack without overlap')
        check(boxes.every(box => box.left === boxes[0].left && box.right === boxes[0].right), 'Mobile panels must use the same width')
        check(viewport.scrollWidth <= viewport.clientWidth, 'Mobile Dashboard 2 horizontal overflow')
        check(stack.querySelector('table tbody tr') && stack.querySelector('.dashboard-portfolio-pie svg path'), 'Holdings and pie must render from warm data')
        check(stack.querySelector('.portfolio-heatmap-map').getBoundingClientRect().height >= 192, 'Mobile heatmap must have usable height')
        const chatLink = panels.at(-1).querySelector('a')
        check(chatLink.href === 'https://t.me/fixture_bot' && chatLink.target === '_blank', 'Open the configured Telegram bot')
        check(chatLink.getBoundingClientRect().height >= 44, 'Telegram must have a touch-sized target')
        viewport.scrollTop = viewport.scrollHeight
        check(chatLink.getBoundingClientRect().bottom <= viewport.getBoundingClientRect().bottom, 'Telegram action is reachable by scrolling the dashboard')
        viewport.scrollTop = 0
        return 'PASS: Dashboard 2 mobile order, chart sizing and Agent Chat action at ' + innerWidth
      }
      window.runMobileDashboard2Probe = async () => {
        root.render(null); await settle()
        document.documentElement.setAttribute('data-terminal-mobile', '')
        useDashboard.setState({portfolioId: 'book'})
        const off = {configured: false, enabled: false, receive: false, connected: false, bot: '', chatId: '', error: ''}
        const ready = {bot: 'fixture_bot', telegram: {configured: true, enabled: true, receive: true, connected: true, bot: 'fixture_bot', chatId: '42', error: ''}, error: ''}
        client.setQueryData(mobileTelegramKey, ready)
        const originalFetch = window.fetch
        let telegramReads = 0
        const commands = []
        window.fetch = async (url, init, ...args) => {
          if (url !== '/api/call/mobile:telegram') return originalFetch(url, init, ...args)
          const [command] = JSON.parse(init?.body ?? '[]')
          if (command) { commands.push(command); return Response.json(ready) }
          telegramReads++
          return telegramReads === 1 ? new Response('{}', {status: 503}) : Response.json(ready)
        }
        const noop = () => {}
        try {
          root.render(<QueryClientProvider client={client}><div data-terminal-content className="flex h-full flex-col">
            <div data-page-id="dashboard-2" className="flex min-h-0 flex-1 flex-col"><DashboardPage newsFocused onStatusChange={noop} /></div>
          </div></QueryClientProvider>)
          await settle()
          const chat = document.querySelector('.mobile-agent-chat')
          check(chat.querySelector('a') && telegramReads === 0, 'Warm Telegram profile must avoid a mobile first-visit read')
          client.setQueryData(mobileTelegramKey, {bot: '', telegram: off, error: ''}); await settle()
          const form = chat.querySelector('.agents-telegram form')
          check(!chat.querySelector(':scope > a') && form, 'Unconfigured chat must offer Telegram setup on the phone')
          const [token, chatId] = form.querySelectorAll('input:not([type=checkbox])')
          check(form.querySelector('a[href="https://t.me/userinfobot"]') && chatId.placeholder.includes('@userinfobot'), 'Setup must explain where to find the numeric user ID')
          const [, receive] = form.querySelectorAll('input[type=checkbox]')
          check(receive.checked, 'Phone setup must receive research questions by default')
          const type = (input, value) => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
            input.dispatchEvent(new Event('input', {bubbles: true}))
          }
          type(token, '123456:fixture-token-abcdefghijklmnop'); type(chatId, '42'); await settle()
          form.requestSubmit(); await settle(); await settle()
          check(commands.length === 1 && commands[0].type === 'telegramConfigure' && commands[0].chatId === '42' && commands[0].receive === true, 'Phone setup must send one configure command to the computer')
          check(chat.querySelector('a')?.href === 'https://t.me/fixture_bot' && !chat.querySelector('.agents-telegram'), 'Successful phone setup must show the Telegram action')
          // A failed lookup keeps a known bot's action; without one it offers a retry.
          client.setQueryData(mobileTelegramKey, {bot: '', telegram: off, error: ''}); await settle()
          await client.invalidateQueries({queryKey: mobileTelegramKey}); await settle()
          const retry = chat.querySelector('button')
          check(retry?.textContent.trim() === 'Try again', 'Failed Telegram lookup must offer a retry')
          retry.click(); await settle()
          check(chat.querySelector('a') && telegramReads === 2, 'Retry must restore the Telegram action')
          return window.checkMobileDashboard2Layout()
        } finally { window.fetch = originalFetch }
      }
      window.checkDashboardLiteLayout = () => {
        const page = document.querySelector('.dashboard-lite')
        const chart = page.querySelector('.dashboard-lite-chart')
        const options = page.querySelector('.dashboard-lite-options')
        const portfolio = page.querySelector('.dashboard-lite-portfolio')
        const news = page.querySelector('.dashboard-lite-news')
        const bounds = page.getBoundingClientRect()
        check(chart.getBoundingClientRect().right <= options.getBoundingClientRect().left, 'Chart and options must sit side by side')
        check(portfolio.getBoundingClientRect().top >= chart.getBoundingClientRect().bottom, 'Portfolio must sit below the chart')
        check(news.getBoundingClientRect().bottom <= bounds.bottom && page.scrollWidth <= page.clientWidth, 'All Lite panels must fit the viewport')
        check(chart.querySelector('canvas') && chart.querySelector('canvas').getBoundingClientRect().height > 110, 'Price chart must have a readable candle area')
        check(options.querySelectorAll('table').length === 1 && options.querySelectorAll('tbody tr').length === 10, 'Show one expiry table at a time')
        check(page.querySelectorAll('.dashboard-lite-market svg').length === 5, 'Keep all five market sparklines')
        return 'PASS: Dashboard Lite layout at ' + innerWidth + ' × ' + innerHeight
      }
      window.runDashboardLiteProbe = async () => {
        root.render(null); await settle()
        const envelope = data => ({ data, meta: { freshness: 'fresh', fetchedAt: Date.now(), source: 'fixture' }, errors: [] })
        const tickers = ['AAPL', 'MSFT']
        const book = { id: 'book', name: 'Fixture holdings', tickers, holdings: Object.fromEntries(tickers.map(ticker =>
          [ticker, { ticker, shares: 1, avgPrice: 90, includeInWeight: true }])),
          cashBalance: 100, includeCashInWeight: true, marginDebt: 0, options: [], readOnly: false }
        const makeChart = ({symbol, timeframe}) => envelope({
          symbol, timeframe, interval: timeframe === '1 Week' ? '1wk' : '1d',
          stats: { symbol, longName: symbol + ' Corp.', currency: 'USD', price: 126, change: 1, absChange: 1 },
          candles: Array.from({length: 70}, (_, i) => {
            const close = 100 + Math.sin(i / 2) * 5 + i / 3
            return { time: 1760000000 + i * 86400, open: close - (i % 3 - 1), high: close + 2, low: close - 2, close, volume: 500000 * (i % 5 + 1) }
          }), indicators: {
            ma200: [{ time: 1760000000 + 69 * 86400, value: 105 }],
            rsi: [{ time: 1760000000 + 69 * 86400, value: 54.25 }],
            rsiMa: [{ time: 1760000000 + 69 * 86400, value: 51.75 }],
          },
        })
        const makeOptions = symbol => envelope({ symbol, buckets: OPTION_BUCKETS.map(({key, label}, i) =>
          ({ key, label, expiration: '2026-12-' + (4 + i * 7), rows: Array.from({ length: 10 }, (_, rank) => ({
            ticker: symbol, type: rank % 2 ? 'Put' : 'Call', strike: 115 + i * 5 + rank,
            lastPrice: 2 + i, volume: 12000 - rank, openInterest: 13000,
          })) })) })
        useDashboard.setState({ symbol: 'AAPL', timeframe: '1 Day', portfolioId: null, autoFollow: true,
          indicators: { volume: true, rsi: true, ma200: true } })
        const chartReads = []
        const exports = []
        const opened = []
        window.api.chart = async request => { chartReads.push(request); return makeChart(request) }
        window.api.options = async request => makeOptions(request.symbol)
        window.api.saveText = async (...args) => { exports.push(args); return true }
        window.api.openExternal = async url => { opened.push(url); return true }
        client.setQueryData(queryKeys.portfolio, envelope({ portfolios: [book], activeId: book.id, sourcePath: '' }))
        client.setQueryData(queryKeys.quotes(tickers), envelope({ holdings: { AAPL: { price: 126, change: 1 }, MSFT: { price: 137, change: 2 } }, macro }))
        client.setQueryData(queryKeys.targets(tickers), envelope({ targets: tickers.map(ticker => ({ ticker, current: 126, target: 150, upside: 19, unavailableReason: '' })) }))
        client.setQueryData(queryKeys.news(tickers), envelope({ items: [
          { id: 'article', ticker: 'AAPL', title: 'Fixture portfolio headline', source: 'Fixture', publishedAt: Date.now(), url: 'https://example.com/article' },
        ] }))
        for (const symbol of [...MACRO_SYMBOLS.map(entry => entry.symbol), ...tickers]) {
          client.setQueryData(queryKeys.chart(symbol, '1 Day'), makeChart({symbol, timeframe: '1 Day'}))
        }
        client.setQueryData(queryKeys.options('AAPL'), makeOptions('AAPL'))
        const render = lite => root.render(<QueryClientProvider client={client}><div className="flex h-full flex-col"><DashboardPage lite={lite} onStatusChange={() => {}} /></div></QueryClientProvider>)
        render(false); await settle()
        check(document.querySelector('.dashboard-holdings') && document.querySelectorAll('.dashboard-options section').length === 3, 'Keep Dashboard 1 layout and all three expiry tables')
        const dashboardChart = document.querySelector('.dashboard-chart .dashboard-price-chart')
        const chartButton = text => [...dashboardChart.querySelectorAll('button')].find(button => button.textContent === text)
        const indicatorValues = () => dashboardChart.querySelector('[aria-label="Indicator values"]').textContent
        check(dashboardChart.querySelector('canvas')?.getBoundingClientRect().height > 160, 'Dashboard 1 chart must have a readable candle area')
        check(indicatorValues().includes('MA200 $105.00') && indicatorValues().includes('RSI(14) 54.25') &&
          indicatorValues().includes('RSI MA(14) 51.75'), 'Dashboard 1 chart must retain its technical readouts')
        chartButton('RSI').click(); await settle()
        check(chartButton('RSI').getAttribute('aria-pressed') === 'false' && !indicatorValues().includes('RSI(14)'), 'RSI must toggle its readouts')
        chartButton('RSI').click(); await settle()
        chartButton('Volume').click(); await settle()
        check(chartButton('Volume').getAttribute('aria-pressed') === 'false', 'Volume toggle must stay independent')
        chartButton('Volume').click(); await settle()
        chartButton('200 MA').click(); await settle()
        check(!indicatorValues().includes('MA200') && chartButton('200 MA').getAttribute('aria-pressed') === 'false', '200 MA must toggle its overlay and readout')
        chartButton('200 MA').click(); await settle()
        check(chartReads.length === 0, 'Toggling indicators must not fetch history')
        check(chartButton('Auto').getAttribute('aria-pressed') === 'true', 'Keep Dashboard 1 auto-follow')
        chartButton('Export Top Options').click()
        check(exports[0]?.[0] === 'AAPL_top_options.csv' && exports[0]?.[1].includes('4 Weeks'), 'Keep Dashboard 1 options export')
        render(true); await settle()
        window.checkDashboardLiteLayout()
        check(chartReads.length === 0, 'Do not fetch prepared chart data on first visit')
        const page = document.querySelector('.dashboard-lite')
        const button = text => [...page.querySelectorAll('button')].find(button => button.textContent === text)
        button('2 Weeks').click(); await settle()
        check(page.querySelector('.dashboard-lite-option-context').textContent.includes('2026-12-11'), 'The expiry selector must update the displayed date')
        button('Export CSV').click()
        check(exports[1]?.[0] === 'AAPL_top_options.csv' && exports[1]?.[1].includes('4 Weeks'), 'Export the options across all three expiries')
        button('Auto-follow').click(); await settle()
        check(!page.querySelector('.dashboard-lite-portfolio button.dashboard-lite-ticker'), 'Auto-follow off must leave the chart independent of holdings')
        button('Auto-follow').click(); await settle()
        button('MSFT').click(); await settle()
        check(page.querySelector('.dashboard-price-chart-instrument h2').textContent === 'MSFT' && page.querySelector('.dashboard-lite-option-context strong').textContent === 'MSFT', 'Selecting a holding updates chart and options')
        button('Price targets').click(); await settle()
        check(page.querySelector('.dashboard-lite-targets table').textContent.includes('Upside'), 'Targets should use the portfolio panel')
        page.querySelector('[aria-label="1 Week"]').click(); await settle()
        check(chartReads.some(request => request.symbol === 'MSFT' && request.timeframe === '1 Week'), 'Candle interval changes load the selected symbol')
        button('RSI').click(); await settle()
        check(button('RSI').getAttribute('aria-pressed') === 'false', 'Chart indicator does not toggle')
        page.querySelector('.dashboard-lite-news li button').click()
        check(opened[0] === 'https://example.com/article', 'News should open the selected article')
        return 'PASS: shared chart, Dashboard 1 indicator panes and readouts, Dashboard Lite warm data, expiry tabs, CSV, holding selection, targets, timeframe and news'
      }
      window.runProbe = async () => {
        for (const entry of MACRO_SYMBOLS) client.setQueryData(queryKeys.chart(entry.symbol, '1 Day'), fixture(entry.symbol))
        root.render(<QueryClientProvider client={client}><Shell /></QueryClientProvider>)
        await settle()
        check(calls.length === 0, 'Warm cache must avoid first-visit fetches')
        check(document.querySelectorAll('svg').length === 5, 'Five macro sparklines')
        for (const svg of document.querySelectorAll('svg')) {
          check(svg.getAttribute('aria-label').includes('30 trading sessions'), 'History range label')
          check(svg.querySelector('polyline').getAttribute('points').split(' ').length === 30, 'Last 30 closes')
        }
        await Promise.all(MACRO_SYMBOLS.map(async ({ symbol }) => {
          const queryKey = queryKeys.chart(symbol, '1 Day')
          markReloadQuery(queryKey, true)
          try { await client.refetchQueries({ queryKey, exact: true }) }
          finally { markReloadQuery(queryKey, false) }
        }))
        await settle()
        check(calls.length === 5 && calls.every(call => call.force), 'F5 refreshes every sparkline')
        root.render(<MacroBar macro={macro} loading={false} charts={MACRO_SYMBOLS.map((entry, i) => ({data: { ...fixture(entry.symbol), meta: {freshness: 'stale'} }, isLoading: false, isError: false}))} />)
        await settle()
        check(document.querySelectorAll('svg').length === 5 && !document.body.textContent.includes('Stale history'), 'Retain stale charts without yellow text')
        check(document.querySelectorAll('[title*="stale"]').length === 5, 'Stale history remains available in tooltips')
        root.render(<MacroBar macro={macro} loading={false} charts={MACRO_SYMBOLS.map(() => ({isLoading: true, isError: false}))} />)
        await settle()
        check(document.body.textContent.includes('Loading history'), 'Visible loading state')
        root.render(<MacroBar macro={macro} loading={false} charts={MACRO_SYMBOLS.map(() => ({isLoading: false, isError: true}))} />)
        await settle()
        check(document.body.textContent.includes('History unavailable'), 'Visible failure state')
        root.render(<MacroBar macro={macro} loading={false} charts={MACRO_SYMBOLS.map(entry => ({data: { ...fixture(entry.symbol), data: {candles: [{close: 100}, {close: NaN}, {close: 100}]} }, isLoading: false, isError: false}))} />)
        await settle(); window.checkLayout()
        const pegTickers = ['PEGHIGH', 'PEGLOW', 'PEGMISSING', 'PEGFUND', 'PEGONE', 'PEGBELOW', 'PEGABOVE', 'PEGZERO']
        const pegBook = {id: 'peg', name: 'PEG', readOnly: false, tickers: pegTickers,
          holdings: Object.fromEntries(pegTickers.map(ticker => [ticker, {ticker, shares: 1, avgPrice: 90, includeInWeight: true}])),
          cashBalance: 0, marginDebt: 0, options: [], includeCashInWeight: true}
        const pegQuotes = Object.fromEntries(pegTickers.map(ticker => [ticker, {symbol: ticker, price: 100, change: 1, absChange: 1}]))
        const pegFacts = Object.fromEntries(pegTickers.map((ticker, index) => [ticker, {ticker,
          quoteType: index === 3 ? 'ETF' : 'EQUITY', size: 1e10, sizeType: 'marketCap', targetMeanPrice: 120,
          trailingPe: [30.125, -12.5, null, 99, 20, 15, 25, 0][index],
          forwardPe: [22.875, -8.25, null, 99, 18, 10, 20, 0][index],
          pegRatio: [2.345, -0.75, null, null, 1, 0.75, 1.01, 0][index]}]))
        const noop = () => {}
        root.render(<PositionsTable portfolio={pegBook} rows={buildPositionRows(pegBook, pegQuotes, pegFacts)} loading={false}
          onSetShares={noop} onSetAvgPrice={noop} onToggleWeight={noop} />)
        await settle()
        const pegHeader = [...document.querySelectorAll('th')].find(header => header.textContent.includes('PEG Ratio'))
        check(pegHeader, 'Portfolio stock table must include PEG Ratio')
        const pegColumn = [...pegHeader.parentElement.children].indexOf(pegHeader)
        const headers = [...pegHeader.parentElement.children]
        check(headers[pegColumn - 2].textContent.includes('Current P/E') && headers[pegColumn - 1].textContent.includes('Forward P/E'), 'Current P/E and Forward P/E must appear immediately before PEG Ratio')
        for (const [offset, high, low] of [[-2, '30.13', '-12.50'], [-1, '22.88', '-8.25']]) {
          const cell = ticker => [...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes(ticker)).children[pegColumn + offset].textContent
          check(cell('PEGHIGH') === high && cell('PEGLOW') === low && cell('PEGZERO') === '0.00', 'P/E values must use two decimals and preserve negatives and zero')
          check(cell('PEGMISSING') === '--' && cell('PEGFUND') === 'N/A', 'Missing stock P/E and fund inapplicability must be distinct')
          headers[pegColumn + offset].click(); await settle()
          check(document.querySelector('tbody tr').textContent.includes('PEGHIGH'), 'P/E sorts numerically descending')
          check([...document.querySelectorAll('tbody tr')].slice(-2).every(row => /PEGMISSING|PEGFUND/.test(row.textContent)), 'Missing P/E values stay last descending')
          headers[pegColumn + offset].click(); await settle()
          check(document.querySelector('tbody tr').textContent.includes('PEGLOW'), 'P/E sorts numerically ascending')
          check([...document.querySelectorAll('tbody tr')].slice(-2).every(row => /PEGMISSING|PEGFUND/.test(row.textContent)), 'Missing P/E values stay last ascending')
        }
        const pegCell = ticker => [...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes(ticker)).children[pegColumn].textContent
        check(pegCell('PEGHIGH') === '2.35' && pegCell('PEGLOW') === '-0.75', 'Reported PEG ratios must render with two decimals and preserve negatives')
        check(pegCell('PEGMISSING') === '--' && pegCell('PEGFUND') === 'N/A', 'Missing stock PEG and fund inapplicability must be distinct')
        const pegValue = ticker => [...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes(ticker)).children[pegColumn].querySelector('span')
        check(pegValue('PEGONE').classList.contains('text-up'), 'PEG of exactly 1.0 must be green')
        check(['PEGHIGH', 'PEGABOVE'].every(ticker => pegValue(ticker).classList.contains('text-down')), 'PEG above 1.0 must be red')
        check(['PEGBELOW', 'PEGZERO', 'PEGLOW'].every(ticker => pegValue(ticker).classList.contains('text-green-300')), 'All PEG values below 1.0 must use brighter green')
        check(['PEGMISSING', 'PEGFUND'].every(ticker => pegValue(ticker).classList.contains('text-text-dim')), 'Missing and fund PEG values must remain muted')
        check(getComputedStyle(pegValue('PEGBELOW')).color !== getComputedStyle(pegValue('PEGONE')).color, 'The built stylesheet must render distinct green shades')
        check(document.querySelector('[aria-label="PEGHIGH shares"]') && document.querySelector('[aria-label="PEGHIGH average price"]'), 'PEG column must preserve portfolio editing controls')
        pegHeader.click(); await settle()
        check(document.querySelector('tbody tr').textContent.includes('PEGHIGH'), 'PEG sorts numerically descending')
        check([...document.querySelectorAll('tbody tr')].slice(-2).every(row => /PEGMISSING|PEGFUND/.test(row.textContent)), 'Missing PEG values stay last when sorted descending')
        pegHeader.click(); await settle()
        check(document.querySelector('tbody tr').textContent.includes('PEGLOW'), 'PEG sorts numerically ascending')
        check([...document.querySelectorAll('tbody tr')].slice(-2).every(row => /PEGMISSING|PEGFUND/.test(row.textContent)), 'Missing PEG values stay last in both sort directions')
        root.render(<QueryClientProvider client={client}><Shell /></QueryClientProvider>)
        for (let attempt = 0; attempt < 20 && document.querySelectorAll('svg').length !== 5; attempt++) await settle()
        check(document.querySelectorAll('svg').length === 5, 'Remounted history ready')
        return 'PASS: portfolio Current P/E and Forward P/E before PEG, P/E formatting and numeric sorting, PEG column, threshold colours, distinct green shades, formatting, missing/fund values, numeric sorting and editing; five sparklines, startup cache, F5, stale/loading/failure states and flat/invalid history'
      }
    `,
  },
  bundle: true, jsx: 'automatic', write: false, format: 'iife',
  loader: { '.css': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"' },
  alias: { '@': resolve(import.meta.dirname, '../src'), '@shared': resolve(import.meta.dirname, '../electron/shared') },
})
const assets = resolve(import.meta.dirname, '../out/renderer/assets')
const css = (await readdir(assets)).find(file => file.endsWith('.css'))!
await writeFile(join(directory, 'theme.css'), await readFile(join(assets, css)))
await writeFile(join(directory, 'renderer.js'), bundle.outputFiles[0].text)
await writeFile(join(directory, 'index.html'), '<link rel="stylesheet" href="theme.css"><style>html,body,#root{height:100%}body{margin:0;padding:12px;box-sizing:border-box;background:#0e1520}</style><div id="root"></div><script>window.api={}</script><script src="renderer.js"></script>')
await writeFile(join(directory, 'main.cjs'), `
  const { app, BrowserWindow } = require('electron')
  const { writeFileSync } = require('node:fs')
  app.setPath('userData', ${JSON.stringify(join(directory, 'userData'))})
  app.whenReady().then(async () => {
    const window = new BrowserWindow({show: false, width: 1440, height: 240, webPreferences: {backgroundThrottling: false}})
    try {
      await window.loadFile(${JSON.stringify(join(directory, 'index.html'))})
      console.log(await window.webContents.executeJavaScript('window.runProbe()'))
      await new Promise(resolve => setTimeout(resolve, 250))
      for (const width of [1680, 1000, 700]) {
        window.setSize(width, 240)
        await new Promise(resolve => setTimeout(resolve, 150))
        console.log(await window.webContents.executeJavaScript('window.checkLayout()'))
        writeFileSync(${JSON.stringify(directory)} + '/dashboard-' + width + '.png', (await window.webContents.capturePage()).toPNG())
      }
      window.setSize(1680, 900)
      await new Promise(resolve => setTimeout(resolve, 150))
      console.log(await window.webContents.executeJavaScript('window.runDashboard2Probe()'))
      for (const width of [2560, 1680, 1440, 1280]) {
        window.setSize(width, 900)
        await new Promise(resolve => setTimeout(resolve, 150))
        console.log(await window.webContents.executeJavaScript('window.checkDashboardLayout()'))
        writeFileSync(${JSON.stringify(directory)} + '/dashboard-2-' + width + '.png', (await window.webContents.capturePage()).toPNG())
      }
      window.setSize(1440, 810)
      await new Promise(resolve => setTimeout(resolve, 150))
      console.log(await window.webContents.executeJavaScript('window.runDashboardLiteProbe()'))
      for (const [width, height] of [[1440, 810], [1280, 720], [1000, 640]]) {
        window.setSize(width, height)
        await new Promise(resolve => setTimeout(resolve, 150))
        console.log(await window.webContents.executeJavaScript('window.checkDashboardLiteLayout()'))
        writeFileSync(${JSON.stringify(directory)} + '/dashboard-lite-' + width + '.png', (await window.webContents.capturePage()).toPNG())
      }
      window.setContentSize(402, 874)
      await new Promise(resolve => setTimeout(resolve, 150))
      console.log(await window.webContents.executeJavaScript('window.runMobileDashboard2Probe()'))
      for (const [width, height] of [[320, 640], [874, 402], [1158, 756]]) {
        window.setContentSize(width, height)
        await new Promise(resolve => setTimeout(resolve, 150))
        console.log(await window.webContents.executeJavaScript('window.checkMobileDashboard2Layout()'))
      }
      app.exit(0)
    } catch (error) {console.error(error); app.exit(1)}
  })
`)
const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: directory, LOCALAPPDATA: directory }
delete env.ELECTRON_RUN_AS_NODE
const output = await new Promise<{code: number | null; text: string}>((resolveRun, reject) => {
  const child = spawn(require('electron') as string, [join(directory, 'main.cjs')], {env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']})
  let text = ''
  child.stdout.on('data', chunk => { text += chunk })
  child.stderr.on('data', chunk => { text += chunk })
  const timer = setTimeout(() => { child.kill(); reject(Error('Dashboard UI probe timed out')) }, 30_000)
  child.on('error', error => { clearTimeout(timer); reject(error) })
  child.on('exit', code => { clearTimeout(timer); resolveRun({code, text}) })
})
assert.equal(output.code, 0, output.text)
console.log(output.text.trim())
console.log(`Screenshots: ${directory}`)
