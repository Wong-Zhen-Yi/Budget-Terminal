import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type TransitionEvent } from 'react'

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

const CLOSE_FALLBACK_MS = 320

interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: string
  dismissible?: boolean
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** A centred dialog over a dimmed backdrop. Escape and a backdrop click both close it. */
export function Modal({ title, onClose, children, footer, width = '520px', dismissible = true }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closed = useRef(false)
  const [closing, setClosing] = useState(false)
  // Capture the trigger before commit, so a child's autoFocus does not overwrite it.
  const previousFocus = useRef<HTMLElement | null>(
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  )

  const finishClose = useCallback(() => {
    if (closed.current) return
    closed.current = true
    onClose()
  }, [onClose])

  const requestClose = useCallback(() => {
    if (!dismissible || closing || closed.current) return
    if (prefersReducedMotion()) {
      finishClose()
      return
    }
    setClosing(true)
  }, [closing, dismissible, finishClose])

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus({ preventScroll: true })
    }
    return () => {
      const previous = previousFocus.current
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        requestClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [requestClose])

  // Guarantee unmount even if transitionend is skipped (idle pause, compositor quirks).
  useEffect(() => {
    if (!closing) return
    const timer = window.setTimeout(finishClose, CLOSE_FALLBACK_MS)
    return () => window.clearTimeout(timer)
  }, [closing, finishClose])

  const handleDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return
    const dialog = dialogRef.current
    if (!dialog) return
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (element) => element.tabIndex >= 0 && element.getClientRects().length > 0,
    )
    if (!controls.length) {
      event.preventDefault()
      dialog.focus({ preventScroll: true })
      return
    }
    const first = controls[0]
    const last = controls[controls.length - 1]
    const current = document.activeElement
    if (event.shiftKey) {
      if (current === first || current === dialog || !dialog.contains(current)) {
        event.preventDefault()
        last.focus()
      }
    } else if (current === last || !dialog.contains(current)) {
      event.preventDefault()
      first.focus()
    }
  }

  const handleBackdropTransitionEnd = (event: TransitionEvent<HTMLDivElement>) => {
    if (!closing) return
    if (event.target !== event.currentTarget) return
    if (event.propertyName !== 'opacity') return
    finishClose()
  }

  return (
    <div
      role="presentation"
      data-closing={closing ? '' : undefined}
      onClick={requestClose}
      onTransitionEnd={handleBackdropTransitionEnd}
      className="terminal-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-label={title}
        aria-modal="true"
        inert={closing}
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
        // The backdrop closes on click, so a click inside must not bubble up to it.
        onClick={(event) => event.stopPropagation()}
        style={{ width }}
        className="terminal-modal flex max-h-full min-h-0 flex-col border border-border-strong bg-surface shadow-2xl outline-none"
      >
        <header className="flex h-9 shrink-0 items-center border-b border-border bg-surface-raised px-3">
          <h2 className="text-2xs font-semibold tracking-wide text-text uppercase">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            disabled={!dismissible}
            onClick={requestClose}
            className="ml-auto px-2 text-text-muted hover:text-text"
          >
            ✕
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto p-3">{children}</div>
        {footer ? (
          <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-3 py-2">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  )
}
