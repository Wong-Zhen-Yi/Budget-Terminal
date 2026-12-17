import { checkRecordRevision } from './mcpContext.js'
import { quarantineDamagedFile } from './ownerOnlyFile.js'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { normalizeSymbols } from '../shared/charts.js'
import { portfolioMarketInputs } from '../shared/portfolioDependencies.js'

import { randomUUID } from 'node:crypto'

import type {
  FinanceCategory,
  Holding,
  OptionPosition,
  PersonalFinanceMutation,
  PersonalFinancePayload,
  Portfolio,
  PortfolioMutation,
  PortfolioPayload,
  StoredDataVerification,
} from '../shared/contract.js'
import {
  COMBINED_PORTFOLIO_ID,
  MAX_ENTRY_DESC,
  MAX_FINANCE_ROWS,
  MAX_GOAL_TITLE,
  MAX_PORTFOLIOS,
} from '../shared/contract.js'
import { INPUT_LIMITS, validateTickerSymbol } from '../shared/inputValidation.js'

/**
 * Today as a civil date in the machine's own zone, which is what `date.today()` is.
 *
 * `new Date().toISOString().slice(0, 10)` is the UTC date, so for anyone east of
 * Greenwich a position opened in the morning is stamped with yesterday.
 */
function todayIso(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * The holdings store, owned by this app.
 *
 * New stores start empty. Existing user data is read only from this app's store;
 * restoring a backup requires an explicit import. Writes are atomic (temp file plus
 * rename) so a crash mid-write cannot leave a truncated document.
 */

/* -------------------------------------------------------------- the document */

const holdingSchema = z.object({
  ticker: z.string(),
  shares: z.number().finite().catch(0),
  avgPrice: z.number().finite().catch(0),
  includeInWeight: z.boolean().catch(true),
})

const optionSchema = z.object({
  rowId: z.string(),
  ticker: z.string().catch(''),
  strategy: z.string().catch('Calls'),
  expiry: z.string().catch(''),
  strike: z.number().finite().catch(0),
  contracts: z.number().finite().catch(1),
  premium: z.number().finite().catch(0),
  status: z.string().catch('Open'),
  openDate: z.string().catch(''),
})

const portfolioSchema = z.object({
  id: z.string(),
  name: z.string(),
  tickers: z.array(z.string()).catch([]),
  holdings: z.record(z.string(), holdingSchema).catch({}),
  cashBalance: z.number().finite().catch(0),
  marginDebt: z.number().finite().catch(0),
  includeCashInWeight: z.boolean().catch(true),
  // Live marks are not persisted; only the contract the user entered is.
  options: z.array(optionSchema).catch([]),
})

/* The Personal Finance book. Mirrors `_normalize_networth_payload` in the PySide6
 * `persistence.py`, and lives in this same document so it shares the one write queue. */

const entrySchema = z.object({
  id: z.string().catch(''),
  desc: z.string().catch(''),
  amount: z.coerce.number().finite().catch(0),
})

const billSchema = z.object({
  id: z.string().catch(''),
  desc: z.string().catch('Recurring Bill'),
  amount: z.coerce.number().finite().catch(0),
  frequency: z.enum(['monthly', 'yearly']).catch('monthly'),
  currency: z.enum(['SGD', 'USD']).catch('SGD'),
})

const goalSchema = z.object({
  title: z.string().catch('Net Worth Goal'),
  targetAmount: z.coerce.number().finite().catch(0),
  currency: z.enum(['SGD', 'USD']).catch('SGD'),
})

const personalFinanceSchema = z.object({
  cash: z.array(entrySchema).catch([]),
  debt: z.array(entrySchema).catch([]),
  recurringBills: z.array(billSchema).catch([]),
  totalsCurrency: z.enum(['SGD', 'USD']).catch('SGD'),
  goal: goalSchema.catch({ title: 'Net Worth Goal', targetAmount: 0, currency: 'SGD' }),
})

const chartsWatchlistsSchema = z.object({
  watchlist: z.array(z.string()).transform(normalizeSymbols),
  multiCustomSymbols: z.array(z.string()).transform(normalizeSymbols),
  multiOrder: z.array(z.string()).transform(normalizeSymbols),
})

const emptyChartsWatchlists = () => ({ watchlist: [], multiCustomSymbols: [], multiOrder: [] })

const documentSchema = z.object({
  chartsWatchlists: chartsWatchlistsSchema.optional(),
  version: z.number().catch(1),
  activeId: z.string().nullable().catch(null),
  mainId: z.string().nullable().catch(null),
  order: z.array(z.string()).catch([]),
  portfolios: z.record(z.string(), portfolioSchema).catch({}),
  // Optional so a v1 document parses; its absence is the signal to backfill from the
  // PySide6 store rather than to start the page empty.
  personalFinance: personalFinanceSchema.optional(),
})

type StoredPortfolio = z.infer<typeof portfolioSchema>
type StoredFinance = z.infer<typeof personalFinanceSchema>
type StoredDocument = z.infer<typeof documentSchema>

const STORE_VERSION = 2

// Imports must fail on missing or malformed data instead of applying the recovery
// defaults used when reading an older local store.
const importEntrySchema = z.object({ id: z.string(), desc: z.string(), amount: z.number().finite() })
const importDocumentSchema = z.object({
  chartsWatchlists: chartsWatchlistsSchema.optional(),
  version: z.number().int().min(1).max(STORE_VERSION),
  activeId: z.string().nullable(),
  mainId: z.string().nullable(),
  order: z.array(z.string()),
  portfolios: z.record(z.string(), z.object({
    id: z.string(),
    name: z.string(),
    tickers: z.array(z.string()),
    holdings: z.record(z.string(), z.object({
      ticker: z.string(),
      shares: z.number().finite(),
      avgPrice: z.number().finite(),
      includeInWeight: z.boolean(),
    })),
    cashBalance: z.number().finite(),
    marginDebt: z.number().finite(),
    includeCashInWeight: z.boolean(),
    options: z.array(z.object({
      rowId: z.string(),
      ticker: z.string(),
      strategy: z.string(),
      expiry: z.string(),
      strike: z.number().finite(),
      contracts: z.number().finite(),
      premium: z.number().finite(),
      status: z.string(),
      openDate: z.string(),
    })),
  })),
  // Version 1 backups predate the finance book.
  personalFinance: z.object({
    cash: z.array(importEntrySchema),
    debt: z.array(importEntrySchema),
    recurringBills: z.array(importEntrySchema.extend({
      frequency: z.enum(['monthly', 'yearly']),
      currency: z.enum(['SGD', 'USD']),
    })),
    totalsCurrency: z.enum(['SGD', 'USD']),
    goal: z.object({
      title: z.string(),
      targetAmount: z.number().finite(),
      currency: z.enum(['SGD', 'USD']),
    }),
  }).optional(),
}).refine((document) => document.version === 1 || document.personalFinance !== undefined, {
  message: 'The backup is missing its personal finance book.',
})

function emptyFinance(): StoredFinance {
  return {
    cash: [],
    debt: [],
    recurringBills: [],
    totalsCurrency: 'SGD',
    goal: { title: 'Net Worth Goal', targetAmount: 0, currency: 'SGD' },
  }
}

function emptyDocument(): StoredDocument {
  return {
    version: STORE_VERSION,
    activeId: null,
    mainId: null,
    order: [],
    portfolios: {},
    personalFinance: emptyFinance(),
  }
}

/* ------------------------------------------------------------------- paths */

export function storePath(): string {
  // Resolved from the environment rather than Electron's `app`, so the probe scripts
  // read the same file without booting an Electron process.
  const appData = process.env.APPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Roaming')
  return join(appData, 'BudgetTerminalElectron', 'portfolio.json')
}

function pickExisting(document: StoredDocument, id: string | undefined): string | null {
  return id && document.portfolios[id] ? id : null
}

function withDefaultPortfolio(document: StoredDocument): StoredDocument {
  const id = 'portfolio_1'
  document.portfolios[id] = {
    id,
    name: 'Portfolio 1',
    tickers: [],
    holdings: {},
    cashBalance: 0,
    marginDebt: 0,
    includeCashInWeight: true,
    options: [],
  }
  document.order = [id]
  document.activeId = id
  document.mainId = id
  return document
}

export function defaultSyncUserData(): unknown {
  return { ...withDefaultPortfolio(emptyDocument()), chartsWatchlists: emptyChartsWatchlists() }
}

/* ------------------------------------------------------------------- access */

let cached: StoredDocument | null = null
let loading: Promise<StoredDocument> | null = null
/** Serialises writes so two rapid edits cannot interleave read-modify-write. */
let writeChain: Promise<void> = Promise.resolve()

/**
 * Run `task` at the back of the write queue.
 *
 * A read that has to be current — the backup export — joins the same queue the writes
 * use, so an edit that is still queued or mid-persist is in the answer. Reading outside
 * it returns the document as it stood before that edit, which is how a backup taken
 * straight after a cell edit came out one edit behind.
 */
async function queued<T>(task: () => Promise<T>): Promise<T> {
  let result: T | undefined
  let failure: unknown = null
  const run = writeChain.then(async () => {
    try {
      result = await task()
    } catch (error) {
      failure = error
    }
  })
  writeChain = run
  await run
  if (failure) throw failure
  return result as T
}

/**
 * Whether a read failure means "there is no store yet" rather than "the store could not
 * be read this time".
 *
 * Only the first justifies seeding and persisting over the path: a transient EBUSY,
 * EPERM or EACCES — an antivirus scan or a sync client holding the file on Windows —
 * would otherwise replace a live book with a fresh seed, and the next export would carry
 * that empty document. A damaged document counts as absent, since nothing can be
 * recovered from it either way.
 */
function isAbsentOrDamaged(error: unknown): boolean {
  if (error instanceof SyntaxError) return true
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
}

async function loadDocument(): Promise<StoredDocument> {
  if (cached) return cached
  // Reads can initialize/backfill the file too, so share that work even when the
  // callers are outside the mutation queue.
  if (!loading) {
    loading = readDocument().then((document) => {
      cached = document
      return document
    }).finally(() => { loading = null })
  }
  return loading
}

async function seedEmptyBook(): Promise<StoredDocument> {
  const document = withDefaultPortfolio(emptyDocument())
  await persist(document)
  return document
}

async function readDocument(): Promise<StoredDocument> {
  const path = storePath()
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
    await keepOwnerOnly(path)
  } catch (error) {
    if (!isAbsentOrDamaged(error)) throw error
    return seedEmptyBook()
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(raw)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    await quarantineDamagedFile(path, raw)
    return seedEmptyBook()
  }
  const parsed = documentSchema.safeParse(parsedJson)
  if (!parsed.success) {
    await quarantineDamagedFile(path, raw)
    return seedEmptyBook()
  }
  // Older app documents gain an empty finance section, never data from another app.
  // Keep write errors outside the read-recovery catch: ENOENT during a save does
  // not mean the original book was absent.
  const backfill = !parsed.data.personalFinance
  if (backfill) parsed.data.personalFinance = emptyFinance()
  const document = normalize(parsed.data)
  if (backfill) await persist(document)
  return document
}

