import { INPUT_LIMITS } from '@shared/inputValidation'
import type { Portfolio } from '@shared/contract'
import type { PositionRow } from '@shared/portfolioMath'
import { sizeBucket } from '@shared/portfolioMath'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { NumberInput } from '@/components/ui/NumberInput'
import { isMobileTerminal } from '@/mobile/client'
import { compactNumber, currency, decimals, percent, plainPercent } from '@/lib/format'

interface PositionsTableProps {
  portfolio: Portfolio
  rows: PositionRow[]
  loading: boolean
  onSetShares: (ticker: string, shares: number) => void
  onSetAvgPrice: (ticker: string, avgPrice: number) => void
  onToggleWeight: (ticker: string, include: boolean) => void
  onResearch?: (ticker: string) => void
  onRemove?: (ticker: string) => void
}

/** `Mega $3.42T`, or `AUM $88.10B` for a fund — the reference app's wording. */
function formatSize(row: PositionRow): string {
  if (row.size === null) return '--'
  const magnitude = compactNumber(row.size)
  return row.sizeType === 'aum' ? `AUM $${magnitude}` : `${sizeBucket(row.size)} $${magnitude}`
}

/** Size is not a gain, loss or warning, so it stays neutral: larger companies read brighter. */
function sizeTone(value: number | null): string {
  if (value === null) return 'text-text-dim'
  return value >= 10_000_000_000 ? 'text-text' : 'text-text-muted'
}

function pegTone(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'text-text-dim'
  if (value > 1) return 'text-down'
  return value < 1 ? 'text-green-300' : 'text-up'
}

