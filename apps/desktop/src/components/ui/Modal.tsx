import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: string
}

/** A centred dialog over a dimmed backdrop. Escape and a backdrop click both close it. */
export function Modal({ title, onClose, children, footer, width = '520px' }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  // Capture the trigger before commit, so a child's autoFocus does not overwrite it.
  const previousFocus = useRef<HTMLElement | null>(
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  )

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
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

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

  return (
    <div
      role="presentation"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-label={title}
        aria-modal="true"
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
        // The backdrop closes on click, so a click inside must not bubble up to it.
        onClick={(event) => event.stopPropagation()}
        style={{ width }}
        className="flex max-h-full min-h-0 flex-col border border-border-strong bg-surface shadow-2xl outline-none"
      >
        <header className="flex h-9 shrink-0 items-center border-b border-border bg-surface-raised px-3">
          <h2 className="text-2xs font-semibold tracking-wide text-text uppercase">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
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
