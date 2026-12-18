const { writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const { app } = require('electron')
const { tsImport } = require('tsx/esm/api')

const profile = process.env.BUDGET_TERMINAL_DATA_DIR
app.setPath('userData', profile)
app.setPath('sessionData', profile)

app.whenReady().then(async () => {
  try {
    const { yahooProvider } = await tsImport('../electron/services/provider.ts', __filename)
    const started = Date.now()
    const live = await yahooProvider.politicsPage({ page: 1, force: true })
    if (live.meta.freshness === 'failed' || live.data.fromCache) {
      throw new Error(live.meta.failureReason || 'Expected a live Politics page')
    }
    const tickerless = live.data.trades.filter((trade) => !trade.ticker).length
    console.log(
      `live page 1: ${live.data.trades.length} trade(s), raw ${live.data.rawCount}, ` +
        `${tickerless} without a ticker, ` +
        `${live.data.totalCount} across ${live.data.totalPages} page(s), ` +
        `${((Date.now() - started) / 1000).toFixed(1)}s`,
    )
    for (const trade of live.data.trades.slice(0, 10)) {
      console.log(
        `${trade.transactionDate}  ${trade.politician}  ${trade.ticker}  ` +
          `${trade.tradeType}  ${trade.amount}`,
      )
    }
    if (!live.data.trades.length) throw new Error('live Capitol Trades page returned no trades')
    if (live.data.trades.length !== live.data.rawCount) {
      throw new Error('live page dropped rows the source returned')
    }
    if (!live.data.totalPages) throw new Error('live page did not report a page count')
    const cached = await yahooProvider.politicsPage({ page: 1 })
    if (!cached.data.fromCache) throw new Error('second unforced load did not use the page cache')
    console.log(`cached reload: ${(cached.data.cacheAgeSeconds ?? 0).toFixed(1)}s old`)
    await writeFile(join(profile, 'result.json'), JSON.stringify(live))
  } catch (error) {
    console.error(error)
    app.exit(1)
    return
  }
  app.quit()
})
