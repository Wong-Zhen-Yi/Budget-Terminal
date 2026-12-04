import type {
  FundamentalSeriesKey,
  FundamentalSeriesMap,
  FundamentalSeriesPoint,
  FundamentalsPageCompany,
  FundamentalsPageFacts,
  FundamentalsPagePayload,
} from '../../shared/contract.js'
import {
  combineCashAndBonds,
  combineDebt,
  emptyFundamentalSeriesMap,
  mergeMetricSeries,
  periodLabel,
  sortSeries,
} from '../../shared/fundamentalsPage.js'
import { cache, TTL } from '../cache.js'
import { fetchSecCompanyBundle, type SecCompanyBundle } from '../secEdgar.js'
import { paced, yahoo } from './client.js'
import { withYahooStatements, withYahooSummary } from './requests.js'
import { getQuote } from './quotes.js'
import { hasLiveQuoteRoute } from '../quoteRouter.js'

export const FUNDAMENTALS_PAGE_SOURCE = 'SEC EDGAR + Yahoo Finance'

export interface FundamentalsPageFailure {
  source: string
  operation: string
  reason: string
}

export interface FundamentalsPageServiceResult {
  payload: FundamentalsPagePayload
  failures: FundamentalsPageFailure[]
  stale: boolean
}

export interface FundamentalsPageFetchers {
  summary(symbol: string): Promise<{
    company: FundamentalsPageCompany
    facts: FundamentalsPageFacts
  }>
  annual(symbol: string, period1: Date): Promise<unknown>
  quarterly(symbol: string, period1: Date): Promise<unknown>
  sec(symbol: string, force: boolean): Promise<SecCompanyBundle>
  price(symbol: string): Promise<number | null>
  usdRate?(currency: string, force: boolean): Promise<number>
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function finite(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

function emptyCompany(symbol: string): FundamentalsPageCompany {
  return {
    name: symbol,
    exchange: '',
    sector: '',
    industry: '',
    currency: '',
    website: '',
    irWebsite: '',
  }
}

function emptyFacts(): FundamentalsPageFacts {
  return {
    trailingPe: null,
    forwardPe: null,
    priceToSales: null,
    pegRatio: null,
    earningsGrowth: null,
    enterpriseValue: null,
    ebitda: null,
    marketCap: null,
    totalRevenue: null,
    freeCashFlow: null,
    totalCash: null,
    totalDebt: null,
    sharesOutstanding: null,
    beta: null,
    currentPrice: null,
  }
}

export function emptyFundamentalsPagePayload(symbolInput: string): FundamentalsPagePayload {
  const symbol = symbolInput.trim().toUpperCase()
  return {
    symbol,
    company: emptyCompany(symbol),
    facts: emptyFacts(),
    annual: emptyFundamentalSeriesMap(),
    quarterly: emptyFundamentalSeriesMap(),
    sec: {
      available: false,
      statementsAvailable: false,
      cik: '',
      freshness: 'failed',
      statementFreshness: 'failed',
      cacheAgeSeconds: 0,
      filings: [],
      warnings: [],
    },
    warnings: [],
    generatedAt: 0,
  }
}

function point(
  dateValue: unknown,
  value: unknown,
  period: 'annual' | 'quarterly',
): FundamentalSeriesPoint | null {
  const date = dateValue instanceof Date ? dateValue : new Date(String(dateValue ?? ''))
  const numeric = finite(value)
  if (!Number.isFinite(date.getTime()) || numeric === null) return null
  const endDate = date.toISOString().slice(0, 10)
  return { endDate, label: periodLabel(endDate, period), value: numeric, source: 'yahoo' }
}

function firstPoint(
  row: Record<string, unknown>,
  period: 'annual' | 'quarterly',
  ...keys: string[]
): FundamentalSeriesPoint | null {
  for (const key of keys) {
    const candidate = point(row.date, row[key], period)
    if (candidate && row.dataSource === 'defeatbeta') candidate.source = 'defeatbeta'
    if (candidate) return candidate
  }
  return null
}

function normalizeYahooStatements(
  rowsInput: unknown,
  period: 'annual' | 'quarterly',
): FundamentalSeriesMap {
  const output = emptyFundamentalSeriesMap()
  const cashCombined: FundamentalSeriesPoint[] = []
  const cash: FundamentalSeriesPoint[] = []
  const shortTerm: FundamentalSeriesPoint[] = []
  const longTerm: FundamentalSeriesPoint[] = []
  const debtTotal: FundamentalSeriesPoint[] = []
  const debtCurrent: FundamentalSeriesPoint[] = []
  const debtLong: FundamentalSeriesPoint[] = []
  const push = (key: FundamentalSeriesKey, value: FundamentalSeriesPoint | null) => {
    if (value) output[key].push(value)
  }
  for (const raw of Array.isArray(rowsInput) ? rowsInput : []) {
    const row = record(raw)
    push('revenue', firstPoint(row, period, 'totalRevenue', 'operatingRevenue'))
    push('netIncome', firstPoint(row, period, 'netIncome', 'netIncomeCommonStockholders'))
    push('operatingCashFlow', firstPoint(row, period, 'operatingCashFlow'))
    push('freeCashFlow', firstPoint(row, period, 'freeCashFlow'))
    push('sharesOutstanding', firstPoint(row, period, 'ordinarySharesNumber', 'shareIssued'))
    push('sellingGeneralAdmin', firstPoint(row, period, 'sellingGeneralAndAdministration', 'generalAndAdministrativeExpense'))
    push('researchDevelopment', firstPoint(row, period, 'researchAndDevelopment'))
    const append = (target: FundamentalSeriesPoint[], value: FundamentalSeriesPoint | null) => {
      if (value) target.push(value)
    }
    append(cashCombined, firstPoint(row, period, 'cashCashEquivalentsAndShortTermInvestments'))
    append(cash, firstPoint(row, period, 'cashAndCashEquivalents', 'cashFinancial'))
    append(shortTerm, firstPoint(row, period, 'otherShortTermInvestments', 'shortTermInvestments'))
    append(longTerm, firstPoint(row, period, 'availableForSaleSecurities', 'longTermInvestments'))
    append(debtTotal, firstPoint(row, period, 'totalDebt'))
    append(debtCurrent, firstPoint(row, period, 'currentDebt', 'currentDebtAndCapitalLeaseObligation'))
    append(debtLong, firstPoint(row, period, 'longTermDebt', 'longTermDebtAndCapitalLeaseObligation'))
  }
  for (const key of Object.keys(output) as FundamentalSeriesKey[]) output[key] = sortSeries(output[key])
  output.cashAndBonds = combineCashAndBonds(cashCombined, cash, shortTerm, longTerm)
  output.totalDebt = combineDebt(debtTotal, debtCurrent, debtLong)
  return output
}

function mergeSeriesMaps(yahooMap: FundamentalSeriesMap, secMap: FundamentalSeriesMap): FundamentalSeriesMap {
  return Object.fromEntries(
    (Object.keys(yahooMap) as FundamentalSeriesKey[]).map((key) => [
      key,
      mergeMetricSeries(yahooMap[key], secMap[key]),
    ]),
  ) as FundamentalSeriesMap
}

async function fetchSummary(symbol: string): Promise<{
  company: FundamentalsPageCompany
  facts: FundamentalsPageFacts
}> {
  const summary = await withYahooSummary(symbol, () => paced(() => yahoo.quoteSummary(symbol, {
    modules: ['price', 'summaryDetail', 'financialData', 'defaultKeyStatistics', 'assetProfile'],
  })))
  const price = summary.price
  const detail = summary.summaryDetail
  const financial = summary.financialData
  const statistics = summary.defaultKeyStatistics
  const profile = summary.assetProfile
  return {
    company: {
      name: String(price?.longName ?? price?.shortName ?? symbol),
      exchange: String(price?.exchangeName ?? price?.exchange ?? ''),
      sector: String(profile?.sector ?? ''),
      industry: String(profile?.industry ?? ''),
      currency: String(price?.currency ?? ''),
      quoteCurrency: String(price?.currency ?? ''),
      financialCurrency: String(financial?.financialCurrency ?? ''),
      website: String(profile?.website ?? ''),
      irWebsite: String(profile?.irWebsite ?? ''),
    },
    facts: {
      trailingPe: finite(detail?.trailingPE, statistics?.trailingPE),
      forwardPe: finite(financial?.forwardPE, statistics?.forwardPE),
      priceToSales: finite(detail?.priceToSalesTrailing12Months, statistics?.priceToSalesTrailing12Months),
      pegRatio: finite(statistics?.pegRatio),
      earningsGrowth: finite(financial?.earningsGrowth),
      enterpriseValue: finite(statistics?.enterpriseValue),
      ebitda: finite(financial?.ebitda),
      marketCap: finite(price?.marketCap, detail?.marketCap),
      totalRevenue: finite(financial?.totalRevenue),
      freeCashFlow: finite(financial?.freeCashflow),
      totalCash: finite(financial?.totalCash),
      totalDebt: finite(financial?.totalDebt),
      sharesOutstanding: finite(statistics?.sharesOutstanding),
      beta: finite(detail?.beta),
      currentPrice: finite(financial?.currentPrice, price?.regularMarketPrice),
    },
  }
}

async function priceFallback(symbol: string): Promise<number | null> {
  try {
    return (await getQuote(symbol)).price
  } catch {
    return null
  }
}

const defaultFetchers: FundamentalsPageFetchers = {
  summary: fetchSummary,
  annual: (symbol, period1) => withYahooStatements(symbol, 'annual', period1,
    () => paced(() => yahoo.fundamentalsTimeSeries(symbol, { period1, type: 'annual', module: 'all' }))),
  quarterly: (symbol, period1) => withYahooStatements(symbol, 'quarterly', period1,
    () => paced(() => yahoo.fundamentalsTimeSeries(symbol, { period1, type: 'quarterly', module: 'all' }))),
  sec: fetchSecCompanyBundle,
  price: priceFallback,
  usdRate: fetchUsdRate,
}

function majorCurrency(currency: string): string {
  return ({ GBp: 'GBP', GBX: 'GBP', ZAc: 'ZAR', ILA: 'ILS' }[currency] ?? currency).toUpperCase()
}

async function fetchUsdRate(currency: string, force: boolean): Promise<number> {
  // Yahoo quotes these markets in minor units.
  const major = majorCurrency(currency)
  const minor = major !== currency.toUpperCase() || currency === 'GBp'
  if (!/^[A-Z]{3}$/.test(major)) throw new Error('Reporting currency is unavailable')
  if (major === 'USD') return 1
  const result = await cache.resolveWithStaleFallback(
    `fundamentals-usd-rate:${major}`,
    TTL.quotes,
    async () => {
      const quote = await paced(() => yahoo.quote(`${major}USD=X`))
      const rate = finite(quote.regularMarketPrice)
      if (rate === null || rate <= 0) throw new Error(`No ${major}/USD exchange rate`)
      return rate
    },
    { force },
  )
  if (result.stale) throw new Error(`Latest ${major}/USD exchange rate unavailable`)
  return result.value / (minor ? 100 : 1)
}

function convertSeries(map: FundamentalSeriesMap, rate: number | null): FundamentalSeriesMap {
  return Object.fromEntries(Object.entries(map).map(([key, points]) => [key,
    key === 'sharesOutstanding' ? points : rate === null ? [] : points.map((item) => ({ ...item, value: item.value * rate })),
  ])) as FundamentalSeriesMap
}

async function fetchUncached(
  symbol: string,
  force: boolean,
  fetchers: FundamentalsPageFetchers = defaultFetchers,
): Promise<Omit<FundamentalsPageServiceResult, 'stale'>> {
  const period1Annual = new Date(Date.now() - 11 * 365 * 24 * 60 * 60_000)
  const period1Quarterly = new Date(Date.now() - 5 * 365 * 24 * 60 * 60_000)
  const [summaryResult, annualResult, quarterlyResult, secResult] = await Promise.allSettled([
    fetchers.summary(symbol),
    fetchers.annual(symbol, period1Annual),
    fetchers.quarterly(symbol, period1Quarterly),
    fetchers.sec(symbol, force),
  ])
  const failures: FundamentalsPageFailure[] = []
  let company = emptyCompany(symbol)
  let facts = emptyFacts()
  if (summaryResult.status === 'fulfilled') ({ company, facts } = summaryResult.value)
  else failures.push({ source: 'Yahoo Finance', operation: 'company metadata', reason: String(summaryResult.reason) })

  const yahooAnnual = annualResult.status === 'fulfilled'
    ? normalizeYahooStatements(annualResult.value, 'annual')
    : emptyFundamentalSeriesMap()
  const yahooQuarterly = quarterlyResult.status === 'fulfilled'
    ? normalizeYahooStatements(quarterlyResult.value, 'quarterly')
    : emptyFundamentalSeriesMap()
  if (annualResult.status === 'rejected') failures.push({ source: 'Yahoo Finance', operation: 'annual statements', reason: String(annualResult.reason) })
  if (quarterlyResult.status === 'rejected') failures.push({ source: 'Yahoo Finance', operation: 'quarterly statements', reason: String(quarterlyResult.reason) })

  const sec = secResult.status === 'fulfilled'
    ? secResult.value
    : {
        annual: emptyFundamentalSeriesMap(),
        quarterly: emptyFundamentalSeriesMap(),
        metadata: {
          available: false,
          statementsAvailable: false,
          cik: '',
          freshness: 'failed' as const,
          statementFreshness: 'failed' as const,
          cacheAgeSeconds: 0,
          filings: [],
          warnings: [String(secResult.reason)],
        },
      }
  for (const warning of sec.metadata.warnings) {
    // Both providers are requested up front. An unsupported SEC filing format is
    // coverage information, retained in the payload, rather than a failed request.
    if (sec.metadata.statementFreshness === 'unavailable' && warning.startsWith('SEC statement coverage:')) continue
    failures.push({ source: 'SEC EDGAR', operation: 'fetch', reason: warning })
  }

  if (facts.currentPrice === null) facts = { ...facts, currentPrice: await fetchers.price(symbol) }
  const quoteCurrency = company.quoteCurrency ?? company.currency
  const financialCurrency = company.financialCurrency ?? ''
  // Yahoo market capitalization/EV use major units even when the share price is in pence/cents.
  const capitalCurrency = majorCurrency(quoteCurrency)
  const rates = new Map<string, number | null>()
  for (const currency of new Set([quoteCurrency, financialCurrency, capitalCurrency])) {
    try {
      if (!currency) throw new Error('Source currency is unavailable')
      const rate = currency === 'USD' ? 1 : await (fetchers.usdRate ?? fetchUsdRate)(currency, force)
      if (!Number.isFinite(rate) || rate <= 0) throw new Error('Invalid exchange rate')
      rates.set(currency, rate)
    } catch (error) {
      rates.set(currency, null)
      failures.push({ source: 'Yahoo Finance', operation: 'USD conversion', reason: `${currency || 'Unknown currency'}: ${String(error)}; affected monetary values hidden.` })
    }
  }
  const statementRate = rates.get(financialCurrency) ?? null
  const quoteRate = rates.get(quoteCurrency) ?? null
  const capitalRate = rates.get(capitalCurrency) ?? null
  facts = { ...facts }
  for (const key of ['enterpriseValue', 'marketCap', 'currentPrice', 'ebitda', 'totalRevenue', 'freeCashFlow', 'totalCash', 'totalDebt'] as const) {
    const rate = key === 'currentPrice' ? quoteRate
      : key === 'enterpriseValue' || key === 'marketCap' ? capitalRate : statementRate
    facts[key] = facts[key] === null || rate === null ? null : facts[key] * rate
  }
  // Yahoo's cross-currency multiples/EV can mix listing and reporting units.
  // Use comparable USD inputs; do not guess a unit for the supplied EV.
  if (capitalCurrency !== financialCurrency) {
    facts.priceToSales = facts.marketCap !== null && facts.totalRevenue
      ? facts.marketCap / facts.totalRevenue : null
    facts.enterpriseValue = facts.marketCap !== null && facts.totalDebt !== null && facts.totalCash !== null
      ? facts.marketCap + facts.totalDebt - facts.totalCash : null
  }
  company = { ...company, currency: 'USD', quoteCurrency, financialCurrency }
  // SEC's normalizer accepts only USD monetary units. Convert Yahoo before merging.
  const annual = mergeSeriesMaps(convertSeries(yahooAnnual, statementRate), sec.annual)
  const quarterly = mergeSeriesMaps(convertSeries(yahooQuarterly, statementRate), sec.quarterly)
  if (!annual.sharesOutstanding.length && facts.sharesOutstanding !== null) {
    annual.sharesOutstanding = [{ endDate: '9999-12-31', label: 'Current', value: facts.sharesOutstanding, source: 'yahoo' }]
  }
  const hasStatements = [...Object.values(annual), ...Object.values(quarterly)].some((series) => series.length)
  const hasCompanyInfo = company.name !== symbol || Boolean(company.website || company.exchange || company.sector || company.industry)
  if (!hasCompanyInfo && facts.currentPrice === null && !hasStatements) {
    throw new Error(`No data found for '${symbol}'. Check the ticker symbol.`)
  }
  const warnings = [...new Set([...sec.metadata.warnings, ...failures.map((failure) => `${failure.source}: ${failure.reason}`)])]
  return {
    payload: {
      symbol, company, facts, annual, quarterly, sec: sec.metadata, warnings, generatedAt: Date.now(),
      displayCurrency: 'USD',
      currencyVersion: 2,
      currencyNote: [...rates].filter(([currency]) => currency !== 'USD').map(([currency, rate]) =>
        rate === null ? `${currency || 'Unknown currency'} → USD unavailable; affected values hidden`
          : `1 ${currency} = ${rate.toPrecision(6)} USD`,
      ).join(' · ') + (capitalCurrency !== financialCurrency ? ' · EV estimated as market cap + debt − cash' : '') || 'Reported in USD',
    },
    failures,
  }
}

export async function getFundamentalsPage(symbolInput: string, force = false): Promise<FundamentalsPageServiceResult> {
  const symbol = symbolInput.trim().toUpperCase()
  if (!symbol) throw new Error('Enter a ticker symbol.')
  const resolved = await cache.resolveWithStaleFallback(
    `fundamentals-page:usd-v2:${symbol}`,
    TTL.profile,
    () => fetchUncached(symbol, force),
    { force },
  )
  if (await hasLiveQuoteRoute(symbol)) {
    try {
      const quote = await getQuote(symbol, force)
      return { ...resolved.value, payload: { ...resolved.value.payload,
        facts: { ...resolved.value.payload.facts, currentPrice: quote.price },
        currencyNote: `${resolved.value.payload.currencyNote} · Price: ${quote.source}` }, stale: resolved.stale }
    } catch (error) {
      return { ...resolved.value, failures: [...resolved.value.failures,
        { source: 'market prices', operation: 'quote', reason: `Current price refresh failed: ${String(error)}` }], stale: resolved.stale }
    }
  }
  return { ...resolved.value, stale: resolved.stale }
}

export const fundamentalsPageTesting = {
  fetchUncached,
  normalizeYahooStatements,
  mergeSeriesMaps,
}