export function PositionsTable({
  portfolio,
  rows,
  loading,
  onSetShares,
  onSetAvgPrice,
  onToggleWeight,
  onResearch,
  onRemove,
}: PositionsTableProps) {
  const readOnly = portfolio.readOnly
  const mobile = isMobileTerminal()

  const columns: Array<Column<PositionRow>> = [
    {
      key: 'symbol',
      header: 'Symbol',
      sortValue: (row) => row.ticker,
      cell: (row) => (
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={row.includeInWeight}
            disabled={readOnly}
            aria-label={`Include ${row.ticker} in weight`}
            onChange={(event) => onToggleWeight(row.ticker, event.target.checked)}
            className="accent-accent"
          />
          {onResearch ? <button type="button" onClick={() => onResearch(row.ticker)} title={`Research ${row.ticker}`}
            className="text-text underline decoration-border-strong underline-offset-4 hover:text-accent-hover">{row.ticker}</button>
            : <span className={row.includeInWeight ? 'text-text' : 'text-text-dim'}>{row.ticker}</span>}
        </div>
      ),
    },
    {
      key: 'shares',
      header: 'Shares',
      align: 'right',
      numeric: true,
      sortValue: (row) => row.shares,
      cell: (row) =>
        readOnly ? (
          decimals(row.shares, row.shares % 1 === 0 ? 0 : 4)
        ) : (
          <NumberInput
            aria-label={`${row.ticker} shares`}
            value={row.shares}
            max={INPUT_LIMITS.shares}
            onCommit={(value) => onSetShares(row.ticker, value)}
            className="portfolio-position-number"
          />
        ),
    },
    {
      key: 'avgPrice',
      header: 'Avg Price',
      align: 'right',
      numeric: true,
      sortValue: (row) => row.avgPrice,
      cell: (row) =>
        readOnly ? (
          decimals(row.avgPrice, 2)
        ) : (
          <NumberInput
            aria-label={`${row.ticker} average price`}
            value={row.avgPrice}
            currencyPrefix="$"
            decimals={2}
            max={INPUT_LIMITS.price}
            onCommit={(value) => onSetAvgPrice(row.ticker, value)}
            className="portfolio-position-number"
          />
        ),
    },
    {
      key: 'cost',
      header: 'Cost',
      align: 'right',
      numeric: true,
      sortValue: (row) => row.cost,
      cell: (row) => currency(row.cost),
    },
    {
      key: 'price',
      header: 'Price',
      align: 'right',
      numeric: true,
      sortValue: (row) => (row.hasQuote ? row.price : null),
      cell: (row) => (
        row.hasQuote ? (
          <span title={row.priceSource}>
            {currency(row.price)}
            {row.priceBasis === 'equity-perp-mark' ? (
              <span
                className="ml-1 cursor-help text-[9px] text-accent"
                title="24/7 perpetual mark used while US equity markets are closed."
              >
                PERP
              </span>
            ) : null}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-text-dim" title={row.unavailableReason || 'No market quote found for this symbol.'}>
            <span>--</span>
            {!loading && !readOnly && onRemove ? (
              <button
                type="button"
                aria-label={`Remove unpriced ${row.ticker}`}
                title={`No quote found for ${row.ticker}. Click to remove.`}
                onClick={(event) => {
                  event.stopPropagation()
                  onRemove(row.ticker)
                }}
                className="rounded border border-border px-1 text-[10px] text-warn hover:border-down hover:text-down"
              >
                no quote ✕
              </button>
            ) : null}
          </span>
        )
      ),
    },
    {
      key: 'change',
      header: <span title="Hyperliquid equity perps use 24h change; stock quotes use previous close.">Change</span>,
      align: 'right',
      numeric: true,
      sortValue: (row) => (row.hasQuote ? row.changePercent : null),
      cell: (row) =>
        row.hasQuote ? (
          <span className={(row.changePercent ?? 0) >= 0 ? 'text-up' : 'text-down'}>
            {percent(row.changePercent)}
          </span>
        ) : (
          '--'
        ),
    },
    {
      key: 'marketValue',
      header: 'Market Value',
      align: 'right',
      numeric: true,
      sortValue: (row) => row.marketValue,
      cell: (row) => currency(row.marketValue),
    },
    {
      key: 'weight',
      header: 'Weight',
      align: 'right',
      numeric: true,
      sortValue: (row) => row.weight,
      // An excluded position shows no weight at all, rather than a misleading 0%.
      cell: (row) => (row.weight === null ? '--' : plainPercent(row.weight)),
    },
    {
      key: 'dollarGain',
      header: 'Dollar Gain',
      align: 'right',
      numeric: true,
      sortValue: (row) => row.dollarGain,
      cell: (row) => (
        <span className={row.dollarGain === null ? 'text-text-muted' : row.dollarGain >= 0 ? 'text-up' : 'text-down'}>
          {row.dollarGain === null ? '--' : `${row.dollarGain >= 0 ? '+' : '-'}${currency(Math.abs(row.dollarGain))}`}
        </span>
      ),
    },
    {
      key: 'growth',
      header: 'Growth',
      align: 'right',
      numeric: true,
      sortValue: (row) => row.growth,
      cell: (row) => (
        <span className={row.growth === null ? 'text-text-muted' : row.growth >= 0 ? 'text-up' : 'text-down'}>
          {percent(row.growth, 1)}
        </span>
      ),
    },
    {
      key: 'size',
      header: 'Market Cap / AUM',
      align: 'right',
      numeric: true,
      sortValue: (row) => row.size,
      cell: (row) => <span className={sizeTone(row.size)}>{formatSize(row)}</span>,
    },
    {
      key: 'trailingPe',
      header: <span title="Provider-reported price/earnings ratio based on trailing-twelve-month earnings. Unavailable data is shown as --.">Current P/E</span>,
      align: 'right',
      numeric: true,
      sortValue: (row) => row.trailingPe,
      cell: (row) => row.peNotApplicable
        ? <span className="text-text-dim" title="P/E is not applicable to funds.">N/A</span>
        : <span className={row.trailingPe === null ? 'text-text-dim' : undefined}>{decimals(row.trailingPe, 2)}</span>,
    },
    {
      key: 'forwardPe',
      header: <span title="Provider-reported price/earnings ratio based on forecast earnings. Unavailable data is shown as --.">Forward P/E</span>,
      align: 'right',
      numeric: true,
      sortValue: (row) => row.forwardPe,
      cell: (row) => row.peNotApplicable
        ? <span className="text-text-dim" title="P/E is not applicable to funds.">N/A</span>
        : <span className={row.forwardPe === null ? 'text-text-dim' : undefined}>{decimals(row.forwardPe, 2)}</span>,
    },
    {
      key: 'pegRatio',
      header: <span title="Provider-reported price/earnings-to-growth ratio. 1.0: green; above 1.0: red; below 1.0: brighter green. Negative values may reflect shrinking earnings; unavailable data is shown as --.">PEG Ratio</span>,
      align: 'right',
      numeric: true,
      sortValue: (row) => row.pegRatio,
      cell: (row) => row.pegNotApplicable
        ? <span className="text-text-dim" title="PEG is not applicable to funds.">N/A</span>
        : <span className={pegTone(row.pegRatio)}>{decimals(row.pegRatio, 2)}</span>,
    },
    {
      key: 'analyst',
      header: 'Analyst PT',
      align: 'right',
      numeric: true,
      sortValue: (row) => row.analystUpside,
      cell: (row) => {
        if (row.analystNotApplicable) return <span className="text-text-dim">N/A</span>
        if (row.analystTarget === null || row.analystUpside === null) return '--'
        return (
          <span className={row.analystUpside >= 0 ? 'text-up' : 'text-down'}>
            {currency(row.analystTarget)} ({percent(row.analystUpside, 1)})
          </span>
        )
      },
    },
  ]

  if (mobile) {
    const value = columns.findIndex(column => column.key === 'marketValue')
    const [marketValue] = columns.splice(value, 1)
    columns.splice(2, 0, marketValue)
  }

  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(row) => row.ticker} rowSymbol={(row) => row.ticker}
      rowClassName={() => 'hover:bg-surface-hover focus-within:bg-surface-hover'}
      showIndex
      pinFirstColumn
      defaultSort={{ key: 'marketValue', direction: 'desc' }}
      empty={loading ? 'Loading positions...' : 'No positions. Use + Add Position to start.'}
    />
  )
}
