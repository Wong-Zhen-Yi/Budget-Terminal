import { useAlgosPage } from '@/stores/algos'
import { useCalendarPage } from '@/stores/calendar'
import { useChartsStore } from '@/stores/charts'
import { useCryptoWorkspace } from '@/stores/crypto'
import { useDashboard } from '@/stores/dashboard'
import { useDefeatBetaTerminal } from '@/stores/defeatbeta'
import { useEtfPage } from '@/stores/etf'
import { useFundamentalsStore } from '@/stores/fundamentals'
import { useIpoPage } from '@/stores/ipo'
import { useNewsPageStore } from '@/stores/news'
import { useOptionsPage } from '@/stores/options'
import { useProjectionsPage } from '@/stores/projections'
import { useScorecard } from '@/stores/scorecard'
import { useStocksPage } from '@/stores/stocks'
import { useUpDownPage } from '@/stores/upDown'
import { useValuationPage } from '@/stores/valuation'
import { subscribeRequestInputs } from './requestInputs'

function input<S, T>(
  store: { getState: () => S; subscribe: (listener: (state: S) => void) => () => void },
  select: (state: S) => T,
) {
  return {
    read: () => select(store.getState()),
    subscribe: (changed: () => void) => subscribeRequestInputs(store, select, changed),
  }
}

/**
 * The saved page selections startup loading depends on, one entry per store.
 *
 * `buildTasks` receives these values and nothing else from the page stores, and a change to
 * any of them replans startup loading. A task that needs another field has to add it here,
 * so a new selection cannot be read without also being watched. Layout, privacy and
 * navigation preferences stay out: they must not restart loading.
 */
const INPUTS = {
  algos: input(useAlgosPage, s => s.symbol),
  stocks: input(useStocksPage, s => s.symbol),
  fundamentals: input(useFundamentalsStore, s => s.symbol),
  calendar: input(useCalendarPage, ({ year, month, earningsYear }) => ({ year, month, earningsYear })),
  ipoYear: input(useIpoPage, s => s.completedYear),
  scorecard: input(useScorecard, s => s.symbols),
  defeatbeta: input(useDefeatBetaTerminal, s => s.symbol),
  dashboard: input(useDashboard, ({ symbol, timeframe, portfolioId, center }) => ({ symbol, timeframe, portfolioId, showNews: center === 'News' })),
  etf: input(useEtfPage, s => s.ticker),
  upDown: input(useUpDownPage, ({ activeSource, interval, customSymbols }) =>
    ({ source: activeSource, interval, customSymbols: activeSource === 'custom' ? customSymbols : [] })),
  news: input(useNewsPageStore, ({ showImages, filter, sort }) => ({ showImages, filter, sort })),
  charts: input(useChartsStore, ({ symbol, interval, range, multiInterval }) => ({ symbol, interval, range, multiInterval })),
  crypto: input(useCryptoWorkspace, ({ symbol, interval }) => ({ symbol, interval })),
  valuation: input(useValuationPage, ({ ticker, customPeersByTicker }) => ({ ticker, customPeers: customPeersByTicker[ticker] ?? [] })),
  projections: input(useProjectionsPage, ({ symbol, timeframe }) => ({ symbol, timeframe })),
  options: input(useOptionsPage, ({ loaded, symbol, expiry }) => ({ loaded, symbol, expiry })),
}

export type StartupInputs = { [Page in keyof typeof INPUTS]: ReturnType<(typeof INPUTS)[Page]['read']> }

export function readStartupInputs(): StartupInputs {
  return Object.fromEntries(Object.entries(INPUTS).map(([page, { read }]) => [page, read()])) as StartupInputs
}

export function subscribeStartupInputs(changed: () => void): Array<() => void> {
  return Object.values(INPUTS).map(({ subscribe }) => subscribe(changed))
}