function cleanAmount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

function cleanDesc(value: string, fallback: string): string {
  return value.trim().slice(0, MAX_ENTRY_DESC) || fallback
}

/**
 * Repair the finance section: ids present and unique, amounts non-negative, text within
 * the reference's limits. The PySide6 app clamps cash and debt at read time instead;
 * clamping here reaches the same printed totals from a tidier file.
 */
function normalizeFinance(finance: StoredFinance | undefined): StoredFinance {
  const result = finance ?? emptyFinance()
  const seen = new Set<string>()
  const uniqueId = (id: string): string => {
    const value = id && !seen.has(id) ? id : randomUUID()
    seen.add(value)
    return value
  }

  for (const category of ['cash', 'debt'] as const) {
    result[category] = result[category]
      .slice(0, MAX_FINANCE_ROWS)
      .map((row) => ({
        id: uniqueId(row.id),
        desc: cleanDesc(row.desc, 'New Item'),
        amount: cleanAmount(row.amount),
      }))
  }
  result.recurringBills = result.recurringBills.slice(0, MAX_FINANCE_ROWS).map((row) => ({
    id: uniqueId(row.id),
    desc: cleanDesc(row.desc, 'Recurring Bill'),
    amount: cleanAmount(row.amount),
    frequency: row.frequency,
    currency: row.currency,
  }))
  result.goal = {
    title: result.goal.title.trim().slice(0, MAX_GOAL_TITLE) || 'Net Worth Goal',
    targetAmount: cleanAmount(result.goal.targetAmount),
    currency: result.goal.currency,
  }
  return result
}

