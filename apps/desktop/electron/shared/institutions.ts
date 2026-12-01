import type {
  InstitutionActivityPayload,
  InstitutionActivityRow,
  InstitutionManagerRow,
  InstitutionQuarterTotals,
  InstitutionSymbolRow,
} from './contract.js'

/** How many consensus stocks a payload carries; the page and exports read from these. */
export const INSTITUTION_SYMBOL_LIMIT = 60

/** DATAROMA writes a full exit as a bare "Sell" and a new position as a bare "Buy". */
export function institutionActionKind(row: Pick<InstitutionActivityRow, 'action' | 'activity'>): 'new' | 'add' | 'reduce' | 'exit' {
  const action = (row.action || row.activity.split(/\s+/, 1)[0] || '').toLowerCase()
  if (action === 'buy') return 'new'
  if (action === 'add') return 'add'
  if (action === 'sell') return 'exit'
  return 'reduce'
}

/**
 * Collapse one quarter's manager-by-manager activity into per-stock consensus and
 * whole-quarter totals. Each manager counts once per side of a stock.
 */
export function summarizeInstitutionQuarter(
  rows: InstitutionActivityRow[],
  limit = INSTITUTION_SYMBOL_LIMIT,
): { symbolRows: InstitutionSymbolRow[]; totals: InstitutionQuarterTotals } {
  const bySymbol = new Map<string, InstitutionSymbolRow & { buyerKeys: Set<string>; sellerKeys: Set<string> }>()
  const managers = new Set<string>()
  const totals: InstitutionQuarterTotals = { managers: 0, buys: 0, sells: 0, newPositions: 0, exits: 0, symbols: 0 }
  for (const row of rows) {
    if (!row.symbol) continue
    const manager = row.managerId || row.manager
    managers.add(manager)
    const kind = institutionActionKind(row)
    let entry = bySymbol.get(row.symbol)
    if (!entry) {
      entry = {
        symbol: row.symbol,
        company: row.company,
        buyers: 0,
        sellers: 0,
        newPositions: 0,
        exits: 0,
        buyWeight: 0,
        sellWeight: 0,
        buyerNames: [],
        sellerNames: [],
        sourceUrl: row.sourceUrl,
        buyerKeys: new Set(),
        sellerKeys: new Set(),
      }
      bySymbol.set(row.symbol, entry)
    }
    if (!entry.company && row.company) entry.company = row.company
    const weight = Math.abs(Number.isFinite(row.changeToPortfolioPct) ? row.changeToPortfolioPct : 0)
    if (row.side === 'buy') {
      totals.buys += 1
      if (kind === 'new') totals.newPositions += 1
      entry.buyWeight += weight
      if (entry.buyerKeys.has(manager)) continue
      entry.buyerKeys.add(manager)
      entry.buyers += 1
      if (kind === 'new') entry.newPositions += 1
      entry.buyerNames.push(row.manager)
    } else {
      totals.sells += 1
      if (kind === 'exit') totals.exits += 1
      entry.sellWeight += weight
      if (entry.sellerKeys.has(manager)) continue
      entry.sellerKeys.add(manager)
      entry.sellers += 1
      if (kind === 'exit') entry.exits += 1
      entry.sellerNames.push(row.manager)
    }
  }
  totals.managers = managers.size
  totals.symbols = bySymbol.size
  const symbolRows = [...bySymbol.values()]
    .map(({ buyerKeys: _buyers, sellerKeys: _sellers, ...entry }) => ({
      ...entry,
      buyWeight: Math.round(entry.buyWeight * 100) / 100,
      sellWeight: Math.round(entry.sellWeight * 100) / 100,
    }))
    .sort((left, right) =>
      (right.buyers + right.sellers) - (left.buyers + left.sellers)
      || Math.abs(right.buyers - right.sellers) - Math.abs(left.buyers - left.sellers)
      || (right.buyWeight + right.sellWeight) - (left.buyWeight + left.sellWeight)
      || left.symbol.localeCompare(right.symbol))
    .slice(0, Math.max(0, limit))
  return { symbolRows, totals }
}

/**
 * Consensus for a payload. Payloads persisted before consensus existed carry only the
 * ranked buy and sell rows, so those are summarized instead of showing an empty panel.
 */
export function institutionConsensus(
  payload: InstitutionActivityPayload,
): { symbolRows: InstitutionSymbolRow[]; totals: InstitutionQuarterTotals } {
  if (Array.isArray(payload.symbolRows) && payload.totals) {
    return { symbolRows: payload.symbolRows, totals: payload.totals }
  }
  const fallback = summarizeInstitutionQuarter([...payload.buyRows, ...payload.sellRows])
  return { ...fallback, totals: { ...fallback.totals, managers: payload.managerRows.length || fallback.totals.managers } }
}

