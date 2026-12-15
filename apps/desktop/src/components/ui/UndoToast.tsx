import { useEffect } from 'react'
import { Button } from '@/components/ui/Button'

interface UndoToastProps {
  message: string
  onUndo: () => void
  onDismiss: () => void
  /** Auto-dismiss timeout in milliseconds. */
  durationMs?: number
}

/**
 * Floating bottom-right undo bar for immediate single-row deletes.
 * Fixed-positioned so it never shifts surrounding tables or panels.
 */
export function UndoToast({ message, onUndo, onDismiss, durationMs = 6000 }: UndoToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, durationMs)
    return () => window.clearTimeout(timer)
  }, [message, durationMs, onDismiss])

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded border border-border-strong bg-surface-raised px-3 py-2 text-2xs text-text shadow-2xl"
    >
      <span>{message}</span>
      <Button variant="accent" onClick={onUndo}>
        Undo
      </Button>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={onDismiss}
        className="px-1 text-text-muted hover:text-text"
      >
        ✕
      </button>
    </div>
  )
}