/**
 * Drop the in-memory document so the next read goes back to disk.
 *
 * The probe scripts use it when they repoint `APPDATA` at a scratch directory partway
 * through a run; without it the cached copy of the real store would answer instead.
 */
export function resetStoreCache(): void {
  cached = null
}

/** Repair anything the schema let through: dangling ids, orphan entries, stale order. */
function normalize(document: StoredDocument): StoredDocument {
  document.version = STORE_VERSION
  document.personalFinance = normalizeFinance(document.personalFinance)
  const known = Object.keys(document.portfolios)
  const order = document.order.filter((id) => known.includes(id))
  for (const id of known) if (!order.includes(id)) order.push(id)
  document.order = order.slice(0, MAX_PORTFOLIOS)
  for (const id of known) if (!document.order.includes(id)) delete document.portfolios[id]
  if (!document.order.length) return withDefaultPortfolio(document)
  document.mainId = pickExisting(document, document.mainId ?? undefined) ?? document.order[0]
  document.activeId =
    document.activeId === COMBINED_PORTFOLIO_ID
      ? COMBINED_PORTFOLIO_ID
      : (pickExisting(document, document.activeId ?? undefined) ?? document.mainId)
  return document
}

const OWNER_ONLY = 0o600

/** A copied book keeps its file mode, so the folder lock is not enough on its own. */
async function keepOwnerOnly(path: string): Promise<void> {
  if (process.platform === 'win32') return
  try {
    await chmod(path, OWNER_ONLY)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'EPERM' && code !== 'EROFS' && code !== 'ENOTSUP') throw error
  }
}

