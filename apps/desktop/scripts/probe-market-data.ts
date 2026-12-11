/** Market data is asked for by capability, and Yahoo stays behind its shared rate gate. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'

const directory = await mkdtemp(join(tmpdir(), 'budget-terminal-market-'))
process.env.APPDATA = join(directory, 'roaming')
process.env.LOCALAPPDATA = join(directory, 'local')
process.env.BUDGET_TERMINAL_DATA_DIR = join(directory, 'roaming', 'BudgetTerminalElectron')

const { MARKET_CAPABILITIES } = await import('../electron/shared/contracts/index.js')
const market = await import('../electron/services/market/index.js')
const { chartSource, quoteSource } = await import('../electron/services/market/registry.js')
const { yahoo, closeYahooWorker } = await import('../electron/services/yahoo/client.js')
const { rateGate } = await import('../electron/services/yahoo/rateGate.js')
const { cache } = await import('../electron/services/cache.js')

const electron = resolve(import.meta.dirname, '../electron')
const sources = readdirSync(electron, { recursive: true, encoding: 'utf8' })
  .filter(file => file.endsWith('.ts'))
  .map(file => ({ file: file.split(sep).join('/'), text: readFileSync(join(electron, file), 'utf8') }))

try {
  // 1. Providers declare what they offer, and every capability has someone to ask.
  assert.deepEqual(market.marketProviders().map(({ id, capabilities }) => [id, capabilities]), [
    ['yahoo', ['quotes', 'charts', 'fundamentals', 'options']],
    ['finnhub', ['quotes']],
    ['hyperliquid', ['quotes', 'charts']],
    ['coingecko', ['quotes']],
  ])
  for (const capability of MARKET_CAPABILITIES) {
    assert(market.marketProviders().some(provider => provider.capabilities.includes(capability)), `Nothing offers ${capability}`)
  }
  for (const basis of ['session', 'perpetual', 'exchange', 'cryptoSpot', 'cryptoPerpetual'] as const) assert.equal(quoteSource(basis).basis, basis)
  for (const basis of ['perpetual', 'exchange', 'cryptoPerpetual'] as const) assert.equal(chartSource(basis).basis, basis)
  assert.throws(() => quoteSource('unknown' as never), /No market data provider offers unknown quotes/)

  // 2. Every Yahoo adapter call runs inside the shared gate.
  const admitted: string[] = []
  let gated = 0
  const run = rateGate.run
  rateGate.run = ((...args: Parameters<typeof run>) => {
    const [task, ...rest] = args
    return run.call(rateGate, async () => { gated++; try { return await task() } finally { gated-- } }, ...rest)
  }) as typeof run
  const fake = (name: string, value: unknown) => (async () => {
    assert(gated > 0, `yahoo.${name} ran outside the rate gate`)
    admitted.push(name)
    return value
  })
  Object.assign(yahoo, { quoteSummary: fake('quoteSummary', { price: { marketCap: 1 } }) })
  Object.assign(yahoo, { quote: fake('quote', [{ symbol: 'TEST' }]) })
  Object.assign(yahoo, { chart: fake('chart', { quotes: [{ date: new Date(), open: 1, high: 1, low: 1, close: 1, volume: 1 }], meta: {} }) })
  Object.assign(yahoo, { options: fake('options', { expirationDates: [new Date('2030-01-18')], strikes: [], options: [{ calls: [], puts: [] }], quote: {} }) })
  await market.getCompanySummary('TEST', ['price'])
  await market.requireCompanySummary('TEST', ['price'])
  await market.getFundamentals(['TEST'], true)
  await market.getQuoteSnapshots(['TEST'])
  await market.getRecentBars('TEST', 7)
  await market.getStockSeries({ symbol: 'TEST', start: new Date(Date.now() - 86_400_000), interval: '1d', force: true })
  await market.getOptions('TEST', true)
  assert.deepEqual([...new Set(admitted)].sort(), ['chart', 'options', 'quote', 'quoteSummary'])
  rateGate.run = run

  // 3. Every Yahoo client call in the source names paced() beside it.
  for (const { file, text } of sources) {
    const lines = text.split('\n')
    lines.forEach((line, index) => {
      if (/^\s*(\*|\/\/|\/\*)/.test(line) || !/(?<![\w./'"-])yahoo\.(chart|quote|quoteSummary|options|fundamentalsTimeSeries|search|screener|_fetch)\(/.test(line)) return
      assert(/\bpaced\(/.test(lines.slice(Math.max(0, index - 2), index + 1).join('\n')), `${file}:${index + 1} calls Yahoo outside paced()`)
    })
  }

  // 4. Only providers and the market layer may name a provider's quotes, charts, fundamentals or options.
  const PROVIDER = /(^|\/)(finnhubQuotes|hyperliquid\w*|coingecko|cryptoQuotes|cryptoCharts|yahoo\/(client|quotes|chart|chartsPage|series|options|optionsPage|optionQuotes|optionChain|fundamentals|fundamentalsPage|stocks|spark|bulkQuotes|requests))$/
  const isProvider = (file: string) => /^services\/(yahoo\/|finnhubQuotes|hyperliquid\w*\.|coingecko|cryptoQuotes|cryptoCharts)/.test(file)
  /** Not provider data: request priority and a date helper that happen to live beside the Yahoo client. */
  const NEUTRAL = new Set(['requestPriority', 'runWithPriority', 'periodStart'])
  /** Data outside the four capabilities. Each is one provider's own dataset, with nothing to route between. */
  const EXCEPTIONS: Record<string, string> = {
    'services/crypto.ts': 'market-wide coin listings and perpetual funding',
    'services/bmnr.ts': 'CoinGecko public-company treasuries',
    'services/calendar.ts': 'the Yahoo earnings calendar',
  }
  const used = new Set<string>()
  for (const { file, text } of sources) {
    if (file.startsWith('services/market/') || isProvider(file)) continue
    for (const [, type, names = '', target] of text.matchAll(/^import\s+(type\s+)?(\{[^}]*\}|[^'"]*?)\s*from\s+'([^']+)'/gm)) {
      if (type || target.includes('shared/') || !PROVIDER.test(target.replace(/\.js$/, ''))) continue
      if (names.replace(/[{}]/g, '').split(',').map(name => name.trim()).filter(Boolean).every(name => NEUTRAL.has(name))) continue
      assert(EXCEPTIONS[file], `${file} imports ${target}. Ask services/market/index.ts for the capability instead.`)
      used.add(file)
    }
  }
  assert.deepEqual([...used].sort(), Object.keys(EXCEPTIONS).sort(), 'Remove exceptions that no longer apply')

  // 5. Provider modules do not reach into each other; choosing between them is the market layer's job.
  for (const { file, text } of sources.filter(entry => entry.file.startsWith('services/yahoo/'))) {
    for (const [, target] of text.matchAll(/^import\s+(?!type)[^'"]*from\s+'([^']+)'/gm)) {
      assert(!/(finnhubQuotes|hyperliquid|coingecko|cryptoQuotes|cryptoCharts)/.test(target.replace(/.*shared\//, '')), `${file} imports ${target}`)
    }
  }
  console.log(`PASS: ${market.marketProviders().length} market providers, capability routing, the Yahoo rate gate and import boundaries (${sources.length} files under ${relative(process.cwd(), electron)})`)
} finally {
  closeYahooWorker()
  await cache.close()
  await rm(directory, { recursive: true, force: true })
}
