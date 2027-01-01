import { useMemo, useState } from 'react'

import { validateTickerSymbol } from '@shared/inputValidation'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { TickerInput } from '@/components/ui/TickerInput'

const EXAMPLE = 'AAPL, MSFT, NVDA'

/**
 * Split an entry box into tickers. Commas are what the dialog advertises, but a pasted
 * column or a space-separated list parses the same way, and duplicates collapse.
 */
export function parseTickers(raw: string): string[] {
  const seen = new Set<string>()
  const tickers: string[] = []
  for (const part of raw.split(/[\s,;]+/)) {
    const ticker = part.trim().toUpperCase()
    if (!ticker || seen.has(ticker)) continue
    seen.add(ticker)
    tickers.push(ticker)
  }
  return tickers
}

interface AddPositionsDialogProps {
  /** Tickers already in the portfolio, so the preview can mark them as skipped. */
  existing: string[]
  onClose: () => void
  /** Adds the tickers and answers with one message per ticker that was refused. */
  onSubmit: (tickers: string[]) => Promise<string[]>
}

/** Adds a comma-separated list of tickers in one pass, previewing what will happen. */
export function AddPositionsDialog({ existing, onClose, onSubmit }: AddPositionsDialogProps) {
  const [raw, setRaw] = useState('')
  const [lookup, setLookup] = useState('')
  const [busy, setBusy] = useState(false)
  const [failures, setFailures] = useState<string[]>([])

  const held = useMemo(() => new Set(existing.map((ticker) => ticker.toUpperCase())), [existing])
  const parsed = useMemo(() => parseTickers(raw).map((ticker) => validateTickerSymbol(ticker)), [raw])
  const invalid = useMemo(() => parsed.filter((item) => !item.ok), [parsed])
  const duplicateCount = useMemo(
    () => parsed.filter((item) => item.ok && held.has(item.ticker)).length,
    [parsed, held],
  )
  const fresh = useMemo(
    () => parsed.filter((item) => item.ok && !held.has(item.ticker)).map((item) => item.ticker),
    [parsed, held],
  )

  const submit = async () => {
    if (!fresh.length || busy) return
    setBusy(true)
    try {
      const refused = await onSubmit(fresh)
      setFailures(refused)
      if (!refused.length && !invalid.length) onClose()
      else if (!refused.length) setRaw(invalid.map((item) => item.ticker).join(', '))
      else setRaw(refused.map((entry) => entry.split(':')[0]).join(', '))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Add Positions"
      width="560px"
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto text-2xs text-text-dim">
            {parsed.length === 0
              ? 'Nothing to add yet'
              : [
                  `${fresh.length} to add`,
                  duplicateCount > 0 ? `${duplicateCount} already held` : null,
                  invalid.length > 0 ? `${invalid.length} invalid` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </span>
          <Button variant="accent" onClick={() => void submit()} disabled={!fresh.length || busy}>
            {busy ? 'Adding...' : fresh.length > 1 ? `Add ${fresh.length} Positions` : 'Add Position'}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </>
      }
    >
      <form className="mb-2 flex gap-1" onSubmit={event => {
        event.preventDefault()
        const symbol = lookup.trim().toUpperCase()
        if (!validateTickerSymbol(symbol).ok) return
        setRaw(current => current.trim() ? current.trim() + ', ' + symbol : symbol)
        setLookup('')
      }}>
        <TickerInput submitOnPick value={lookup} onValueChange={setLookup} aria-label="Find a ticker to add"
          placeholder="Find a ticker or company" className="h-8 min-w-0 flex-1 border border-border-strong bg-surface-raised px-2 text-2xs text-text outline-none focus:border-accent" />
        <Button type="submit" disabled={busy || !validateTickerSymbol(lookup.trim().toUpperCase()).ok}>Add to list</Button>
      </form>
      <label htmlFor="add-positions-input" className="text-2xs text-text-muted">
        Separate tickers with a comma. For example: <span className="text-text">{EXAMPLE}</span>
      </label>
      <textarea
        id="add-positions-input"
        // The dialog exists to be typed into, so it takes focus the moment it opens.
        autoFocus
        rows={3}
        spellCheck={false}
        placeholder={EXAMPLE}
        aria-invalid={invalid.length > 0 || undefined}
        value={raw}
        onChange={(event) => setRaw(event.target.value)}
        onKeyDown={(event) => {
          // Enter submits; Shift+Enter keeps the newline for a pasted column.
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            void submit()
          }
        }}
        className={`mt-1 w-full resize-none border bg-surface px-2 py-1 text-2xs text-text uppercase outline-none ${
          invalid.length > 0 ? 'border-down focus:border-down' : 'border-border-strong focus:border-accent'
        }`}
      />

      {parsed.length ? (
        <ul className="mt-2 flex flex-wrap gap-1">
          {parsed.map((item) => {
            const duplicate = item.ok && held.has(item.ticker)
            return (
              <li
                key={item.ticker}
                title={
                  !item.ok
                    ? item.reason
                    : duplicate
                      ? 'Already in this portfolio — it will be skipped'
                      : undefined
                }
                className={`num border px-1.5 py-0.5 text-2xs ${
                  !item.ok
                    ? 'border-down bg-down-bg text-down'
                    : duplicate
                      ? 'border-border bg-surface-raised text-text-dim line-through'
                      : 'border-accent bg-accent-dim text-text'
                }`}
              >
                {item.ticker}
              </li>
            )
          })}
        </ul>
      ) : null}

      {invalid.length ? (
        <ul className="mt-2 flex flex-col gap-0.5" role="alert">
          {invalid.map((item) => (
            <li key={item.ticker} className="text-2xs text-down">
              {item.reason}
            </li>
          ))}
        </ul>
      ) : null}

      {failures.length ? (
        <ul className="mt-2 flex flex-col gap-0.5" role="alert">
          {failures.map((failure) => (
            <li key={failure} className="text-2xs text-down">
              {failure}
            </li>
          ))}
        </ul>
      ) : null}

      <p className="mt-2 text-2xs text-text-dim">
        Each ticker lands with zero shares. Fill in shares and average price in the table. For non-US
        listings, include the exchange suffix (e.g. <span className="num text-text-muted">D05.SI</span>,{' '}
        <span className="num text-text-muted">0700.HK</span>,{' '}
        <span className="num text-text-muted">VOD.L</span>).
      </p>
    </Modal>
  )
}