async function writeOwnerOnly(path: string, contents: string): Promise<void> {
  await writeFile(path, contents, { encoding: 'utf8', mode: OWNER_ONLY })
}

let lastWrittenDocument: string | undefined
async function persist(document: StoredDocument): Promise<void> {
  const target = storePath()
  await mkdir(dirname(target), { recursive: true })
  // Write beside the target then rename: rename is atomic on the same volume, so a
  // reader never sees a half-written document.
  const temporary = `${target}.${process.pid}.tmp`
  const contents = JSON.stringify(document, null, 2)
  await writeOwnerOnly(temporary, contents)
  await rename(temporary, target)
  lastWrittenDocument = contents
}

/* ------------------------------------------------------------------ reading */

/** The Combined view: every position across every portfolio, share-weighted. */
function buildCombined(document: StoredDocument): Portfolio {
  const tickers: string[] = []
  const holdings: Record<string, Holding> = {}
  let cashBalance = 0
  let marginDebt = 0
  const options: OptionPosition[] = []

  for (const id of document.order) {
    const entry = document.portfolios[id]
    if (!entry) continue
    for (const option of entry.options) {
      options.push({ ...withLiveDefaults(option), rowId: `${id}:${option.rowId}` })
    }
    for (const ticker of entry.tickers) {
      if (!tickers.includes(ticker)) tickers.push(ticker)
      const source = entry.holdings[ticker]
      if (!source) continue
      const current = holdings[ticker] ?? {
        ticker,
        shares: 0,
        avgPrice: 0,
        includeInWeight: true,
      }
      // Cost-weighted average price, so merging two lots of the same name is correct.
      const totalShares = current.shares + source.shares
      const totalCost = current.shares * current.avgPrice + source.shares * source.avgPrice
      holdings[ticker] = {
        ticker,
        shares: totalShares,
        avgPrice: totalShares ? totalCost / totalShares : 0,
        includeInWeight: true,
      }
    }
    cashBalance += entry.cashBalance
    marginDebt += entry.marginDebt
  }

  return {
    id: COMBINED_PORTFOLIO_ID,
    name: 'Combined',
    tickers,
    holdings,
    cashBalance,
    marginDebt,
    options,
    includeCashInWeight: true,
    readOnly: true,
  }
}

/** Stored rows carry the contract only; live marks start at zero each session. */
function withLiveDefaults(option: z.infer<typeof optionSchema>): OptionPosition {
  return { ...option, currentPrice: 0, hasMarketMark: false, volume: 0, openInterest: 0, impliedVolatility: 0 }
}

function toPortfolio(entry: StoredPortfolio): Portfolio {
  return { ...entry, options: entry.options.map(withLiveDefaults), readOnly: false }
}

export async function readPortfolios(): Promise<PortfolioPayload> {
  // A read immediately after a cell blur must include the queued edit.
  await writeChain
  const document = await loadDocument()
  return portfolioPayload(document)
}

function portfolioPayload(document: StoredDocument): PortfolioPayload {
  const portfolios = document.order
    .map((id) => document.portfolios[id])
    .filter((entry): entry is StoredPortfolio => Boolean(entry))
    .map(toPortfolio)

  // Combined only earns a slot once there is more than one book to combine.
  if (portfolios.length > 1) portfolios.push(buildCombined(document))

  return {
    portfolios,
    chartsWatchlists: document.chartsWatchlists,
    activeId: document.activeId,
    mainId: document.mainId,
    sourcePath: storePath(),
  }
}

/** Compare the renderer's current stored fields against the actual AppData file. */
export async function verifyStoredData(request: StoredDataVerification): Promise<boolean> {
  await writeChain
  const path = storePath()
  const raw = await readFile(path, 'utf8')
  await keepOwnerOnly(path)
  const document = importDocumentSchema.parse(JSON.parse(raw))
  if (request.kind === 'personalFinance') {
    return isDeepStrictEqual(
      personalFinanceSchema.parse(request.expected),
      document.personalFinance ?? emptyFinance(),
    )
  }
  const expected = request.expected
  const portfolios = expected.portfolios
    .filter((portfolio) => !portfolio.readOnly)
    .map((portfolio) => portfolioSchema.parse(portfolio))
  return isDeepStrictEqual(portfolios, document.order.map((id) => document.portfolios[id]))
    && expected.activeId === document.activeId
    && expected.mainId === document.mainId
}

/* ------------------------------------------------------------------ writing */

function nextPortfolioId(document: StoredDocument): string {
  for (let index = 1; index <= MAX_PORTFOLIOS; index += 1) {
    const id = `portfolio_${index}`
    if (!document.portfolios[id]) return id
  }
  throw new Error(`A maximum of ${MAX_PORTFOLIOS} portfolios is supported.`)
}