function exportValue(value: unknown): string {
  const text = Array.isArray(value)
    ? value.map((item) => String(item ?? '')).filter(Boolean).join(', ')
    : String(value ?? '')
  return text.replaceAll('|', '/').replace(/[\r\n]+/g, ' ').trim()
}

function appendRows<T>(
  lines: string[],
  title: string,
  rows: T[],
  columns: Array<{ label: string; value: (row: T) => unknown }>,
): void {
  lines.push('', `## ${title}`)
  lines.push(columns.map((column) => column.label).join(' | '))
  lines.push(columns.map(() => '---').join(' | '))
  if (!rows.length) {
    lines.push(['(no loaded rows)', ...columns.slice(1).map(() => '')].join(' | '))
    return
  }
  for (const row of rows) {
    lines.push(columns.map((column) => exportValue(column.value(row))).join(' | '))
  }
}

const ACTIVITY_COLUMNS: Array<{
  label: string
  value: (row: InstitutionActivityRow) => unknown
}> = [
  { label: 'period', value: (row) => row.period },
  { label: 'symbol', value: (row) => row.symbol },
  { label: 'company', value: (row) => row.company },
  { label: 'manager', value: (row) => row.manager },
  { label: 'activity', value: (row) => row.activity },
  { label: 'share_change', value: (row) => row.shareChange },
  { label: 'approx_flow', value: (row) => row.approxFlow },
  { label: 'hold_price', value: (row) => row.holdPrice },
  { label: 'change_to_portfolio', value: (row) => row.changeToPortfolio },
  { label: 'source_url', value: (row) => row.sourceUrl },
]

export function institutionActivityClipboard(
  payload: InstitutionActivityPayload,
  generatedAt = new Date(),
): string {
  const lines = [
    '# Institutions Buys/Sells Export',
    `Generated: ${generatedAt.toISOString().slice(0, 19)}`,
    `Active quarter: ${payload.activePeriod || 'N/A'}`,
    '',
    'Approximate dollar flow uses share change multiplied by DATAROMA Hold Price. It is not an exact execution-dollar figure.',
    '',
  ]
  appendRows(lines, 'Manager Consensus', institutionConsensus(payload).symbolRows, [
    { label: 'symbol', value: (row) => row.symbol },
    { label: 'company', value: (row) => row.company },
    { label: 'buyers', value: (row) => row.buyers },
    { label: 'sellers', value: (row) => row.sellers },
    { label: 'new_positions', value: (row) => row.newPositions },
    { label: 'exits', value: (row) => row.exits },
    { label: 'buyer_portfolio_change', value: (row) => `${row.buyWeight.toFixed(2)}%` },
    { label: 'seller_portfolio_change', value: (row) => `${row.sellWeight.toFixed(2)}%` },
  ])
  appendRows(lines, 'Top Institutional Buying', payload.buyRows, ACTIVITY_COLUMNS)
  appendRows(lines, 'Top Institutional Selling', payload.sellRows, ACTIVITY_COLUMNS)
  return `${lines.join('\n').trim()}\n`
}

export function institutionManagersClipboard(
  payload: InstitutionActivityPayload,
  generatedAt = new Date(),
): string {
  const lines = [
    '# Institutions Superinvestors Export',
    `Generated: ${generatedAt.toISOString().slice(0, 19)}`,
    `Active quarter: ${payload.activePeriod || 'N/A'}`,
    '',
  ]
  appendRows<InstitutionManagerRow>(lines, 'Superinvestors', payload.managerRows, [
    { label: 'manager', value: (row) => row.manager },
    { label: 'id', value: (row) => row.managerId },
    { label: 'period', value: (row) => row.period },
    { label: 'buys', value: (row) => row.buyCount },
    { label: 'sells', value: (row) => row.sellCount },
    { label: 'top_activity', value: (row) => row.topActivity },
    { label: 'source_url', value: (row) => row.sourceUrl },
  ])
  return `${lines.join('\n').trim()}\n`
}

export function formatInstitutionMoney(value: number): string {
  const absolute = Math.abs(Number.isFinite(value) ? value : 0)
  if (absolute >= 1_000_000_000) return `$${(absolute / 1_000_000_000).toFixed(2)}B`
  if (absolute >= 1_000_000) return `$${(absolute / 1_000_000).toFixed(2)}M`
  if (absolute >= 1_000) return `$${(absolute / 1_000).toFixed(1)}K`
  return `$${absolute.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
}
