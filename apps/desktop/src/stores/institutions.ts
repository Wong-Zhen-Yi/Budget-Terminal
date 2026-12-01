import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * The Institutions page's selections. An empty dossier symbol means "follow the quarter's
 * most-traded stock", which is also what startup preloading warms, so a first visit opens
 * on a ready dossier.
 */
interface InstitutionsState {
  /** Quarter label such as "Q3 2026"; empty is the latest filed quarter. */
  quarter: string
  /** Stock shown in the dossier; empty follows the top consensus stock. */
  symbol: string
  setQuarter: (quarter: string) => void
  setSymbol: (symbol: string) => void
}

export function normalizeInstitutionSymbol(value: string): string {
  return value.toUpperCase().trim().replace(/[^A-Z0-9.-]+/g, '')
}

export const useInstitutionsPage = create<InstitutionsState>()(
  persist(
    (set) => ({
      quarter: '',
      symbol: '',
      setQuarter: (quarter) => set({ quarter: quarter.replace(/\s+/g, ' ').trim() }),
      setSymbol: (symbol) => set({ symbol: normalizeInstitutionSymbol(symbol) }),
    }),
    {
      name: 'institutions-page',
      version: 1,
      // The quarter is not kept: a new 13F season should open on the newest quarter.
      partialize: (state) => ({ symbol: state.symbol }),
    },
  ),
)