function requireEditable(document: StoredDocument, id: string): StoredPortfolio {
  const entry = document.portfolios[id]
  if (!entry) throw new Error(`Unknown portfolio ${id}.`)
  return entry
}

function requireNumber(value: number | undefined, field: string, max: number): number | undefined {
  if (value === undefined) return undefined
  if (!Number.isFinite(value) || value < 0 || value > max) {
    throw new Error(`${field} must be between 0 and ${max.toLocaleString('en-US')}.`)
  }
  return value
}

function apply(document: StoredDocument, mutation: PortfolioMutation): void {
  switch (mutation.type) {
    case 'setChartsWatchlists': {
      if (mutation.migrateOnly && document.chartsWatchlists !== undefined) return
      document.chartsWatchlists = chartsWatchlistsSchema.parse(mutation.value)
      return
    }
    case 'setActive': {
      if (mutation.id === COMBINED_PORTFOLIO_ID || document.portfolios[mutation.id]) {
        document.activeId = mutation.id
      }
      return
    }
    case 'setMain': {
      requireEditable(document, mutation.id)
      document.mainId = mutation.id
      return
    }
    case 'create': {
      if (document.order.length >= MAX_PORTFOLIOS) {
        throw new Error(`A maximum of ${MAX_PORTFOLIOS} portfolios is supported.`)
      }
      const id = nextPortfolioId(document)
      document.portfolios[id] = {
        id,
        name: mutation.name?.trim() || `Portfolio ${document.order.length + 1}`,
        tickers: [],
        holdings: {},
        cashBalance: 0,
        marginDebt: 0,
        includeCashInWeight: true,
        options: [],
      }
      document.order.push(id)
      document.activeId = id
      return
    }
    case 'rename': {
      const entry = requireEditable(document, mutation.id)
      entry.name = mutation.name.trim() || entry.name
      return
    }
    case 'delete': {
      requireEditable(document, mutation.id)
      if (document.order.length <= 1) throw new Error('The last portfolio cannot be deleted.')
      delete document.portfolios[mutation.id]
      document.order = document.order.filter((id) => id !== mutation.id)
      return
    }
    case 'reorder': {
      const wanted = mutation.order.filter((id) => document.portfolios[id])
      for (const id of document.order) if (!wanted.includes(id)) wanted.push(id)
      document.order = wanted
      return
    }
    case 'addPosition': {
      const entry = requireEditable(document, mutation.portfolioId)
      const check = validateTickerSymbol(mutation.ticker)
      if (!check.ok) throw new Error(check.reason)
      const ticker = check.ticker
      if (entry.tickers.includes(ticker)) throw new Error(`${ticker} is already in this portfolio.`)
      entry.tickers.push(ticker)
      entry.holdings[ticker] = { ticker, shares: 0, avgPrice: 0, includeInWeight: true }
      return
    }
    case 'movePositions': {
      const source = requireEditable(document, mutation.portfolioId)
      const destination = requireEditable(document, mutation.destinationId)
      if (source.id === destination.id) throw new Error('Choose a different destination portfolio.')
      const tickers = [...new Set(mutation.tickers.map((ticker) => ticker.trim().toUpperCase()))]
      if (!tickers.length) throw new Error('Select at least one position to move.')
      // Validate the entire transfer before changing either portfolio.
      for (const ticker of tickers) {
        if (!source.tickers.includes(ticker) || !source.holdings[ticker]) throw new Error(ticker + ' is no longer in the source portfolio.')
        if (destination.tickers.includes(ticker)) throw new Error(ticker + ' already exists in the destination portfolio. No positions were moved.')
      }
      for (const ticker of tickers) {
        destination.tickers.push(ticker)
        destination.holdings[ticker] = { ...source.holdings[ticker] }
        delete source.holdings[ticker]
      }
      source.tickers = source.tickers.filter((ticker) => !tickers.includes(ticker))
      return
    }
    case 'removePosition': {
      const entry = requireEditable(document, mutation.portfolioId)
      const ticker = mutation.ticker.trim().toUpperCase()
      entry.tickers = entry.tickers.filter((value) => value !== ticker)
      delete entry.holdings[ticker]
      return
    }
    case 'setPosition': {
      const entry = requireEditable(document, mutation.portfolioId)
      const ticker = mutation.ticker.trim().toUpperCase()
      if (!entry.tickers.includes(ticker)) throw new Error(`${ticker} is not in this portfolio.`)
      const holding = entry.holdings[ticker] ?? {
        ticker,
        shares: 0,
        avgPrice: 0,
        includeInWeight: true,
      }
      const shares = requireNumber(mutation.shares, 'Shares', INPUT_LIMITS.shares)
      const avgPrice = requireNumber(mutation.avgPrice, 'Average price', INPUT_LIMITS.price)
      entry.holdings[ticker] = {
        ...holding,
        shares: shares ?? holding.shares,
        avgPrice: avgPrice ?? holding.avgPrice,
        includeInWeight: mutation.includeInWeight ?? holding.includeInWeight,
      }
      return
    }
    case 'setCash': {
      const entry = requireEditable(document, mutation.portfolioId)
      entry.cashBalance = requireNumber(mutation.cashBalance, 'Cash balance', INPUT_LIMITS.money) ?? entry.cashBalance
      return
    }
    case 'setMargin': {
      const entry = requireEditable(document, mutation.portfolioId)
      entry.marginDebt = requireNumber(mutation.marginDebt, 'Margin debt', INPUT_LIMITS.money) ?? entry.marginDebt
      return
    }
    case 'setIncludeCash': {
      const entry = requireEditable(document, mutation.portfolioId)
      entry.includeCashInWeight = mutation.includeCashInWeight
      return
    }
    case 'addOption': {
      const entry = requireEditable(document, mutation.portfolioId)
      const restored = mutation.option
      entry.options.push(
        restored
          ? {
              rowId: restored.rowId || randomUUID(),
              ticker: restored.ticker.trim().toUpperCase(),
              strategy: restored.strategy || 'Calls',
              expiry: restored.expiry || '',
              strike: requireNumber(restored.strike, 'Strike', INPUT_LIMITS.strike) ?? 0,
              contracts: requireNumber(restored.contracts, 'Contracts', INPUT_LIMITS.contracts) ?? 1,
              premium: requireNumber(restored.premium, 'Premium', INPUT_LIMITS.price) ?? 0,
              status: restored.status || 'Open',
              openDate: restored.openDate || todayIso(),
            }
          : {
              rowId: randomUUID(),
              ticker: '',
              strategy: 'Calls',
              expiry: '',
              strike: 0,
              contracts: 1,
              premium: 0,
              status: 'Open',
              openDate: todayIso(),
            },
      )
      return
    }
    case 'removeOption': {
      const entry = requireEditable(document, mutation.portfolioId)
      entry.options = entry.options.filter((option) => option.rowId !== mutation.rowId)
      return
    }
    case 'setOption': {
      const entry = requireEditable(document, mutation.portfolioId)
      const index = entry.options.findIndex((option) => option.rowId === mutation.rowId)
      if (index < 0) throw new Error('That option position no longer exists.')
      const { patch } = mutation
      const current = entry.options[index]
      let nextTicker = current.ticker
      if (patch.ticker !== undefined) {
        const trimmed = patch.ticker.trim().toUpperCase()
        if (trimmed) {
          const check = validateTickerSymbol(trimmed)
          if (!check.ok) throw new Error(check.reason)
          nextTicker = check.ticker
        } else {
          nextTicker = ''
        }
      }
      entry.options[index] = {
        ...current,
        ticker: nextTicker,
        strategy: patch.strategy ?? current.strategy,
        expiry: patch.expiry ?? current.expiry,
        strike: requireNumber(patch.strike, 'Strike', INPUT_LIMITS.strike) ?? current.strike,
        contracts: requireNumber(patch.contracts, 'Contracts', INPUT_LIMITS.contracts) ?? current.contracts,
        premium: requireNumber(patch.premium, 'Premium', INPUT_LIMITS.price) ?? current.premium,
        status: patch.status ?? current.status,
        openDate: patch.openDate ?? current.openDate,
      }
      return
    }
  }
}

