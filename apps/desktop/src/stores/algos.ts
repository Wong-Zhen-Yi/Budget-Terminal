import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import { ALGO_IDS, ALGO_RANGES, type AlgoId, type AlgoRange } from '@shared/contract'

const STORE_VERSION = 1

export const ALGO_SORTS = ['label', 'returnPct', 'sharpe', 'maxDrawdownPct', 'winRatePct', 'trades'] as const
export type AlgoSort = (typeof ALGO_SORTS)[number]

interface AlgosPageState {
  symbol: string
  range: AlgoRange
  strategy: AlgoId
  /** Algos left off the equity chart. New ones start on it. */
  hidden: AlgoId[]
  sort: AlgoSort
  descending: boolean
  setSymbol: (symbol: string) => void
  setRange: (range: AlgoRange) => void
  setStrategy: (strategy: AlgoId) => void
  toggleHidden: (strategy: AlgoId) => void
  setAllHidden: (hidden: boolean) => void
  sortBy: (sort: AlgoSort) => void
}

export const useAlgosPage = create<AlgosPageState>()(
  persist(
    (set) => ({
      symbol: 'AAPL',
      range: '3Y',
      strategy: 'sma',
      hidden: [],
      sort: 'returnPct',
      descending: true,
      setSymbol: (symbol) => set({ symbol: symbol.trim().toUpperCase() || 'AAPL' }),
      setRange: (range) => set({ range: ALGO_RANGES.includes(range) ? range : '3Y' }),
      setStrategy: (strategy) => set({ strategy }),
      toggleHidden: (strategy) => set(({ hidden }) => ({
        hidden: hidden.includes(strategy) ? hidden.filter((id) => id !== strategy) : [...hidden, strategy],
      })),
      setAllHidden: (hidden) => set({ hidden: hidden ? [...ALGO_IDS] : [] }),
      sortBy: (sort) => set((state) => state.sort === sort
        ? { descending: !state.descending }
        : { sort, descending: sort !== 'label' }),
    }),
    { name: 'budget-terminal:algos', version: STORE_VERSION },
  ),
)
