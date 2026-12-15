import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { PriceScreenRequest, PriceScreenRow } from '@shared/contract'
import { formatPriceScreenMarketCap } from '@shared/priceScreen'
import { usePriceScreen } from '@/api/priceQueries'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { PriceScatterPlot } from '@/components/price/PriceScatterPlot'
import { Button } from '@/components/ui/Button'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { NumberInput } from '@/components/ui/NumberInput'
import { Splitter } from '@/components/ui/Splitter'

type Tone = 'muted' | 'warning' | 'negative'
type RankedPriceRow = PriceScreenRow & { rank: number }

const toneClass: Record<Tone, string> = {
  muted: 'text-text-muted',
  warning: 'text-warn',
  negative: 'text-down',
}

const PRICE_INPUT = 'h-8 w-32 border border-border-strong bg-surface-raised px-1'
const MINIMUM_PRICE = 0.01
const MAXIMUM_PRICE = 1_000_000
const MIN_TABLE_WIDTH = 320
const MIN_PLOT_WIDTH = 360

function preciseCurrency(value: number): string {
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function PricePage({
  onStatusChange,
}: {
  onStatusChange: (panels: PanelStatus[], sourcePath: string) => void
}) {
  const [minimumPrice, setMinimumPrice] = useState(100)
  const [maximumPrice, setMaximumPrice] = useState(200)
  const [request, setRequest] = useState<PriceScreenRequest>({ minimumPrice: 100, maximumPrice: 200 })
  const screen = usePriceScreen(request)
  const payload = screen.data?.meta.freshness === 'failed' ? null : screen.data?.data ?? null
  const [notice, setNotice] = useState<{ text: string; tone: Tone } | null>(null)
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null)
  const [tableWidth, setTableWidth] = useState(780)
  const tickerElements = useRef(new Map<string, HTMLSpanElement>())

  const rankedRows = useMemo<RankedPriceRow[]>(
    () => (payload?.rows ?? []).map((row, index) => ({ ...row, rank: index + 1 })),
    [payload],
  )

  useEffect(() => {
    onStatusChange(
      [{ label: 'Price', envelope: screen.data, error: screen.error, enabled: screen.isEnabled, loading: screen.isFetching }],
      '',
    )
  }, [onStatusChange, screen.data, screen.isFetching])

  useEffect(() => {
    if (selectedTicker && !rankedRows.some((row) => row.ticker === selectedTicker)) {
      setSelectedTicker(null)
    }
  }, [rankedRows, selectedTicker])

  useEffect(() => {
    if (!selectedTicker) return
    tickerElements.current.get(selectedTicker)?.scrollIntoView({ block: 'nearest' })
  }, [selectedTicker])

  const tableEmpty = screen.isFetching
    ? 'Loading companies in this price range…'
    : screen.data?.meta.freshness === 'failed'
      ? 'Price screen unavailable. See Settings for details.'
      : payload
        ? 'No qualifying companies found.'
        : 'Fetch a price range to load companies.'

  const fetchRange = useCallback(async () => {
    setNotice(null)
    if (minimumPrice > maximumPrice) {
      setNotice({ text: 'Minimum price cannot exceed maximum price.', tone: 'negative' })
      return
    }
    if (request.minimumPrice === minimumPrice && request.maximumPrice === maximumPrice) {
      await screen.refetch()
    } else {
      setRequest({ minimumPrice, maximumPrice })
    }
  }, [minimumPrice, maximumPrice, request, screen])

  const columns = useMemo<Array<Column<RankedPriceRow>>>(
    () => [
      {
        key: 'rank',
        header: '#',
        cell: (row) => row.rank,
        sortValue: (row) => row.rank,
        align: 'right',
        numeric: true,
        width: '48px',
      },
      {
        key: 'ticker',
        header: 'Ticker',
        cell: (row) => (
          <span
            ref={(element) => {
              if (element) tickerElements.current.set(row.ticker, element)
              else tickerElements.current.delete(row.ticker)
            }}
          >
            {row.ticker}
          </span>
        ),
        sortValue: (row) => row.ticker,
        width: '90px',
      },
      {
        key: 'name',
        header: 'Company',
        cell: (row) => row.name,
        sortValue: (row) => row.name,
      },
      {
        key: 'exchange',
        header: 'Exchange',
        cell: (row) => row.exchange,
        sortValue: (row) => row.exchange,
        width: '90px',
      },
      {
        key: 'price',
        header: 'Price',
        cell: (row) => <span title={row.priceSource}>{preciseCurrency(row.price)}{row.priceBasis === 'equity-perp-mark' ? <span className="ml-1 cursor-help text-[9px] text-accent" title="24/7 perpetual mark used while US equity markets are closed.">PERP</span> : null}</span>,
        sortValue: (row) => row.price,
        align: 'right',
        numeric: true,
        width: '125px',
      },
      {
        key: 'volume',
        header: 'Volume',
        cell: (row) => row.volume == null ? '--' : row.volume.toLocaleString('en-US'),
        sortValue: (row) => row.volume ?? null,
        align: 'right',
        numeric: true,
        width: '115px',
      },
      {
        key: 'marketCap',
        header: 'Market Cap',
        cell: (row) => formatPriceScreenMarketCap(row.marketCap),
        sortValue: (row) => row.marketCap,
        align: 'right',
        numeric: true,
        width: '135px',
      },
    ],
    [],
  )

  const onDrag = useCallback((clientX: number) => {
    const maximum = Math.max(MIN_TABLE_WIDTH, window.innerWidth - MIN_PLOT_WIDTH)
    setTableWidth(Math.min(Math.max(clientX, MIN_TABLE_WIDTH), maximum))
  }, [])

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-2">
      <h1 className="mobile-hide shrink-0 text-sm font-semibold text-text">Price</h1>

      <section className="flex min-h-0 flex-1 flex-col gap-2 border border-border bg-surface p-2">
        <div className="price-toolbar flex shrink-0 flex-wrap items-center gap-1">
          <div className="price-bound contents">
            <span className="px-1 text-2xs text-text-muted">Minimum price</span>
            <NumberInput
              value={minimumPrice}
              onCommit={(value) => {
                setMinimumPrice(value)
                setNotice(null)
              }}
              decimals={2}
              prefix="$"
              min={MINIMUM_PRICE}
              max={MAXIMUM_PRICE}
              disabled={screen.isFetching}
              className={PRICE_INPUT}
              aria-label="Minimum stock price"
            />
          </div>
          <div className="price-bound contents">
            <span className="pl-2 text-2xs text-text-muted">Maximum price</span>
            <NumberInput
              value={maximumPrice}
              onCommit={(value) => {
                setMaximumPrice(value)
                setNotice(null)
              }}
              decimals={2}
              prefix="$"
              min={MINIMUM_PRICE}
              max={MAXIMUM_PRICE}
              disabled={screen.isFetching}
              className={PRICE_INPUT}
              aria-label="Maximum stock price"
            />
          </div>
          <Button variant="accent" onClick={() => void fetchRange()} disabled={screen.isFetching}>
            {screen.isFetching ? 'Fetching…' : 'Fetch'}
          </Button>
          {notice ? (
            <span role="alert" className={`ml-auto px-1 text-right text-2xs ${toneClass[notice.tone]}`}>
              {notice.text}
            </span>
          ) : null}
        </div>

        <div className="price-panes flex min-h-0 flex-1">
          <div
            className="flex min-h-0 shrink-0 flex-col overflow-hidden border border-border"
            style={{ width: tableWidth, maxWidth: `calc(100% - ${MIN_PLOT_WIDTH}px)` }}
          >
            <DataTable
              columns={columns}
              rows={rankedRows}
              rowKey={(row) => row.ticker} rowSymbol={(row) => row.ticker}
              layout="fixed"
              minWidth="740px"
              defaultSort={{ key: 'marketCap', direction: 'desc' }}
              onRowClick={(row) => setSelectedTicker(row.ticker)}
              rowClassName={(row) =>
                row.ticker === selectedTicker ? 'bg-accent-dim/60' : ''
              }
              empty={tableEmpty}
            />
          </div>

          <Splitter onDrag={onDrag} />

          <div className="flex min-h-0 min-w-0 flex-1 flex-col pl-2">
            <h2 className="shrink-0 pb-1 text-2xs font-semibold text-text">
              Price vs Market Cap
            </h2>
            <PriceScatterPlot
              rows={payload?.rows ?? []}
              loaded={payload !== null}
              loading={screen.isFetching}
              failed={screen.data?.meta.freshness === 'failed'}
              selectedTicker={selectedTicker}
              onSelectTicker={setSelectedTicker}
            />
          </div>
        </div>
      </section>
    </div>
  )
}