/**
 * Apply one mutation and return the re-read document. Mutations queue behind each other
 * so a burst of cell edits cannot interleave read-modify-write and lose one.
 */
export async function mutatePortfolios(mutation: PortfolioMutation): Promise<PortfolioPayload> {
  let failure: unknown = null
  const run = writeChain.then(async () => {
    try {
      const document = structuredClone(await loadDocument())
      checkRecordRevision(portfolioPayload(document))
      apply(document, mutation)
      normalize(document)
      await persist(document)
      cached = document
    } catch (error) {
      failure = error
    }
  })
  writeChain = run
  await run
  if (failure) throw failure
  return readPortfolios()
}

/** Commit an agent-reviewed portfolio as one write, with a compare-and-swap inside the store queue. */
export async function applyAgentPortfolioUpdate(before: Portfolio, after: Portfolio): Promise<PortfolioPayload> {
  let failure: unknown = null
  const run = writeChain.then(async () => {
    try {
      if (before.readOnly || after.readOnly || before.id !== after.id) throw new Error('Choose an editable portfolio.')
      const document = structuredClone(await loadDocument())
      const current = requireEditable(document, before.id)
      if (!isDeepStrictEqual(current, portfolioSchema.parse(before))) throw new Error('This portfolio changed after the preview. Dismiss this update and ask the agent to read it again.')
      document.portfolios[before.id] = portfolioSchema.parse(after)
      normalize(document)
      await persist(document)
      const saved = importDocumentSchema.parse(JSON.parse(await readFile(storePath(), 'utf8')))
      if (!isDeepStrictEqual(saved.portfolios[before.id], document.portfolios[before.id])) throw new Error('Could not verify the saved portfolio. Reload before repeating the update.')
      cached = document
    } catch (error) { failure = error }
  })
  writeChain = run
  await run
  if (failure) throw failure
  return readPortfolios()
}

