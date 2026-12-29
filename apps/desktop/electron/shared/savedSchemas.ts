import { z } from 'zod'
import {
  COMBINED_PORTFOLIO_ID,
  MAX_ENTRY_DESC,
  MAX_FINANCE_ROWS,
  MAX_GOAL_TITLE,
  MAX_PORTFOLIOS,
} from './contract.js'

const PLAIN_DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

/**
 * Strict stored number for local JSON recovery. Accepts finite numbers and legacy
 * plain decimal strings, but never coerces `""`, `null`, `boolean`, hex, scientific
 * notation, or non-finite values into 0 or 1.
 */
export const strictStoredNumber = z.union([
  z.number().finite(),
  z.string().trim().regex(PLAIN_DECIMAL).transform(Number).refine(Number.isFinite),
])

export const ARTICLE_LIMITS = {
  title: 300,
  topic: 500,
  content: 1_000_000,
  maxArticles: 10_000,
} as const

// Shared network/import primitives: never coerce values or apply recovery defaults.
const text = z.string().max(4096)
const id = z.string().min(1).max(256)
const finiteNumber = z.number().finite()
const strings = z.array(text).max(10_000)
const uniqueIds = z.array(id).max(10_000).refine(values => new Set(values).size === values.length, 'Duplicate IDs')
const boundedRecord = <T extends z.ZodType>(schema: T, max = 10_000) => z.record(id, schema)
  .refine(values => Object.keys(values).length <= max, 'Too many records')
const currency = z.enum(['SGD', 'USD'])

export const financeEntryStrictSchema = z.object({
  id,
  desc: z.string().max(MAX_ENTRY_DESC),
  amount: finiteNumber.nonnegative(),
}).strict()

export const recurringBillStrictSchema = financeEntryStrictSchema.extend({
  frequency: z.enum(['monthly', 'yearly']),
  currency,
}).strict()

export const personalFinanceStrictSchema = z.object({
  cash: z.array(financeEntryStrictSchema).max(MAX_FINANCE_ROWS),
  debt: z.array(financeEntryStrictSchema).max(MAX_FINANCE_ROWS),
  recurringBills: z.array(recurringBillStrictSchema).max(MAX_FINANCE_ROWS),
  totalsCurrency: currency,
  goal: z.object({
    title: z.string().max(MAX_GOAL_TITLE),
    targetAmount: finiteNumber.nonnegative(),
    currency,
  }).strict(),
}).strict().refine(value => {
  const ids = [...value.cash, ...value.debt, ...value.recurringBills].map(row => row.id)
  return new Set(ids).size === ids.length
}, 'Duplicate finance IDs')

export const holdingStrictSchema = z.object({
  ticker: text,
  shares: finiteNumber,
  avgPrice: finiteNumber,
  includeInWeight: z.boolean(),
}).strict()

export const optionStrictSchema = z.object({
  rowId: id,
  ticker: text,
  strategy: text,
  expiry: text,
  strike: finiteNumber,
  contracts: finiteNumber,
  premium: finiteNumber,
  status: text,
  openDate: text,
}).strict()

export const portfolioStrictSchema = z.object({
  id,
  name: text,
  tickers: strings,
  holdings: boundedRecord(holdingStrictSchema),
  cashBalance: finiteNumber,
  marginDebt: finiteNumber,
  includeCashInWeight: z.boolean(),
  options: z.array(optionStrictSchema).max(10_000),
}).strict()

export const chartsWatchlistsStrictSchema = z.object({
  watchlist: strings,
  multiCustomSymbols: strings,
  multiOrder: strings,
}).strict()

export const userDataStrictSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  activeId: id.nullable(),
  mainId: id.nullable(),
  order: uniqueIds,
  portfolios: boundedRecord(portfolioStrictSchema, MAX_PORTFOLIOS),
  personalFinance: personalFinanceStrictSchema.optional(),
  chartsWatchlists: chartsWatchlistsStrictSchema.optional(),
}).strict().superRefine((value, ctx) => {
  if (value.version === 2 && !value.personalFinance) ctx.addIssue({ code: 'custom', message: 'Missing finance book' })
  if (Object.entries(value.portfolios).some(([key, row]) => key !== row.id)) ctx.addIssue({ code: 'custom', message: 'Portfolio ID mismatch' })
  const refs = [...value.order, value.mainId, value.activeId === COMBINED_PORTFOLIO_ID ? null : value.activeId]
    .filter((ref): ref is string => ref !== null)
  if (refs.some(ref => !Object.hasOwn(value.portfolios, ref))) ctx.addIssue({ code: 'custom', message: 'Unknown portfolio reference' })
})

