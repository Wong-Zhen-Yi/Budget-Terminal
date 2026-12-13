import type { BackgroundRequest, NewsArticle } from './contract.js'
import { FRESHNESS } from './freshness.js'

export const SEMICONDUCTOR_GROUPS = [
  { id: 'design', label: 'Chip design', description: 'Fabless compute, connectivity, analog and specialty chip designers.' },
  { id: 'integrated', label: 'Integrated manufacturers', description: 'Companies designing and manufacturing their own semiconductors.' },
  { id: 'foundry', label: 'Foundries', description: 'Contract wafer fabrication and process development.' },
  { id: 'memory', label: 'Memory', description: 'DRAM, NAND and specialty nonvolatile memory.' },
  { id: 'equipment', label: 'Equipment', description: 'Wafer fabrication, deposition, etch and process control equipment.' },
  { id: 'test-packaging', label: 'Test & packaging', description: 'Chip assembly, advanced packaging, test and inspection.' },
  { id: 'eda-ip', label: 'Design software & IP', description: 'Electronic design automation, semiconductor IP and yield software.' },
  { id: 'materials', label: 'Materials & suppliers', description: 'Wafers, masks, chemicals and specialist components for chip manufacturing.' },
] as const
export type SemiconductorGroup = (typeof SEMICONDUCTOR_GROUPS)[number]['id']
export interface SemiconductorCompany {
  symbol: string
  name: string
  group: SemiconductorGroup
  headquarters: string
  country: 'United States'
  exchange: 'Nasdaq' | 'NYSE' | 'NYSE American'
  rationale: string
  diversified: boolean
  cik: string
  sourceUrls: string[]
  reviewedAt: string
}
export interface SemiconductorsRequest extends BackgroundRequest { force?: boolean }
export type SemiconductorStatus = 'loaded' | 'partial' | 'stale' | 'unavailable'
export interface SemiconductorPoint { date: string; close: number }
export interface SemiconductorMarket {
  priceSource?: string
  changeBasis?: '24h' | 'previous-close'
  price: number | null
  dailyChange: number | null
  marketCap: number | null
  quoteTime: number | null
  history: SemiconductorPoint[]
}
export interface SemiconductorProfile {
  description: string
  trailingPe: number | null
  forwardPe: number | null
  revenue: number | null
  revenueGrowth: number | null
  grossMargin: number | null
  earningsDate: number | null
}
export interface SemiconductorRow {
  company: SemiconductorCompany
  market: SemiconductorMarket | null
  profile: SemiconductorProfile | null
  news: NewsArticle[]
  progress: Record<'market' | 'profile' | 'news', SemiconductorStatus>
  fetchedAt: Record<'market' | 'profile' | 'news', number | null>
}
export interface SemiconductorsPayload { rows: SemiconductorRow[]; fetchedAt: number; catalogReviewedAt: string }

import { catalogComparison, catalogLaneStatus, catalogNews, catalogOverview, finite, priceReturn, rowReturns } from './catalogFocus.js'
export { finite, priceReturn, rowReturns }

export const semiconductorLaneStatus = (row: SemiconductorRow, lane: keyof SemiconductorRow['progress'], now: number): SemiconductorStatus =>
  catalogLaneStatus(row, lane, FRESHNESS.semiconductors, now)
export const semiconductorOverview = (rows: SemiconductorRow[]) => catalogOverview(rows)
export const semiconductorComparison = (rows: SemiconductorRow[], startDate: string) => catalogComparison(rows, startDate)
export const semiconductorNews = (rows: SemiconductorRow[]): NewsArticle[] => catalogNews(rows)