/* --------------------------------------------------- personal finance */

export async function readPersonalFinance(): Promise<PersonalFinancePayload> {
  const document = await loadDocument()
  const finance = document.personalFinance ?? emptyFinance()
  return {
    cash: finance.cash.map((row) => ({ ...row })),
    debt: finance.debt.map((row) => ({ ...row })),
    recurringBills: finance.recurringBills.map((row) => ({ ...row })),
    totalsCurrency: finance.totalsCurrency,
    goal: { ...finance.goal },
    sourcePath: storePath(),
  }
}

function requireRow<T extends { id: string }>(rows: T[], id: string, what: string): T {
  const row = rows.find((entry) => entry.id === id)
  if (!row) throw new Error(`That ${what} no longer exists.`)
  return row
}

function requireDesc(value: string): string {
  const text = value.trim()
  if (!text) throw new Error('Enter a description.')
  return text.slice(0, MAX_ENTRY_DESC)
}

function applyFinance(finance: StoredFinance, mutation: PersonalFinanceMutation): void {
  switch (mutation.type) {
    case 'addEntry': {
      const rows = finance[mutation.category]
      if (rows.length >= MAX_FINANCE_ROWS) {
        throw new Error(`A maximum of ${MAX_FINANCE_ROWS} rows is supported.`)
      }
      const restored = mutation.entry
      rows.push(
        restored
          ? {
              id: restored.id || randomUUID(),
              desc: requireDesc(restored.desc),
              amount: requireNumber(restored.amount, 'Amount', INPUT_LIMITS.money) ?? 0,
            }
          : { id: randomUUID(), desc: 'New Item', amount: 0 },
      )
      return
    }
    case 'setEntry': {
      const row = requireRow(finance[mutation.category], mutation.id, 'row')
      if (mutation.desc !== undefined) row.desc = requireDesc(mutation.desc)
      const amount = requireNumber(mutation.amount, 'Amount', INPUT_LIMITS.money)
      if (amount !== undefined) row.amount = amount
      return
    }
    case 'removeEntry': {
      const category: FinanceCategory = mutation.category
      finance[category] = finance[category].filter((row) => row.id !== mutation.id)
      return
    }
    case 'addBill': {
      if (finance.recurringBills.length >= MAX_FINANCE_ROWS) {
        throw new Error(`A maximum of ${MAX_FINANCE_ROWS} bills is supported.`)
      }
      const restored = mutation.bill
      finance.recurringBills.push(
        restored
          ? {
              id: restored.id || randomUUID(),
              desc: requireDesc(restored.desc),
              amount: requireNumber(restored.amount, 'Amount', INPUT_LIMITS.bill) ?? 0,
              frequency: restored.frequency,
              currency: restored.currency,
            }
          : {
              id: randomUUID(),
              desc: 'New Bill',
              amount: 0,
              frequency: 'monthly',
              // The reference defaults a new bill to whatever the Totals selector shows.
              currency: finance.totalsCurrency,
            },
      )
      return
    }
    case 'setBill': {
      const bill = requireRow(finance.recurringBills, mutation.id, 'bill')
      if (mutation.desc !== undefined) bill.desc = requireDesc(mutation.desc)
      const amount = requireNumber(mutation.amount, 'Amount', INPUT_LIMITS.bill)
      if (amount !== undefined) bill.amount = amount
      if (mutation.frequency) bill.frequency = mutation.frequency
      if (mutation.currency) bill.currency = mutation.currency
      return
    }
    case 'removeBill': {
      finance.recurringBills = finance.recurringBills.filter((row) => row.id !== mutation.id)
      return
    }
    case 'setTotalsCurrency': {
      finance.totalsCurrency = mutation.currency
      return
    }
    case 'setGoal': {
      if (mutation.title !== undefined) {
        finance.goal.title = mutation.title.trim().slice(0, MAX_GOAL_TITLE) || 'Net Worth Goal'
      }
      const target = requireNumber(mutation.targetAmount, 'Goal target', INPUT_LIMITS.money)
      if (target !== undefined) finance.goal.targetAmount = target
      if (mutation.currency) finance.goal.currency = mutation.currency
      return
    }
  }
}

