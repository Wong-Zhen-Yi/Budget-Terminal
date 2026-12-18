import { sectorFor } from './sectors.js'
import type { PositionRow } from './portfolioMath.js'

/** Direct long exposure. Never scale partial marks to 100%. */
export function exposureReport(rows: PositionRow[]) {
  const held = rows.filter(row => row.includeInWeight && row.shares > 0)
  const missing = held.filter(row => row.marketValue === null).map(row => row.ticker)
  const marked = held.filter(row => row.marketValue !== null)
  const value = marked.reduce((sum, row) => sum + row.marketValue!, 0)
  const cost = marked.reduce((sum, row) => sum + row.cost, 0)
  const gain = marked.length ? value - cost : null
  const complete = !missing.length && marked.length > 0
  const sectors = new Map<string, number>()
  const positions = marked.map(row => {
    const sector = sectorFor(row.ticker, row.sector)
    const amount = row.marketValue!
    sectors.set(sector, (sectors.get(sector) ?? 0) + amount)
    return { ticker: row.ticker, amount, gain: amount - row.cost, sector,
      weight: complete && value > 0 ? amount / value * 100 : null,
      contribution: complete && cost > 0 ? (amount - row.cost) / cost * 100 : null }
  }).sort((a, b) => b.amount - a.amount)
  const groups = Array.from(sectors, ([name, amount]) => ({
    name, amount, weight: complete && value > 0 ? amount / value * 100 : null,
  })).sort((a, b) => b.amount - a.amount)
  return {
    missing, positions, groups, value: marked.length ? value : null, gain,
    growth: complete && gain !== null && cost > 0 ? gain / cost * 100 : null,
    topThree: complete && value > 0 ? positions.slice(0, 3).reduce((sum, row) => sum + row.weight!, 0) : null,
  }
}
