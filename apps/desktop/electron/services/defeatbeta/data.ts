import { defeatBeta, type DataRow, type DefeatBetaClient } from './client.js'
import { observeSource } from '../sourceHealth.js'
import type { YahooSeriesRow } from '../yahoo/series.js'

export const DEFEATBETA_PUBLISHED_SOURCE = 'DefeatBeta (published daily data)'

/** Periodic releases can serve historical workloads, but must not silently age out. */
export function requireRecentPublication(asOf: number): void {
  if (!Number.isFinite(asOf) || asOf > Date.now() + 86_400_000 || Date.now() - asOf > 7 * 86_400_000) {
    throw new Error('DefeatBeta publication is more than seven days old or has an invalid date.')
  }
}

export function publishedObservation(asOf: number): void {
  observeSource({ fetchedAt: Date.now(), asOf, stale: false, fromCache: false,
    sources: [DEFEATBETA_PUBLISHED_SOURCE], failures: [] })
}

export function number(value: unknown): number | null {
  const numeric = typeof value === 'bigint' ? Number(value) : value
  return typeof numeric === 'number' && Number.isFinite(numeric) ? numeric : null
}

function date(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : null
}

export function normalizePrices(rows: DataRow[]): YahooSeriesRow[] {
  const byDate = new Map<number, YahooSeriesRow>()
  for (const raw of rows) {
    const time = date(raw.report_date)
    const open = number(raw.open)
    const high = number(raw.high)
    const low = number(raw.low)
    const close = number(raw.close)
    const volume = number(raw.volume)
    if (time === null || open === null || high === null || low === null || close === null
      || Math.min(open, high, low, close) <= 0 || high < Math.max(open, close, low)
      || low > Math.min(open, close) || volume === null || volume < 0) continue
    byDate.set(time, { time: time / 1000, open, high, low, close, volume, adjclose: null })
  }
  return [...byDate.values()].sort((a, b) => a.time - b.time)
}

export async function backupPrices(symbol: string, start: Date, end?: Date, client: DefeatBetaClient = defeatBeta) {
  const result = await client.rows('stock_prices', symbol)
  const all = normalizePrices(result.rows)
  const rows = all.filter(row => row.time * 1000 >= start.getTime() && (!end || row.time * 1000 < end.getTime()))
  if (!rows.length) throw new Error(`DefeatBeta has no daily history in the requested range for ${symbol}.`)
  return { rows, currency: 'USD', longName: symbol,
    meta: { dataSource: 'defeatbeta', currency: 'USD', regularMarketTime: new Date(all.at(-1)!.time * 1000) },
    asOf: all.at(-1)!.time * 1000, updatedAt: result.updatedAt }
}

/** Yahoo-sourced OHLC is already split-adjusted. Back-adjust cash dividends once. */
export function adjustDividendCloses(rows: YahooSeriesRow[], dividends: DataRow[]): YahooSeriesRow[] {
  const events = new Map<number, number>()
  for (const event of dividends) {
    const time = date(event.report_date)
    const amount = number(event.amount)
    if (time === null || amount === null || amount < 0) throw new Error('Invalid DefeatBeta dividend event.')
    if (amount === 0 || !rows.length || time / 1000 <= rows[0].time || time / 1000 > rows.at(-1)!.time) continue
    const index = rows.findIndex(row => row.time >= time / 1000)
    const previous = rows[index - 1]?.close
    if (previous === null || previous === undefined || amount >= previous) throw new Error('Invalid DefeatBeta dividend adjustment.')
    events.set(index, (events.get(index) ?? 1) * (1 - amount / previous))
  }
  let factor = 1
  const adjusted = rows.map(row => ({ ...row }))
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    adjusted[index].adjclose = rows[index].close === null ? null : rows[index].close! * factor
    factor *= events.get(index) ?? 1
  }
  return adjusted
}

export async function publishedAdjustedPrices(symbol: string, start: Date, end?: Date, client = defeatBeta) {
  const [prices, dividends] = await Promise.all([
    backupPrices(symbol, new Date(0), undefined, client), client.rows('stock_dividend_events', symbol),
  ])
  requireRecentPublication(prices.updatedAt)
  requireRecentPublication(dividends.updatedAt)
  requireRecentPublication(prices.asOf)
  const rows = adjustDividendCloses(prices.rows, dividends.rows)
    .filter(row => row.time * 1000 >= start.getTime() && (!end || row.time * 1000 < end.getTime()))
  if (!rows.length) throw new Error(`DefeatBeta has no adjusted history in the requested range for ${symbol}.`)
  return { ...prices, rows, meta: { ...prices.meta, adjustmentBasis: 'cash dividends on split-adjusted closes' } }
}

const ITEM_ALIASES: Record<string, string> = {
  basic_eps: 'basicEPS', diluted_eps: 'dilutedEPS',
  net_income_attributable_to_parent_company_shareholders: 'netIncome',
}

export function normalizeStatements(rows: DataRow[], period: 'annual' | 'quarterly', start: Date): DataRow[] {
  const byDate = new Map<number, DataRow>()
  for (const raw of rows) {
    const time = date(raw.report_date)
    const value = number(raw.item_value)
    if (raw.period_type !== period || time === null || time < start.getTime() || value === null
      || typeof raw.item_name !== 'string') continue
    const key = ITEM_ALIASES[raw.item_name] ?? raw.item_name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
    const row = byDate.get(time) ?? { date: new Date(time), dataSource: 'defeatbeta' }
    row[key] = value
    byDate.set(time, row)
  }
  return [...byDate.entries()].sort(([a], [b]) => a - b).map(([, row]) => row)
}

export async function backupStatements(symbol: string, period: 'annual' | 'quarterly', start: Date, client = defeatBeta) {
  const result = await client.rows('stock_statement', symbol)
  const rows = normalizeStatements(result.rows, period, start)
  if (!rows.length) throw new Error(`DefeatBeta has no ${period} statements for ${symbol}.`)
  return { rows, asOf: result.updatedAt }
}