/** The finance twin of `mutatePortfolios`: same queue, same atomic write, same re-read. */
export async function mutatePersonalFinance(
  mutation: PersonalFinanceMutation,
): Promise<PersonalFinancePayload> {
  let failure: unknown = null
  const run = writeChain.then(async () => {
    try {
      const document = structuredClone(await loadDocument())
      document.personalFinance = document.personalFinance ?? emptyFinance()
      checkRecordRevision({ ...document.personalFinance })
      applyFinance(document.personalFinance, mutation)
      normalize(document)
      await persist(document)
      cached = document
    } catch (error) {
      failure = error
    }
  })
  writeChain = run
  await run
  if (failure) throw failure
  return readPersonalFinance()
}

/* -------------------------------------------------- backup and maintenance */

/**
 * The stored document, for the Settings page's export.
 *
 * The reference exports `user_data.json` wholesale; this is the same idea against this
 * app's own store, so an export taken here restores here.
 */
export async function exportUserData(): Promise<unknown> {
  return queued(async () => {
    const document = structuredClone(await loadDocument())
    return { ...document, chartsWatchlists: document.chartsWatchlists ?? emptyChartsWatchlists() }
  })
}

/**
 * Copy the current store aside before an import or a clear overwrites it.
 *
 * `create_rollback_backup_file` does the same in the reference. Returns an empty string
 * when there is nothing to copy yet — a first-run install has no store to lose.
 */
async function writeRollback(reason: string): Promise<string> {
  const target = storePath()
  let current: string
  try {
    current = await readFile(target, 'utf8')
  } catch {
    return ''
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = `${target}.${reason}.${stamp}.bak`
  await writeOwnerOnly(backup, current)
  return backup
}

/** Validate an exported document and make it the live store. Returns the rollback path. */
export async function importUserData(source: unknown): Promise<string> {
  const parsed = importDocumentSchema.safeParse(source)
  if (!parsed.success) throw new Error('The backup does not contain a valid holdings store.')
  let failure: unknown = null
  let rollback = ''
  const run = writeChain.then(async () => {
    try {
      await loading
      rollback = await writeRollback('before-import')
      parsed.data.personalFinance = parsed.data.personalFinance ?? emptyFinance()
      parsed.data.chartsWatchlists ??= emptyChartsWatchlists()
      const document = normalize(parsed.data)
      await persist(document)
      cached = document
    } catch (error) {
      failure = error
    }
  })
  writeChain = run
  await run
  if (failure) throw failure
  return rollback
}

export function validateUserDataImport(source: unknown): void {
  importDocumentSchema.parse(source)
}

/**
 * Drop portfolios, the tracker, options and the finance book back to an empty install.
 *
 * Settings live in their own file and are deliberately untouched, matching the
 * reference's Clear — which keeps navigation, privacy and the dashboard chart slots.
 */
export async function clearUserData(): Promise<string> {
  let failure: unknown = null
  let rollback = ''
  const run = writeChain.then(async () => {
    try {
      await loading
      rollback = await writeRollback('before-clear')
      const document = withDefaultPortfolio(emptyDocument())
      document.chartsWatchlists = emptyChartsWatchlists()
      await persist(document)
      cached = document
    } catch (error) {
      failure = error
    }
  })
  writeChain = run
  await run
  if (failure) throw failure
  return rollback
}

/* ----------------------------------------------------------------- watching */

/**
 * Notify when the store changes underneath us — a second window of this app, or the
 * user editing the file by hand. Portfolios and the finance section share the file, so
 * one watcher covers both.
 */
export function watchPortfolios(onChange: (metadataOnly?: boolean) => void): () => void {
  const path = storePath()
  let watcher: FSWatcher | null = null
  let timer: NodeJS.Timeout | null = null
  let stopped = false

  const schedule = () => {
    if (stopped) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(async () => {
      if (stopped) return
      try {
        const contents = await readFile(path, 'utf8')
        if (stopped || contents === lastWrittenDocument) return
        lastWrittenDocument = undefined
        const before = cached ? portfolioMarketInputs(portfolioPayload(cached)) : undefined
        cached = null
        const after = portfolioMarketInputs(await readPortfolios())
        if (!stopped) onChange(before !== undefined && before === after)
      } catch {
        cached = null
        if (!stopped) onChange()
      }
    }, 300)
  }

  const start = () => {
    if (stopped) return
    try {
      watcher = watch(dirname(path), (_event, filename) => {
        // Ignore our own `.tmp` writes; only the finished rename matters.
        if (filename && String(filename) === 'portfolio.json') schedule()
      })
    } catch {
      watcher = null
    }
  }

  // The directory may not exist until the first write, so create it before watching.
  void mkdir(dirname(path), { recursive: true }).then(start, () => undefined)

  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    watcher?.close()
  }
}
