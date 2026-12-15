import { useLayoutEffect, useMemo, useRef } from 'react'

import type { Portfolio, Quote } from '@shared/contract'
import { buildPortfolioRows, type PortfolioRow } from '@shared/portfolioMath'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { Panel } from '@/components/ui/Panel'
import { currency, percent, plainPercent, signedCurrency } from '@/lib/format'

interface PortfolioPanelProps {
  portfolios: Portfolio[]
  selected: Portfolio | null
  quotes: Record<string, Quote>
  loading: boolean
  warning?: string
  className?: string
  activeTicker?: string
  onSelectPortfolio: (id: string) => void
  onSelectTicker?: (ticker: string) => void
}

function PortfolioTicker({ ticker, price }: { ticker: string; price: number | null }) {
  const label = useRef<HTMLSpanElement>(null)
  const previousPrice = useRef(price)

  useLayoutEffect(() => {
    const previous = previousPrice.current
    previousPrice.current = price
    if (previous === null || price === null || price === previous
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const color = price > previous ? 'var(--color-up)' : 'var(--color-down)'
    const flash = label.current?.animate([
      { backgroundColor: `color-mix(in srgb, ${color} 32%, transparent)` },
      { backgroundColor: 'transparent' },
    ], { duration: 420, easing: 'ease-out' })
    return () => flash?.cancel()
  }, [price])

  return <span ref={label} className="-mx-1 inline-block rounded-sm px-1">{ticker}</span>
}

/**
 * Read-only holdings. The PySide6 app still owns edits, so there is no add or remove
 * here — clicking a row loads that ticker into the chart instead.
 */
export function PortfolioPanel({
  portfolios,
  selected,
  quotes,
  loading,
  warning,
  className,
  activeTicker,
  onSelectPortfolio,
  onSelectTicker,
}: PortfolioPanelProps) {
  const rows = useMemo(
    () => (selected ? buildPortfolioRows(selected, quotes) : []),
    [selected, quotes],
  )

  const columns: Array<Column<PortfolioRow>> = [
    {
      key: 'ticker',
      header: 'Ticker',
      cell: (row) => {
        const label = <PortfolioTicker key={selected?.id} ticker={row.ticker} price={row.price} />
        return activeTicker && onSelectTicker
          ? <button type="button" className="dashboard-lite-ticker" aria-current={row.ticker === activeTicker || undefined}>{label}</button>
          : label
      },
    },
    {
      key: 'price',
      header: 'Price',
      align: 'right',
      numeric: true,
      cell: (row) => (
        <span title={activeTicker && row.priceBasis === 'published-close' ? 'DefeatBeta published daily close' : row.priceSource}>
          {currency(row.price)}{row.priceBasis === 'equity-perp-mark' && (
            <span
              className="ml-1 cursor-help text-[9px] text-accent"
              title="24/7 perpetual mark used while US equity markets are closed."
            >
              PERP
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'change',
      header: 'Chg %',
      align: 'right',
      numeric: true,
      cell: (row) => (
        <span className={(row.changePercent ?? 0) >= 0 ? 'text-up' : 'text-down'}>
          {percent(row.changePercent)}
        </span>
      ),
    },
    {
      key: 'weight',
      header: 'Weight',
      align: 'right',
      numeric: true,
      cell: (row) => plainPercent(row.weight),
    },
    {
      key: 'gain',
      header: 'Gain $',
      align: 'right',
      numeric: true,
      cell: (row) => (
        <span className={(row.gain ?? 0) >= 0 ? 'text-up' : 'text-down'}>
          {signedCurrency(row.gain)}
        </span>
      ),
    },
  ]

  return (
    <Panel
      title={`${selected?.name ?? 'Portfolio'} (${rows.length})`}
      warning={warning}
      className={className}
      actions={
        portfolios.length > 1 ? (
          <select
            aria-label="Portfolio"
            value={selected?.id ?? ''}
            onChange={(event) => onSelectPortfolio(event.target.value)}
            className="h-7 border border-border-strong bg-surface px-1 text-2xs text-text outline-none"
          >
            {portfolios.map((portfolio) => (
              <option key={portfolio.id} value={portfolio.id}>
                {portfolio.name}
              </option>
            ))}
          </select>
        ) : null
      }
    >
      {!activeTicker && Object.values(quotes).some(quote => quote.priceBasis === 'published-close') && <div className="shrink-0 px-2 py-1 text-2xs text-text-dim">DefeatBeta prices are published daily closes, not live quotes.</div>}
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.ticker} rowSymbol={(row) => row.ticker}
        onRowClick={onSelectTicker ? row => onSelectTicker(row.ticker) : undefined}
        // A faint tint per row direction, as in the reference table.
        rowClassName={(row) =>
          row.ticker === activeTicker ? 'dashboard-lite-active-row'
            : !row.hasQuote ? '' : (row.changePercent ?? 0) >= 0 ? 'bg-up-bg/40' : 'bg-down-bg/40'
        }
        empty={loading ? 'Loading holdings...' : 'No holdings in this portfolio'}
      />
    </Panel>
  )
}
