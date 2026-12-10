import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { profileStorage } from './profileStorage'

/** Device-only presentation preference. Credentials remain in main-process safeStorage. */
export const useAuthPrompt = create<{
  hidden: boolean
  setHidden: (hidden: boolean) => void
}>()(persist((set) => ({
  // Opt-in only: do not interrupt startup with cloud sign-in.
  hidden: true,
  setHidden: (hidden) => set({ hidden }),
}), {
  // v2 resets the old default-on preference so existing installs stop prompting at launch.
  name: 'budget-terminal:auth-prompt-v2',
  storage: profileStorage,
  partialize: (state) => ({ hidden: state.hidden }),
  merge: (saved, current) => {
    const prior = saved as { hidden?: unknown } | null
    return {
      ...current,
      hidden: typeof prior?.hidden === 'boolean' ? prior.hidden : true,
    }
  },
}))
