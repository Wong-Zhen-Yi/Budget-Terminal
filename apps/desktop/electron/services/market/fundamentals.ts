import type { FundamentalsSource } from './adapter.js'
import { fundamentalsSource } from './registry.js'

export const getFundamentals: FundamentalsSource['facts'] = (tickers, force) => fundamentalsSource().facts(tickers, force)
export const getCompanySummary: FundamentalsSource['summary'] = (symbol, modules) => fundamentalsSource().summary(symbol, modules)
export const requireCompanySummary: FundamentalsSource['requireSummary'] = (symbol, modules) => fundamentalsSource().requireSummary(symbol, modules)
