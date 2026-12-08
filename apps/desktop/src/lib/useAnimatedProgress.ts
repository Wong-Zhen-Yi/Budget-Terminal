import { useCallback, useEffect, useRef, useState } from 'react'

/** Cubic ease-out — matches `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` feel for UI reveals. */
export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3)
}

export function linear(t: number): number {
  return t
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * A 0..1 value that sweeps from zero to one when replayed.
 *
 * Driven with rAF (same idea as the reference's 33ms `QTimer`s) without pinning a fixed
 * frame budget. `replay` starts a fresh sweep; callers that fire on a button should gate
 * on `playing` so a mid-flight press does not hard-restart from zero.
 *
 * `prefers-reduced-motion: reduce` snaps to the final value — keep the settled state,
 * drop the movement.
 *
 * The start time is state rather than a ref so the loop lives in an effect keyed on it.
 * That matters under StrictMode, which mounts, tears down and remounts: a loop started
 * outside the effect would be cancelled by the teardown and never restart, leaving the
 * chart stuck mid-sweep.
 */
export function useAnimatedProgress(
  durationMs: number,
  easing: (t: number) => number = linear,
): { progress: number; replay: () => void; playing: boolean } {
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [progress, setProgress] = useState(1)
  const easingRef = useRef(easing)
  easingRef.current = easing

  const replay = useCallback(() => {
    if (prefersReducedMotion()) {
      setStartedAt(null)
      setProgress(1)
      return
    }
    // Set 0 in the same turn as the start time so `playing` is true before paint and
    // a gated control cannot double-fire on the pre-effect frame.
    setProgress(0)
    setStartedAt(performance.now())
  }, [])

  useEffect(() => {
    if (startedAt === null) return
    let frame = 0
    const step = (now: number) => {
      const elapsed = Math.min(1, (now - startedAt) / Math.max(durationMs, 1))
      setProgress(easingRef.current(elapsed))
      if (elapsed < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [startedAt, durationMs])

  const playing = startedAt !== null && progress < 1
  return { progress, replay, playing }
}
