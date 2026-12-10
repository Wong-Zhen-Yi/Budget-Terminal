import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import { ALGO_RANGES, type AlgoId, type AlgoRange } from '@shared/contract'

const STORE_VERSION = 1

interface AlgosPageState {
  symbol: string
  range: AlgoRange
  strategy: AlgoId
  setSymbol: (symbol: string) => void
  setRange: (range: AlgoRange) => void
  setStrategy: (strategy: AlgoId) => void
}

export const useAlgosPage = create<AlgosPageState>()(
  persist(
    (set) => ({
      symbol: 'AAPL',
      range: '3Y',
      strategy: 'sma',
      setSymbol: (symbol) => set({ symbol: symbol.trim().toUpperCase() || 'AAPL' }),
      setRange: (range) => set({ range: ALGO_RANGES.includes(range) ? range : '3Y' }),
      setStrategy: (strategy) => set({ strategy }),
    }),
    { name: 'budget-terminal:algos', version: STORE_VERSION },
  ),
)
