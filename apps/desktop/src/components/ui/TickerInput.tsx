import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { TickerListing } from '@shared/contract'
import { reads } from '@/api/reads'

interface Props extends Omit<ComponentProps<'input'>, 'onChange' | 'value'> {
  value: string
  onValueChange: (value: string) => void
  submitOnPick?: boolean
  tickerList?: boolean
}

/** Keep the original input in the layout. The menu can extend past a narrow or clipped panel. */
export function TickerInput({
  value, onValueChange, submitOnPick, tickerList, ref, onBlur, onKeyDown, ...props
}: Props) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const [active, setActive] = useState(-1)
  const [response, setResponse] = useState<{ query: string; results: TickerListing[] | null }>()
  const [caret, setCaret] = useState(0)
  const [position, setPosition] = useState<CSSProperties>({})
  const prefix = tickerList ? value.slice(0, caret).replace(/[^\s,;]*$/, '') : ''
  const suffix = tickerList ? value.slice(caret).replace(/^[^\s,;]*/, '') : ''
  const query = editing ? value.slice(prefix.length, value.length - suffix.length).trim().toUpperCase() : ''
  useEffect(() => {
    if (!query) return
    // Only the directory needs caching. Discard late replies and transient keystrokes.
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const result = await reads.tickerSearch(query).load()
        if (!cancelled) setResponse({ query, results: result.meta.freshness === 'failed' ? null : result.data.results })
      } catch {
        if (!cancelled) setResponse({ query, results: null })
      }
    }, 120)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [query])

  const open = Boolean(query && response?.query === query)
  const results = open ? response?.results ?? [] : []
  const close = () => {
    setEditing(false)
    setActive(-1)
    setResponse(undefined)
  }
  useLayoutEffect(() => {
    if (!open) return
    const viewport = window.visualViewport
    function align() {
      if (!input.current) return
      const rect = input.current.getBoundingClientRect()
      const width = Math.min(440, window.innerWidth - 16)
      const top = viewport?.offsetTop ?? 0
      const below = top + (viewport?.height ?? window.innerHeight) - rect.bottom
      const above = below < 260 && rect.top - top > below
      setPosition({
        width, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        ...(above ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
        maxHeight: Math.max(0, Math.min(320, (above ? rect.top - top : below) - 12)),
      })
    }
    align()
    viewport?.addEventListener('resize', align)
    viewport?.addEventListener('scroll', align)
    window.addEventListener('resize', align)
    window.addEventListener('scroll', align, true)
    return () => {
      viewport?.removeEventListener('resize', align)
      viewport?.removeEventListener('scroll', align)
      window.removeEventListener('resize', align)
      window.removeEventListener('scroll', align, true)
    }
  }, [open])
  useLayoutEffect(() => {
    menu.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function pick(symbol: string) {
    // Let the existing submit/blur handlers read the new controlled value.
    flushSync(() => {
      close()
      onValueChange(prefix + symbol + suffix)
    })
    const field = input.current
    if (submitOnPick && !field?.form?.querySelector('button[type="submit"]:disabled')) field?.form?.requestSubmit()
    else if (tickerList) field?.setSelectionRange(prefix.length + symbol.length, prefix.length + symbol.length)
    else if (onBlur) field?.blur()
  }

  return <>
    <input autoComplete="off" spellCheck={false} maxLength={tickerList ? undefined : 80} {...props}
      ref={node => {
        input.current = node
        if (typeof ref === 'function') ref(node)
        else if (ref) ref.current = node
      }}
      value={value} role="combobox" aria-autocomplete="list" aria-expanded={open}
      aria-controls={open ? id : undefined}
      aria-activedescendant={results[active] ? id + '-' + active : undefined}
      onChange={event => {
        setActive(-1)
        setEditing(true)
        if (tickerList) setCaret(event.target.selectionStart ?? event.target.value.length)
        onValueChange(event.target.value)
      }}
      onBlur={event => { close(); onBlur?.(event) }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (editing && event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
          return
        }
        if (results.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault()
          if (event.key === 'ArrowDown') setActive(index => (index + 1) % results.length)
          else setActive(index => index <= 0 ? results.length - 1 : index - 1)
          return
        }
        if (event.key === 'Enter') {
          const alias = !tickerList && /[ .$]/.test(query) && results[0]?.catSymbol === query.replace(/^\$/, '').replace(/\./g, ' ')
          const selected = results[active] ?? (alias ? results[0] : undefined)
          if (selected) {
            event.preventDefault()
            pick(selected.symbol)
            return
          }
          close()
        }
        onKeyDown?.(event)
      }}
    />
    {open && createPortal(
      <div id={id} ref={menu} role="listbox" aria-label="FINRA CAT ticker matches" style={position}
        className="no-drag fixed z-[1000] overflow-y-auto overscroll-contain rounded border border-border-strong bg-surface p-1 text-2xs text-text shadow-lg"
        onMouseDown={event => event.preventDefault()}>
        {results.map(({ symbol, name, exchange }, index) => (
          <div key={symbol} id={id + '-' + index} role="option" aria-selected={active === index}
            onClick={() => pick(symbol)} title={name}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 hover:bg-surface-hover aria-selected:bg-accent-dim">
            <strong className="num min-w-14">{symbol}</strong>
            <span className="flex-1 truncate">{name}</span>
            <span className="shrink-0 text-text-muted">{exchange}</span>
          </div>
        ))}
        {!results.length && <div role="status" className="px-2 py-2 text-text-muted">
          {response?.results === null
            ? 'Suggestions unavailable. Enter a ticker directly.'
            : 'No US matches. You can still enter a ticker.'}
        </div>}
      </div>, document.body)}
  </>
}
