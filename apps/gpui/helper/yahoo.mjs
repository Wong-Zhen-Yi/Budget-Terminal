import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../../desktop/package.json', import.meta.url))
const protocol = 1
let client

async function chart(request) {
  if (request?.version !== protocol || Object.keys(request).length !== 5 || typeof request.symbol !== 'string' ||
      !/^[A-Z0-9.^=\-]{1,24}$/.test(request.symbol) ||
      !Number.isSafeInteger(request.start) || !Number.isSafeInteger(request.end) ||
      request.start < 0 || request.end <= request.start ||
      request.end - request.start > 1900 * 86400 ||
      !['1d', '1wk'].includes(request.interval)) {
    return { kind: 'invalid' }
  }
  try {
    client ??= new (require('yahoo-finance2').default)({
      suppressNotices: ['yahooSurvey'],
      validation: { logErrors: false, logOptionsErrors: false },
      queue: { concurrency: 1 },
      logger: { info() {}, debug() {}, warn() {}, error() {}, dir() {} },
    })
  } catch {
    return { kind: 'unavailable' }
  }
  try {
    const data = await client.chart(request.symbol, {
      period1: new Date(request.start * 1000),
      period2: new Date(request.end * 1000),
      interval: request.interval,
    })
    return {
      kind: 'chart',
      currency: data.meta?.currency ?? null,
      bars: data.quotes.map(quote => ({
        timestamp: Math.floor(quote.date.getTime() / 1000),
        open: quote.open ?? null,
        high: quote.high ?? null,
        low: quote.low ?? null,
        close: quote.close ?? null,
        volume: quote.volume ?? null,
      })),
    }
  } catch (error) {
    const status = error?.status ?? error?.response?.status
    if (status === 429) return { kind: 'rateLimited' }
    if (status === 404 || status === 422 || error?.name === 'NoDataError') return { kind: 'invalid' }
    return { kind: 'temporary' }
  }
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
for await (const line of input) {
  if (line.length > 512) break
  let request
  try { request = JSON.parse(line) } catch { break }
  const reply = await chart(request)
  process.stdout.write(JSON.stringify({ version: protocol, body: reply }) + '\n')
}
