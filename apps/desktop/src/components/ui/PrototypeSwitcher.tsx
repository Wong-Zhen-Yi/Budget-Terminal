import { useCallback, useEffect, useState } from 'react'

import { isTextEntry } from '@/lib/shortcuts'

/**
 * PROTOTYPE ONLY — the floating bar that flips between design variants of one page.
 *
 * Lives on prototype branches, never on main. The variant key is kept in sessionStorage so
 * a reload keeps the variant being judged; nothing else persists.
 *
 * `[` and `]` cycle. The bare arrows are not used: Alt+Left/Right and Cmd+[/] step the tab
 * strip in `App.tsx`, and the News page walks stories with the up and down arrows.
 */
export function usePrototypeVariant<K extends string>(storageKey: string, keys: readonly K[]): [K, (key: K) => void] {
  const [variant, setVariantState] = useState<K>(() => {
    const stored = sessionStorage.getItem(storageKey) as K | null
    return stored && keys.includes(stored) ? stored : keys[0]!
  })
  const setVariant = useCallback((key: K) => {
    sessionStorage.setItem(storageKey, key)
    setVariantState(key)
  }, [storageKey])
  return [variant, setVariant]
}

export function PrototypeSwitcher<K extends string>({
  variants,
  current,
  onChange,
}: {
  variants: ReadonlyArray<{ key: K; name: string }>
  current: K
  onChange: (key: K) => void
}) {
  const index = Math.max(0, variants.findIndex((variant) => variant.key === current))
  const step = useCallback(
    (delta: number) => {
      const next = variants[(index + delta + variants.length) % variants.length]
      if (next) onChange(next.key)
    },
    [index, variants, onChange],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey || isTextEntry(event.target)) return
      if (event.key === '[') step(-1)
      else if (event.key === ']') step(1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [step])

  const active = variants[index]
  return (
    <div
      role="toolbar"
      aria-label="Prototype variant"
      className="fixed top-[58px] left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border-strong bg-black/85 px-1.5 py-1 text-2xs text-text shadow-2xl backdrop-blur"
    >
      <button type="button" onClick={() => step(-1)} aria-label="Previous variant" className="rounded-full px-2.5 py-1 hover:bg-surface-hover">
        ←
      </button>
      <span className="min-w-[14rem] text-center">
        <span className="pr-1.5 text-text-dim">PROTOTYPE</span>
        <span className="num font-semibold">{active?.key}</span>
        <span className="text-text-muted"> ({active?.name})</span>
        <span className="pl-1.5 text-text-dim num">{index + 1}/{variants.length} · [ ]</span>
      </span>
      <button type="button" onClick={() => step(1)} aria-label="Next variant" className="rounded-full px-2.5 py-1 hover:bg-surface-hover">
        →
      </button>
    </div>
  )
}
