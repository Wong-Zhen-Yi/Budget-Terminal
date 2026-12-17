import { useId, useRef, useState } from 'react'
import { parseStrictNumber } from '@shared/inputValidation'
import { useNumberPrivacy } from './NumberPrivacy'

interface NumberInputProps {
  value: number
  onCommit: (value: number) => void
  /** Decimal places shown while the field is not being edited. */
  decimals?: number
  prefix?: string
  currencyPrefix?: string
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
 * Enter, reverts on Escape or empty input, and displays validation feedback inline.
 */
export function NumberInput({
  value,
  onCommit,
  decimals,
  prefix = '',
  currencyPrefix = prefix,
  suffix = '',
  min = 0,
  max = Number.POSITIVE_INFINITY,
  disabled = false,
  className = '',
  'aria-label': ariaLabel,
}: NumberInputProps) {
  const maskNumbers = useNumberPrivacy()
  const display = decimals === undefined ? String(value) : value.toFixed(decimals)
  const [draft, setDraft] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const changed = useRef(false)
  const errorId = useId()

  const commit = () => {
    setDraft(null)
    if (!changed.current || draft === null || maskNumbers) return
    changed.current = false
    const result = parseStrictNumber(draft, { min, max, currencyPrefix })
    if (!result.ok) {
      setFeedback(result.reason)
      return
    }
    setFeedback(null)
    if (result.value !== value) onCommit(result.value)
  }

  if (maskNumbers) {
    return <span aria-label={ariaLabel} className={`num inline-block px-1 text-right text-2xs text-text ${className}`}>****</span>
  }

  return (
    <div className={`inline-flex max-w-full flex-col align-middle ${className}`}>
      <div className="relative flex w-full items-center">
        {prefix ? (
          <span className="pointer-events-none absolute left-1 text-2xs text-text-dim">{prefix}</span>
        ) : null}
        <input
          aria-label={ariaLabel}
          aria-invalid={Boolean(feedback) || undefined}
          aria-describedby={feedback ? errorId : undefined}
          title={feedback ?? undefined}
          disabled={disabled}
          value={draft ?? display}
          inputMode="decimal"
          spellCheck={false}
          // Keep selection drags in this editor, even when the pointer crosses another cell.
          onPointerDown={(event) => {
            if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onDragStart={(event) => event.preventDefault()}
          onFocus={(event) => {
            changed.current = false
            setFeedback(null)
            setDraft(display)
            event.currentTarget.select()
          }}
          onChange={(event) => {
            setFeedback(null)
            changed.current = true
            setDraft(event.target.value)
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') {
              event.preventDefault()
              if (changed.current && draft?.trim()) {
                const result = parseStrictNumber(draft, { min, max, currencyPrefix })
                if (!result.ok) {
                  setFeedback(result.reason)
                  return
                }
              }
              event.currentTarget.blur()
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              changed.current = false
              setFeedback(null)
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
            feedback
              ? 'border-down bg-down-bg/40 focus:border-down'
              : 'border-transparent hover:border-border-strong focus:border-accent'
          } ${
            prefix || suffix ? '' : 'px-1'
          } ${prefix && !suffix ? 'pr-1' : ''}`}
        />
        {suffix ? (
          <span className="pointer-events-none absolute right-1 text-2xs text-text-dim">{suffix}</span>
        ) : null}
      </div>
      {feedback ? (
        <span
          id={errorId}
          role="alert"
          className="px-1 pb-0.5 text-left text-[10px] leading-tight whitespace-normal text-down"
        >
          {feedback}
        </span>
      ) : null}
    </div>
  )
}
