import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'

import type {
  InstitutionActivityRow,
  InstitutionManagerRow,
  InstitutionSymbolRow,
} from '@shared/contract'
import {
  institutionActionKind,
  institutionActivityClipboard,
  institutionConsensus,
  institutionManagersClipboard,
} from '@shared/institutions'
import { api } from '@/api/client'
import {
  institutionDossierSymbol,
  useInstitutionActivity,
  useInstitutionTickerActivity,
  useRefreshInstitutionActivity,
  useRefreshInstitutionTickerActivity,
} from '@/api/institutionQueries'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { Button } from '@/components/ui/Button'
import { MobileDisclosure } from '@/components/ui/MobileDisclosure'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { normalizeInstitutionSymbol, useInstitutionsPage } from '@/stores/institutions'
import './InstitutionsPage.css'

type ConsensusMode = 'traded' | 'buying' | 'selling'
type LedgerSide = 'buy' | 'sell'

const CONSENSUS_ROWS = 20
const DOSSIER_QUARTERS = 8

const MOVE_LABEL = { new: 'New', add: 'Add', reduce: 'Trim', exit: 'Exit' } as const

function pct(value: number): string {
  return `${(Number.isFinite(value) ? value : 0).toFixed(2)}%`
}

function splitManager(name: string): { person: string; firm: string } {
  const [person, ...rest] = name.split(' - ')
  return rest.length ? { person: person.trim(), firm: rest.join(' - ').trim() } : { person: name.trim(), firm: '' }
}

/** "Add 97.75%" becomes a kind badge plus the size of the change, when DATAROMA gives one. */
function Move({ row, compact = false }: { row: Pick<InstitutionActivityRow, 'action' | 'activity' | 'side'>; compact?: boolean }) {
  const kind = institutionActionKind(row)
  const size = /[+-]?[0-9][0-9,.]*%/.exec(row.activity)?.[0] ?? ''
  return (
    <span className="inst-move" data-kind={kind} title={row.activity}>
      <b>{MOVE_LABEL[kind]}</b>
      {size && kind !== 'exit' && !compact ? <span>{Number.parseFloat(size.replaceAll(',', '')).toFixed(0)}%</span> : null}
    </span>
  )
}

function shortQuarter(period: string): string {
  return period.replace(/^Q(\d) 20(\d\d)$/, 'Q$1 ’$2')
}

function WeightBar({ value, max, side }: { value: number; max: number; side: LedgerSide }) {
  const width = max > 0 ? Math.min(100, (Math.abs(value) / max) * 100) : 0
  return (
    <span className="inst-weight" data-side={side}>
      <i style={{ inlineSize: `${width}%` }} />
      <span>{pct(value)}</span>
    </span>
  )
}

function consensusOrder(rows: InstitutionSymbolRow[], mode: ConsensusMode): InstitutionSymbolRow[] {
  if (mode === 'traded') return rows.slice(0, CONSENSUS_ROWS)
  const sign = mode === 'buying' ? 1 : -1
  return rows
    .filter((row) => sign * (row.buyers - row.sellers) > 0)
    .sort((left, right) =>
      sign * ((right.buyers - right.sellers) - (left.buyers - left.sellers))
      || (sign > 0 ? right.buyWeight - left.buyWeight : right.sellWeight - left.sellWeight)
      || left.symbol.localeCompare(right.symbol))
    .slice(0, CONSENSUS_ROWS)
}

function managerList(rows: InstitutionManagerRow[]): InstitutionManagerRow[] {
  return rows
    .filter((row) => row.buyCount + row.sellCount > 0)
    .sort((left, right) =>
      (right.buyCount + right.sellCount) - (left.buyCount + left.sellCount)
      || left.manager.localeCompare(right.manager))
}

