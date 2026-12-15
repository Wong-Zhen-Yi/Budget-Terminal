import { useEffect, useId, useRef, useState } from 'react'
import { parseStrictNumber } from '@shared/inputValidation'
import { useNumberPrivacy } from './NumberPrivacy'

interface NumberInputProps {
  value: number
  onCommit: (value: number) => void
  /** Decimal places shown while the field is not being edited. */
  decimals?: number
  prefix?: string
  /**
   * Unit drawn after the number, e.g. `%` or `x`. Without it a form of bare decimals is
   * ambiguous — a 2.5 terminal growth and a 15.0 exit multiple read alike.
   */
  suffix?: string
  min?: number
  max?: number
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

/**
 * A numeric cell that only reports a value when the edit is finished.
 *
 * Committing on every keystroke would write the store on each digit — typing "150"
 * would pass through 1 and 15 first. This keeps a local draft and commits on blur or
 * Enter, reverts on Escape or empty input, flags invalid values inline without shifting
 * surrounding table rows, and re-syncs whenever the stored value changes underneath.
 */
export function NumberInput({
  value,
  onCommit,
  decimals,
  prefix = '',
  suffix = '',
  min = 0,
  max = Number.POSITIVE_INFINITY,
  disabled = false,
  className = '',
  'aria-label': ariaLabel,
}: NumberInputProps) {
  const maskNumbers = useNumberPrivacy()
  const display = decimals === undefined ? String(value) : value.toFixed(decimals)
  const [draft, setDraft] = useState(display)
  const [editing, setEditing] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const cancelBlur = useRef(false)
  const clearTimer = useRef<number | null>(null)
  const errorId = useId()

  useEffect(() => {
    if (!editing) setDraft(display)
  }, [display, editing])

  useEffect(() => {
    return () => {
      if (clearTimer.current !== null) window.clearTimeout(clearTimer.current)
    }
  }, [])

  const showFeedback = (message: string) => {
    setFeedback(message)
    if (clearTimer.current !== null) window.clearTimeout(clearTimer.current)
    clearTimer.current = window.setTimeout(() => {
      setFeedback(null)
      clearTimer.current = null
    }, 4500)
  }

  const liveCheck = editing && draft.trim() !== '' ? parseStrictNumber(draft, { min, max }) : null
  const liveError = liveCheck && !liveCheck.ok ? liveCheck.reason : null
  const activeError = liveError ?? feedback
  const isInvalid = Boolean(activeError)

  const commit = () => {
    setEditing(false)
    if (cancelBlur.current) {
      cancelBlur.current = false
      setFeedback(null)
      return
    }
    if (maskNumbers) return
    const result = parseStrictNumber(draft, { min, max })
    if (!result.ok) {
      setDraft(display)
      showFeedback(result.reason)
      return
    }
    setFeedback(null)
    setDraft(display)
    if (result.value !== value) onCommit(result.value)
  }

  if (maskNumbers) {
    return <span aria-label={ariaLabel} className={`num inline-block px-1 text-right text-2xs text-text ${className}`}>****</span>
  }

  return (
    <div className={`relative inline-flex items-center ${className}`}>
      {prefix ? (
        <span className="pointer-events-none absolute left-1 text-2xs text-text-dim">{prefix}</span>
      ) : null}
      <input
        aria-label={ariaLabel}
        aria-invalid={isInvalid || undefined}
        aria-describedby={activeError ? errorId : undefined}
        title={activeError ?? undefined}
        disabled={disabled}
        value={editing ? draft : display}
        inputMode="decimal"
        spellCheck={false}
        // Keep selection drags in this editor, even when the pointer crosses another cell.
        onPointerDown={(event) => {
          if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onDragStart={(event) => event.preventDefault()}
        onFocus={(event) => {
          cancelBlur.current = false
          setFeedback(null)
          setEditing(true)
          setDraft(display)
          event.currentTarget.select()
        }}
        onChange={(event) => {
          setFeedback(null)
          setDraft(event.target.value)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            cancelBlur.current = true
            setFeedback(null)
            setDraft(display)
            setEditing(false)
            event.currentTarget.blur()
          }
        }}
        // Both adornments are drawn over the field, so the text has to start and end clear
        // of them — `US$` needs more room than `$`.
        style={{
          ...(prefix ? { paddingLeft: `${0.3 + prefix.length * 0.45}rem` } : {}),
          ...(suffix ? { paddingRight: `${0.3 + suffix.length * 0.5}rem` } : {}),
        }}
        className={`num h-7 w-full border bg-transparent py-0 text-right text-2xs text-text outline-none focus:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-40 ${
          isInvalid
            ? 'border-down bg-down-bg/40 focus:border-down'
            : 'border-transparent hover:border-border-strong focus:border-accent'
        } ${
          prefix || suffix ? '' : 'px-1'
        } ${prefix && !suffix ? 'pr-1' : ''}`}
      />
      {suffix ? (
        <span className="pointer-events-none absolute right-1 text-2xs text-text-dim">{suffix}</span>
      ) : null}
      {activeError ? (
        <span
          id={errorId}
          role="alert"
          className="pointer-events-none absolute right-0 top-full z-30 mt-0.5 max-w-60 whitespace-normal rounded border border-down bg-surface px-1.5 py-0.5 text-left text-[10px] leading-tight text-down shadow-lg"
        >
          {activeError}
        </span>
      ) : null}
    </div>
  )
}
