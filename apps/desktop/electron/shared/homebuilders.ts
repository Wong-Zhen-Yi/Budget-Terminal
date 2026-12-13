import type { BackgroundRequest, NewsArticle } from './contract.js'
import { FRESHNESS } from './freshness.js'

export interface HomebuilderCompany {
  symbol: string
  name: string
  kind: 'builder' | 'benchmark'
  focus: string
  sourceUrl: string
}
export interface HomebuildersRequest extends BackgroundRequest { force?: boolean }
export type HomebuilderStatus = 'loaded' | 'partial' | 'stale' | 'unavailable'
export interface HomebuilderPoint { date: string; close: number }
export interface HomebuilderMarket {
  priceSource?: string
  changeBasis?: '24h' | 'previous-close'
  price: number | null
  dailyChange: number | null
  marketCap: number | null
  quoteTime: number | null
  history: HomebuilderPoint[]
}
export interface HomebuilderProfile {
  description: string
  trailingPe: number | null
  forwardPe: number | null
  revenue: number | null
  revenueGrowth: number | null
  grossMargin: number | null
  priceToBook: number | null
  returnOnEquity: number | null
  earningsDate: number | null
}
export interface HomebuilderRow {
  company: HomebuilderCompany
  market: HomebuilderMarket | null
  profile: HomebuilderProfile | null
  news: NewsArticle[]
  progress: Record<'market' | 'profile' | 'news', HomebuilderStatus>
  fetchedAt: Record<'market' | 'profile' | 'news', number | null>
}
export interface HomebuildersPayload { rows: HomebuilderRow[]; fetchedAt: number; catalogReviewedAt: string }

import { catalogComparison, catalogLaneStatus, catalogNews, catalogOverview, finite, priceReturn, rowReturns } from './catalogFocus.js'
export { finite, priceReturn, rowReturns }

export const homebuilderLaneStatus = (row: HomebuilderRow, lane: keyof HomebuilderRow['progress'], now: number): HomebuilderStatus =>
  catalogLaneStatus(row, lane, FRESHNESS.homebuilders, now)
export const homebuilderOverview = (rows: HomebuilderRow[]) =>
  catalogOverview(rows.filter(row => row.company.kind === 'builder'))
export const homebuilderComparison = (rows: HomebuilderRow[], startDate: string) => catalogComparison(rows, startDate)
export const homebuilderNews = (rows: HomebuilderRow[]): NewsArticle[] => catalogNews(rows)