/** Distinct managers buying and selling the stock in each quarter, oldest first. */
function quarterHistory(rows: InstitutionActivityRow[], periods: string[]) {
  return periods.slice(0, DOSSIER_QUARTERS).reverse().map((period) => {
    const buyers = new Set<string>()
    const sellers = new Set<string>()
    for (const row of rows) {
      if (row.period !== period) continue
      ;(row.side === 'buy' ? buyers : sellers).add(row.managerId || row.manager)
    }
    return { period, buyers: buyers.size, sellers: sellers.size }
  })
}

function openUrl(url: string): void {
  if (url) void api.openExternal(url)
}

export function InstitutionsPage({
  onStatusChange,
}: {
  onStatusChange: (panels: PanelStatus[], sourcePath: string) => void
}) {
  const quarter = useInstitutionsPage((state) => state.quarter)
  const savedSymbol = useInstitutionsPage((state) => state.symbol)
  const setQuarter = useInstitutionsPage((state) => state.setQuarter)
  const setSymbol = useInstitutionsPage((state) => state.setSymbol)

  const [consensusMode, setConsensusMode] = useState<ConsensusMode>('traded')
  const [ledgerSide, setLedgerSide] = useState<LedgerSide>('buy')
  const [dossierPeriod, setDossierPeriod] = useState('')
  const [lookup, setLookup] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [copied, setCopied] = useState<'activity' | 'managers' | null>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const activityQuery = useInstitutionActivity(quarter)
  const payload = activityQuery.data?.data
  const symbol = institutionDossierSymbol(savedSymbol, payload)
  const tickerQuery = useInstitutionTickerActivity(symbol)
  const refreshActivity = useRefreshInstitutionActivity()
  const refreshTicker = useRefreshInstitutionTickerActivity()

  const tickerPayload = tickerQuery.data?.data
  const tickerReady = Boolean(tickerPayload && tickerPayload.symbol === symbol)
  const busy = refreshing || activityQuery.isFetching

  useEffect(() => () => clearTimeout(copiedTimer.current), [])
  useEffect(() => setDossierPeriod(''), [symbol])

  useEffect(() => {
    onStatusChange(
      [
        { label: 'Institutions', envelope: activityQuery.data, error: activityQuery.error, enabled: true, loading: activityQuery.isFetching || refreshing },
        { label: 'Ticker Activity', envelope: tickerQuery.data, error: tickerQuery.error, enabled: Boolean(symbol), loading: tickerQuery.isFetching },
      ],
      '',
    )
  }, [onStatusChange, activityQuery.data, activityQuery.error, activityQuery.isFetching, refreshing, tickerQuery.data, tickerQuery.error, tickerQuery.isFetching, symbol])

  const consensus = useMemo(() => (payload ? institutionConsensus(payload) : null), [payload])
  const consensusRows = useMemo(() => consensusOrder(consensus?.symbolRows ?? [], consensusMode), [consensus, consensusMode])
  const consensusScale = Math.max(1, ...consensusRows.map((row) => Math.max(row.buyers, row.sellers)))
  const managers = useMemo(() => managerList(payload?.managerRows ?? []), [payload])
  const managerScale = Math.max(1, ...managers.map((row) => row.buyCount + row.sellCount))
  const ledgerRows = (ledgerSide === 'buy' ? payload?.buyRows : payload?.sellRows) ?? []
  const ledgerScale = Math.max(0, ...ledgerRows.map((row) => Math.abs(row.changeToPortfolioPct)))
  const selectedConsensus = consensus?.symbolRows.find((row) => row.symbol === symbol)
  const totals = consensus?.totals
  const totalMoves = (totals?.buys ?? 0) + (totals?.sells ?? 0)
  const buyShare = totalMoves ? Math.round(((totals?.buys ?? 0) / totalMoves) * 100) : 0
  const crowded = consensus?.symbolRows.filter((row) => row.buyers + row.sellers >= 3).length ?? 0

  const history = useMemo(
    () => (tickerReady && tickerPayload ? quarterHistory(tickerPayload.activityRows, tickerPayload.periods) : []),
    [tickerReady, tickerPayload],
  )
  const historyScale = Math.max(1, ...history.map((entry) => Math.max(entry.buyers, entry.sellers)))
  const dossierRows = useMemo(() => {
    if (!tickerReady || !tickerPayload) return []
    return dossierPeriod ? tickerPayload.activityRows.filter((row) => row.period === dossierPeriod) : tickerPayload.activityRows
  }, [tickerReady, tickerPayload, dossierPeriod])

  const periods = payload?.periods ?? []
  const activePeriod = payload?.activePeriod ?? ''

  const chooseQuarter = useCallback((period: string) => {
    // The newest quarter shares the startup-warmed "latest" entry.
    setQuarter(period === periods[0] ? '' : period)
  }, [periods, setQuarter])

  const submitLookup = useCallback((event: FormEvent) => {
    event.preventDefault()
    const next = normalizeInstitutionSymbol(lookup)
    if (!next) return
    setSymbol(next)
    setLookup('')
  }, [lookup, setSymbol])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await Promise.allSettled([refreshActivity(quarter), symbol ? refreshTicker(symbol) : Promise.resolve()])
    } finally {
      setRefreshing(false)
    }
  }, [quarter, refreshActivity, refreshTicker, symbol])

  const copy = useCallback(async (kind: 'activity' | 'managers') => {
    if (!payload) return
    await api.writeClipboard(kind === 'activity' ? institutionActivityClipboard(payload) : institutionManagersClipboard(payload))
    setCopied(kind)
    clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied(null), 1800)
  }, [payload])

  const ledgerColumns = useMemo<Array<Column<InstitutionActivityRow>>>(() => [
    {
      key: 'symbol',
      header: 'Stock',
      cell: (row) => <span className="inst-stock" title={row.company}><b>{row.symbol}</b></span>,
      sortValue: (row) => row.symbol,
      width: '12%',
    },
    {
      key: 'manager',
      header: 'Manager',
      cell: (row) => {
        const { person, firm } = splitManager(row.manager)
        return <span className="inst-stock" title={row.manager}><span>{person}</span>{firm ? <small>{firm}</small> : null}</span>
      },
      sortValue: (row) => row.manager,
      width: '31%',
    },
    { key: 'move', header: 'Move', cell: (row) => <Move row={row} />, sortValue: (row) => row.activity, width: '16%' },
    {
      key: 'weight',
      header: 'Portfolio Δ',
      cell: (row) => <WeightBar value={row.changeToPortfolioPct} max={ledgerScale} side={row.side} />,
      sortValue: (row) => row.changeToPortfolioPct,
      width: '19%',
    },
    {
      key: 'flow',
      header: <span title="Shares changed × DATAROMA hold price; an estimate, not executed dollars">Approx $</span>,
      cell: (row) => row.approxFlow || '—',
      sortValue: (row) => (row.approxFlowValue > 0 ? row.approxFlowValue : null),
      align: 'right',
      numeric: true,
      width: '22%',
    },
  ], [ledgerScale])

  const dossierColumns = useMemo<Array<Column<InstitutionActivityRow>>>(() => [
    { key: 'period', header: 'Qtr', cell: (row) => <span title={row.period}>{shortQuarter(row.period)}</span>, sortValue: (row) => row.period.replace(/^Q(\d) (\d+)$/, '$2-$1'), width: '23%' },
    {
      key: 'manager',
      header: 'Manager',
      cell: (row) => <span title={row.manager}>{splitManager(row.manager).person}</span>,
      sortValue: (row) => row.manager,
      width: '30%',
    },
    { key: 'move', header: 'Move', cell: (row) => <Move row={row} compact />, sortValue: (row) => row.activity, width: '21%' },
    { key: 'weight', header: <span title="Change to the manager's portfolio">Δ</span>, cell: (row) => pct(row.changeToPortfolioPct), sortValue: (row) => row.changeToPortfolioPct, align: 'right', numeric: true, width: '26%' },
  ], [])

  return (
    <div className="inst-page" aria-busy={busy}>
      <div className="inst-frame" data-switching={activityQuery.isPlaceholderData}>
      <header className="inst-head">
        <div className="inst-title">
          <h1>Institutions</h1>
          <p>What DATAROMA&apos;s tracked superinvestors changed in their 13F filings.</p>
        </div>
        <div className="inst-quarters" role="group" aria-label="Filing quarter">
          {(periods.length ? periods : ['Latest']).map((period) => (
            <button
              key={period}
              type="button"
              aria-pressed={period === activePeriod || (!periods.length && !quarter)}
              disabled={!periods.length}
              onClick={() => chooseQuarter(period)}
            >
              {period}
            </button>
          ))}
        </div>
        <form className="inst-lookup" onSubmit={submitLookup} role="search">
          <input
            type="text"
            value={lookup}
            onChange={(event) => setLookup(event.target.value.toUpperCase())}
            placeholder="Look up a ticker"
            aria-label="Look up institutional activity for a ticker"
            spellCheck={false}
            autoComplete="off"
          />
          <Button type="submit" disabled={!normalizeInstitutionSymbol(lookup)}>Open</Button>
        </form>
        <Button onClick={() => void refresh()} disabled={busy}>Refresh</Button>
        <MobileDisclosure label="Export">
          <Button variant="accent" onClick={() => void copy('activity')} disabled={!payload}>
            {copied === 'activity' ? 'Copied' : 'Copy Activity'}
          </Button>
          <Button variant="accent" onClick={() => void copy('managers')} disabled={!payload}>
            {copied === 'managers' ? 'Copied' : 'Copy Managers'}
          </Button>
        </MobileDisclosure>
      </header>

      <section className="inst-pulse" aria-label={`${activePeriod || 'Quarter'} filing summary`}>
        <div>
          <small>Managers filed</small>
          <strong>{totals ? totals.managers : '—'}</strong>
          <span>{payload ? `of ${payload.managerRows.length} tracked · ${activePeriod}` : 'Waiting for DATAROMA'}</span>
        </div>
        <div className="inst-pulse-split">
          <small>Buys vs sells</small>
          <strong>
            <em className="inst-up">{totals?.buys ?? '—'}</em>
            <span aria-hidden="true">/</span>
            <em className="inst-down">{totals?.sells ?? '—'}</em>
          </strong>
          <span className="inst-split" role="img" aria-label={`${buyShare}% of moves were buys`}>
            <i style={{ inlineSize: `${buyShare}%` }} />
          </span>
        </div>
        <div>
          <small>New positions</small>
          <strong className="inst-up">{totals?.newPositions ?? '—'}</strong>
          <span>first-time buys this quarter</span>
        </div>
        <div>
          <small>Full exits</small>
          <strong className="inst-down">{totals?.exits ?? '—'}</strong>
          <span>positions sold to zero</span>
        </div>
        <div>
          <small>Stocks touched</small>
          <strong>{totals?.symbols ?? '—'}</strong>
          <span>{crowded} traded by 3+ managers</span>
        </div>
      </section>

      <div className="inst-body">
        <section className="inst-panel inst-consensus" aria-labelledby="inst-consensus-title">
          <div className="inst-panel-head">
            <h2 id="inst-consensus-title">Where managers agree</h2>
            <div className="inst-segment" role="group" aria-label="Consensus order">
              {([['traded', 'Most traded'], ['buying', 'Net buying'], ['selling', 'Net selling']] as const).map(([mode, label]) => (
                <button key={mode} type="button" aria-pressed={consensusMode === mode} onClick={() => setConsensusMode(mode)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="inst-consensus-axis" aria-hidden="true">
            <span>◀ sellers</span>
            <span>distinct managers</span>
            <span>buyers ▶</span>
          </div>
          <ol className="inst-consensus-list">
            {consensusRows.map((row) => (
              <li key={row.symbol}>
                <button
                  type="button"
                  aria-pressed={row.symbol === symbol}
                  onClick={() => setSymbol(row.symbol)}
                  title={[
                    `${row.symbol} ${row.company}`.trim(),
                    row.buyerNames.length ? `Buying: ${row.buyerNames.map((name) => splitManager(name).person).join(', ')}` : '',
                    row.sellerNames.length ? `Selling: ${row.sellerNames.map((name) => splitManager(name).person).join(', ')}` : '',
                  ].filter(Boolean).join('\n')}
                  aria-label={`${row.symbol}: ${row.buyers} buying, ${row.sellers} selling`}
                >
                  <span className="inst-bar inst-bar-sell">
                    {row.sellers ? <i style={{ inlineSize: `${(row.sellers / consensusScale) * 100}%` }}><b>{row.sellers}</b></i> : null}
                  </span>
                  <span className="inst-consensus-symbol">
                    {row.symbol}
                    {row.newPositions ? <sup title={`${row.newPositions} new position(s)`}>+{row.newPositions}</sup> : null}
                  </span>
                  <span className="inst-bar inst-bar-buy">
                    {row.buyers ? <i style={{ inlineSize: `${(row.buyers / consensusScale) * 100}%` }}><b>{row.buyers}</b></i> : null}
                  </span>
                </button>
              </li>
            ))}
            {!consensusRows.length ? (
              <li className="inst-empty">{activityQuery.isFetching ? 'Reading this quarter’s filings…' : 'No stocks match this view.'}</li>
            ) : null}
          </ol>
        </section>

        <section className="inst-panel inst-ledger" aria-labelledby="inst-ledger-title">
          <div className="inst-panel-head">
            <h2 id="inst-ledger-title">Highest-conviction moves</h2>
            <div className="inst-segment" role="group" aria-label="Moves shown">
              <button type="button" aria-pressed={ledgerSide === 'buy'} onClick={() => setLedgerSide('buy')}>Buying</button>
              <button type="button" aria-pressed={ledgerSide === 'sell'} onClick={() => setLedgerSide('sell')}>Selling</button>
            </div>
          </div>
          <p className="inst-panel-note">Ranked by how much of the manager&apos;s portfolio the move shifted. Click a row to open its stock.</p>
          <DataTable
            columns={ledgerColumns}
            rows={ledgerRows}
            rowKey={(row, index) => `${row.period}-${row.managerId}-${row.symbol}-${row.activity}-${index}`}
            layout="fixed"
            onRowClick={(row) => setSymbol(row.symbol)}
            onRowDoubleClick={(row) => openUrl(row.historyUrl || row.sourceUrl)}
            rowClassName={(row) => (row.symbol === symbol ? 'inst-row-selected' : '')}
            rowSymbol={(row) => row.symbol}
            empty={activityQuery.isFetching ? 'Reading this quarter’s filings…' : `No ${ledgerSide === 'buy' ? 'buying' : 'selling'} loaded for this quarter.`}
          />
        </section>

        <aside className="inst-panel inst-dossier" aria-labelledby="inst-dossier-title">
          <div className="inst-dossier-head">
            <div>
              <h2 id="inst-dossier-title">{symbol || 'No stock selected'}</h2>
              <p>
                {tickerReady && tickerPayload
                  ? [tickerPayload.company, tickerPayload.sector].filter(Boolean).join(' · ') || 'DATAROMA ticker history'
                  : symbol ? 'Loading manager history…' : 'Pick a stock from the quarter'}
              </p>
            </div>
            <Button
              onClick={() => openUrl(tickerPayload?.sourceUrls.activity ?? '')}
              disabled={!tickerReady || !tickerPayload?.sourceUrls.activity}
              title="Open this stock's activity on DATAROMA"
            >
              DATAROMA ↗
            </Button>
          </div>
          <dl className="inst-dossier-now">
            <div><dt>Buyers</dt><dd className="inst-up">{selectedConsensus?.buyers ?? 0}</dd></div>
            <div><dt>Sellers</dt><dd className="inst-down">{selectedConsensus?.sellers ?? 0}</dd></div>
            <div><dt>New</dt><dd>{selectedConsensus?.newPositions ?? 0}</dd></div>
            <div><dt>Exits</dt><dd>{selectedConsensus?.exits ?? 0}</dd></div>
            <div className="inst-dossier-period"><dt>Quarter</dt><dd>{activePeriod || '—'}</dd></div>
          </dl>
          <div className="inst-history" role="group" aria-label={`${symbol} manager activity by quarter`}>
            {history.map((entry) => (
              <button
                key={entry.period}
                type="button"
                aria-pressed={dossierPeriod === entry.period}
                onClick={() => setDossierPeriod((current) => (current === entry.period ? '' : entry.period))}
                aria-label={`${entry.period}: ${entry.buyers} buying, ${entry.sellers} selling`}
                title={`${entry.period}: ${entry.buyers} buying, ${entry.sellers} selling`}
              >
                <span className="inst-history-up"><i style={{ blockSize: `${(entry.buyers / historyScale) * 100}%` }} /></span>
                <span className="inst-history-down"><i style={{ blockSize: `${(entry.sellers / historyScale) * 100}%` }} /></span>
                <small>{shortQuarter(entry.period)}</small>
              </button>
            ))}
            {!history.length ? <p className="inst-empty">{symbol && tickerQuery.isFetching ? `Loading ${symbol}…` : 'No quarterly history.'}</p> : null}
          </div>
          <DataTable
            columns={dossierColumns}
            rows={dossierRows}
            rowKey={(row, index) => `${row.period}-${row.managerId}-${row.activity}-${index}`}
            layout="fixed"
            onRowDoubleClick={(row) => openUrl(row.historyUrl || row.sourceUrl)}
            empty={symbol && tickerQuery.isFetching ? `Loading ${symbol}…` : symbol ? `No superinvestor moves recorded for ${symbol}.` : 'Pick a stock to see who traded it.'}
          />
        </aside>

        <section className="inst-panel inst-managers" aria-labelledby="inst-managers-title">
          <div className="inst-panel-head">
            <h2 id="inst-managers-title">Most active managers</h2>
            <span className="inst-panel-count">{managers.length} active</span>
          </div>
          <ul className="inst-manager-list">
            {managers.map((row) => {
              const { person, firm } = splitManager(row.manager)
              const total = row.buyCount + row.sellCount
              return (
                <li key={`${row.managerId || row.manager}`}>
                  <div className="inst-manager-name">
                    <button type="button" onClick={() => openUrl(row.sourceUrl)} disabled={!row.sourceUrl} title={`Open ${row.manager} on DATAROMA`}>
                      {person}
                    </button>
                    {firm ? <small>{firm}</small> : null}
                  </div>
                  <span
                    className="inst-manager-bar"
                    role="img"
                    aria-label={`${row.buyCount} buys, ${row.sellCount} sells`}
                    style={{ inlineSize: `${Math.max(12, (total / managerScale) * 100)}%` }}
                  >
                    <i className="inst-manager-buys" style={{ flexGrow: row.buyCount }} />
                    <i className="inst-manager-sells" style={{ flexGrow: row.sellCount }} />
                  </span>
                  <span className="inst-manager-count"><em className="inst-up">{row.buyCount}</em>/<em className="inst-down">{row.sellCount}</em></span>
                  <span className="inst-manager-chips">
                    {row.topActivity.slice(0, 3).map((item) => {
                      const ticker = item.split(/\s+/, 1)[0] ?? ''
                      return (
                        <button key={item} type="button" title={item} aria-pressed={ticker === symbol} onClick={() => setSymbol(ticker)}>
                          {ticker}
                        </button>
                      )
                    })}
                  </span>
                </li>
              )
            })}
            {!managers.length ? (
              <li className="inst-empty">{activityQuery.isFetching ? 'Reading this quarter’s filings…' : 'No manager activity for this quarter.'}</li>
            ) : null}
          </ul>
        </section>
      </div>
      </div>
    </div>
  )
}
