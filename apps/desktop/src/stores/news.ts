import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import type { NewsFilter, NewsSort } from '@shared/news'

/**
 * How the News page is being read.
 *
 * Only reading preferences persist. The free-text filter, the ticker-search box, the
 * selected story and which desks are expanded stay in the page's own `useState` —
 * persisting a filter string would open the page showing three articles with nothing on
 * screen explaining why.
 */
interface NewsState {
  filter: NewsFilter
  sort: NewsSort
  /** Off turns the thumbnail proxy off entirely, for a slow connection. */
  showImages: boolean
  setFilter: (filter: NewsFilter) => void
  setSort: (sort: NewsSort) => void
  toggleImages: () => void
}

export const useNewsPageStore = create<NewsState>()(
  persist(
    (set) => ({
      filter: 'all',
      sort: 'newest',
      showImages: true,
      setFilter: (filter) => set({ filter }),
      setSort: (sort) => set({ sort }),
      toggleImages: () => set((state) => ({ showImages: !state.showImages })),
    }),
    {
      name: 'budget-terminal:news',
      // Version 2 dropped the reader rail's open flag and width.
      version: 2,
      migrate: (persisted) => {
        const { filter, sort, showImages } = (persisted ?? {}) as Partial<NewsState>
        return { filter: filter ?? 'all', sort: sort ?? 'newest', showImages: showImages ?? true } as NewsState
      },
      partialize: ({ filter, sort, showImages }) => ({ filter, sort, showImages }),
    },
  ),
)