export const settingsStrictSchema = z.object({
  version: z.literal(1),
  clockCountry: text,
  time12h: z.boolean(),
  tabOrder: strings,
  hiddenTabs: strings,
  favoriteTabs: strings,
  mainPageId: id.optional(),
  sidebarCollapsed: z.boolean().optional(),
  obscuredTabs: strings.optional(),
  lastBackupAt: finiteNumber.nonnegative().optional(),
  mainPage: id.optional(),
  backtestPage: z.object({
    rows: z.array(z.object({ symbol: text, weight: finiteNumber }).strict()).max(10_000),
    compareSymbol: text,
    interval: z.enum(['1D', '1W']),
    range: z.enum(['Max', '5Y', '3Y', '1Y', 'YTD']),
    splitterSizes: z.array(finiteNumber.positive()).length(2),
  }).strict().optional(),
  signalsPage: z.object({
    filter: z.enum(['all', 'ready', 'watching', 'expired', 'invalidated', 'market_closed', 'awaiting_data', 'stale', 'error']),
    setup: z.enum(['all', 'opening_range', 'vwap_pullback']),
    search: text,
  }).strict().optional(),
  quantPage: z.object({
    activeTab: z.enum(['screener', 'pairs']),
    screenFilter: z.enum(['all', 'top_quartile', 'momentum', 'oversold', 'overbought', 'low_volatility']),
    pairFilter: z.enum(['all', 'stationary', 'stretched', 'fast']),
    search: text,
    pairLeft: text,
    pairRight: text,
  }).strict().optional(),
  youtubePage: z.object({
    sortColumn: finiteNumber.int().min(-1).max(6),
    sortDescending: z.boolean(),
  }).strict().optional(),
}).strict()

export const cardsStrictSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  starterCardsVersion: finiteNumber.int().min(0).max(1).optional(),
  customCards: z.array(z.object({
    id: id.startsWith('custom:'),
    name: z.string().max(80),
    symbols: strings.min(1),
    weighting: z.enum(['equal', 'custom']),
    weights: boundedRecord(finiteNumber.nonnegative()),
  }).strict()).max(1000),
  cardOrder: uniqueIds,
  hiddenPortfolioIds: uniqueIds.optional(),
  intervals: boundedRecord(z.enum(['1d', '30d', '1y'])).optional(),
}).strict().refine(value => new Set(value.customCards.map(row => row.id)).size === value.customCards.length, 'Duplicate card IDs')

export const articleFieldsSchema = z.object({
  title: z.string().trim().min(1).max(ARTICLE_LIMITS.title),
  topic: z.string().max(ARTICLE_LIMITS.topic),
  content: z.string().max(ARTICLE_LIMITS.content),
  status: z.enum(['draft', 'finished']),
})

export const articleStrictSchema = z.object({
  id,
  title: z.string().min(1).max(ARTICLE_LIMITS.title).refine(value => value.trim().length > 0),
  topic: z.string().max(ARTICLE_LIMITS.topic),
  content: z.string().max(ARTICLE_LIMITS.content),
  status: z.enum(['draft', 'finished']),
  createdAt: finiteNumber,
  updatedAt: finiteNumber,
  revision: finiteNumber.int().positive(),
}).strict()

export const articlesStrictSchema = z.object({
  articles: z.array(articleStrictSchema).max(ARTICLE_LIMITS.maxArticles),
}).strict().refine(value => new Set(value.articles.map(row => row.id)).size === value.articles.length, 'Duplicate article IDs')

export const articlesMutationSchema = z.discriminatedUnion('type', [
  articleFieldsSchema.extend({ type: z.literal('add') }),
  articleFieldsSchema.extend({ type: z.literal('update'), id, revision: finiteNumber.int().positive() }),
  z.object({ type: z.literal('remove'), id, revision: finiteNumber.int().positive() }),
])

export const articlePdfRequestSchema = z.object({
  all: z.boolean(),
  articles: z.array(z.object({
    title: z.string().max(ARTICLE_LIMITS.title),
    html: z.string().min(1).max(8_000_000),
  })).min(1),
}).refine(request => request.all || request.articles.length === 1, 'Choose one article for a single PDF export.')
