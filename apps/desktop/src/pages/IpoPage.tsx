import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import type { CompletedIpoRow, UpcomingIpoRow } from '@shared/contract'
import {
  completedIpoClipboard,
  formatIpoAmount,
  formatIpoReturn,
  ipoClassSummary,
  ipoDaysBetween,
  ipoFilingsByWeek,
  ipoImpliedRaise,
  ipoMonthLabel,
  ipoNumericSortValue,
  ipoPipelineStage,
  ipoPriceBand,
  ipoPriceValue,
  ipoReturnBin,
  ipoReturnValue,
  ipoShortDate,
  ipoTimestamp,
  isSpacIpo,
  matchesIpoDealType,
  todayIso,
  upcomingIpoClipboard,
  upcomingIpoSortKey,
  IPO_RETURN_BINS,
  type IpoDealType,
  type IpoPipelineStage,
} from '@shared/ipo'
import { api } from '@/api/client'
import { useCompletedIpos, useRefreshIpos, useUpcomingIpos } from '@/api/ipoQueries'
import type { PanelStatus } from '@/components/chrome/StatusBar'
import { Button } from '@/components/ui/Button'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { MobileDisclosure } from '@/components/ui/MobileDisclosure'
import { useIpoPage } from '@/stores/ipo'
import './IpoPage.css'

/*
 * IPO: this year's US listings read as a class (is the window rewarding new issues?), the
 * aftermarket behind that verdict, and the pipeline of deals still to price, split by how
 * far each one has got. Both feeds are preloaded at startup with every other page.
 */

const DEAL_TYPES: Array<{ id: IpoDealType; label: string; title: string }> = [
  { id: 'all', label: 'All deals', title: 'Every US IPO' },
  { id: 'operating', label: 'Operating cos.', title: 'Exclude blank-check companies (SPACs)' },
  { id: 'spac', label: 'SPACs', title: 'Blank-check companies only, identified by name and $10.00 unit price' },
]

const STAGES: Array<{ id: IpoPipelineStage; label: string; hint: string }> = [
  { id: 'scheduled', label: 'Scheduled', hint: 'Has an expected IPO date' },
  { id: 'terms', label: 'Terms set', hint: 'Price range filed, no date' },
  { id: 'filed', label: 'Filed', hint: 'Filing only, no terms yet' },
]

function toneOf(value: number | null): 'up' | 'down' | 'flat' {
  if (value === null || value === 0) return 'flat'
  return value > 0 ? 'up' : 'down'
}

/** "$4.00 - $6.00" → "$4–6", "$10.00" → "$10": the band without trailing cents. */
function compactBand(text: string): string {
  const band = ipoPriceBand(text)
  if (!band) return '--'
  const money = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2))
  return band.low === band.high ? `$${money(band.low)}` : `$${money(band.low)}–${money(band.high)}`
}

function SpacTag({ company, price }: { company: string; price: string }) {
  return isSpacIpo(company, price) ? <span className="ipo-spac" title="Blank-check company (SPAC)">SPAC</span> : null
}

function CompanyCell({ company, price }: { company: string; price: string }) {
  return (
    <span className="ipo-company" title={company}>
      <span>{company}</span>
      <SpacTag company={company} price={price} />
    </span>
  )
}

/** Diverging bar around the IPO price, clipped at ±100%. */
function ReturnCell({ text }: { text: string }) {
  const value = ipoReturnValue(text)
  if (value === null) return <span className="ipo-dim">--</span>
  const width = Math.min(Math.abs(value), 100) / 2
  return (
    <span className="ipo-return" data-tone={toneOf(value)}>
      <span className="ipo-return-track" aria-hidden="true">
        <i style={value >= 0 ? { insetInlineStart: '50%', inlineSize: `${width}%` } : { insetInlineEnd: '50%', inlineSize: `${width}%` }} />
      </span>
      <b>{formatIpoReturn(value)}</b>
    </span>
  )
}

function SourceLink({ url, source, fetchedAt }: { url?: string; source?: string; fetchedAt?: number }) {
  if (!url) return null
  const fetched = ipoTimestamp(fetchedAt ?? 0)
  return (
    <button
      type="button"
      className="ipo-source"
      title={`${source || url}${fetched ? ` · fetched ${fetched}` : ''}`}
      onClick={() => void api.openExternal(url)}
    >
      Source
    </button>
  )
}

function PanelHead({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ipo-panel-head">
      <h2>{title}</h2>
      {meta ? <span className="ipo-panel-meta">{meta}</span> : null}
      <div className="ipo-panel-tools">{children}</div>
    </div>
  )
}

export function IpoPage({
  onStatusChange,
}: {
  onStatusChange: (panels: PanelStatus[], sourcePath: string) => void
}) {
  const completedYear = useIpoPage((state) => state.completedYear)
  const setCompletedYear = useIpoPage((state) => state.setCompletedYear)
  const dealType = useIpoPage((state) => state.dealType)
  const setDealType = useIpoPage((state) => state.setDealType)

  // The completed year follows the calendar; a year persisted across New Year is corrected.
  useEffect(() => {
    const year = new Date().getFullYear()
    if (completedYear !== year) setCompletedYear(year)
  }, [completedYear, setCompletedYear])

  const upcomingQuery = useUpcomingIpos()
  const completedQuery = useCompletedIpos(completedYear)
  const refreshIpos = useRefreshIpos()
  const [refreshing, setRefreshing] = useState(false)

  const [month, setMonth] = useState<number | null>(null)
  const [binId, setBinId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [chosenStage, setChosenStage] = useState<IpoPipelineStage | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(announceTimer.current), [])

  const upcoming = upcomingQuery.data?.data
  const completed = completedQuery.data?.data
  const busy = refreshing || upcomingQuery.isFetching || completedQuery.isFetching

  useEffect(() => {
    onStatusChange(
      [
        { label: 'Upcoming IPOs', envelope: upcomingQuery.data, error: upcomingQuery.error, enabled: upcomingQuery.isEnabled, loading: upcomingQuery.isFetching || refreshing },
        { label: 'Completed IPOs', envelope: completedQuery.data, error: completedQuery.error, enabled: completedQuery.isEnabled, loading: completedQuery.isFetching || refreshing },
      ],
      // The two JSON caches belong to the main process; no user file sits behind the page.
      '',
    )
  }, [onStatusChange, upcomingQuery.data, upcomingQuery.error, upcomingQuery.isEnabled, upcomingQuery.isFetching, completedQuery.data, completedQuery.error, completedQuery.isEnabled, completedQuery.isFetching, refreshing])

  const today = todayIso()
  const year = completed?.year ?? completedYear
  const currentMonth = Number(today.slice(5, 7))
  const isCurrentYear = year === Number(today.slice(0, 4))

  /* ------------------------------------------------------------ class of year */

  const classRows = useMemo(
    () => (completed?.rows ?? []).filter((row) => matchesIpoDealType(row.company, row.ipoPrice, dealType)),
    [completed, dealType],
  )
  const summary = useMemo(() => ipoClassSummary(classRows), [classRows])
  const monthScale = Math.max(1, ...summary.months.map((stat) => stat.count))
  const binScale = Math.max(1, ...summary.bins.map((entry) => entry.count))
  const breadth = summary.withReturn ? Math.round((summary.aboveIssue / summary.withReturn) * 100) : 0

  const aftermarketRows = useMemo(() => {
    const query = search.trim().toLowerCase()
    return classRows.filter((row) => {
      if (month !== null && Number(row.date.slice(5, 7)) !== month) return false
      if (binId !== null) {
        const value = ipoReturnValue(row.returnPct)
        if (value === null || ipoReturnBin(value).id !== binId) return false
      }
      if (query && !row.symbol.toLowerCase().includes(query) && !row.company.toLowerCase().includes(query)) return false
      return true
    })
  }, [classRows, month, binId, search])

  /* ----------------------------------------------------------------- pipeline */

  const pipelineRows = useMemo(
    () => (upcoming?.rows ?? []).filter((row) => matchesIpoDealType(row.company, row.priceRange, dealType)),
    [upcoming, dealType],
  )
  const stageRows = useMemo(() => {
    const groups: Record<IpoPipelineStage, UpcomingIpoRow[]> = { scheduled: [], terms: [], filed: [] }
    for (const row of pipelineRows) groups[ipoPipelineStage(row)].push(row)
    return groups
  }, [pipelineRows])
  const fallbackStage: IpoPipelineStage = stageRows.scheduled.length ? 'scheduled' : stageRows.terms.length ? 'terms' : 'filed'
  const stage = chosenStage ?? fallbackStage
  const weekly = useMemo(() => ipoFilingsByWeek(pipelineRows, today), [pipelineRows, today])
  const weeklyScale = Math.max(1, ...weekly.map((week) => week.count))
  const weeklyTotal = weekly.reduce((sum, week) => sum + week.count, 0)
  const termsRaise = useMemo(
    () => stageRows.terms.reduce((sum, row) => sum + (ipoImpliedRaise(row) ?? 0), 0),
    [stageRows.terms],
  )

  /* ------------------------------------------------------------------ actions */

  const announce = useCallback((message: string) => {
    setAnnouncement(message)
    clearTimeout(announceTimer.current)
    announceTimer.current = setTimeout(() => setAnnouncement(''), 2000)
  }, [])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await refreshIpos(completedYear)
    } finally {
      setRefreshing(false)
    }
  }, [completedYear, refreshIpos])

  const copy = useCallback(async (kind: 'priced' | 'pipeline') => {
    try {
      await api.writeClipboard(
        kind === 'priced' ? completedIpoClipboard(completed?.rows ?? []) : upcomingIpoClipboard(upcoming?.rows ?? []),
      )
      announce(kind === 'priced' ? 'Priced IPOs copied' : 'Pipeline copied')
    } catch {
      announce('Copy failed')
    }
  }, [announce, completed, upcoming])

  /* ------------------------------------------------------------------ columns */

  const aftermarketColumns = useMemo<Array<Column<CompletedIpoRow>>>(() => [
    {
      key: 'date',
      header: 'Priced',
      cell: (row) => <span title={row.dateDisplay}>{ipoShortDate(row.date)}</span>,
      sortValue: (row) => row.date,
      width: '80px',
    },
    { key: 'symbol', header: 'Symbol', cell: (row) => <b className="ipo-symbol">{row.symbol}</b>, sortValue: (row) => row.symbol, width: '66px' },
    {
      key: 'company',
      header: 'Company',
      cell: (row) => <CompanyCell company={row.company} price={row.ipoPrice} />,
      sortValue: (row) => row.company.toLowerCase(),
    },
    {
      key: 'ipoPrice',
      header: 'IPO',
      align: 'right',
      numeric: true,
      cell: (row) => row.ipoPrice,
      sortValue: (row) => ipoPriceValue(row.ipoPrice),
      width: '86px',
    },
    {
      key: 'currentPrice',
      header: 'Last',
      align: 'right',
      numeric: true,
      cell: (row) => row.currentPrice,
      sortValue: (row) => ipoPriceValue(row.currentPrice),
      width: '86px',
    },
    {
      key: 'return',
      header: 'Since IPO',
      cell: (row) => <ReturnCell text={row.returnPct} />,
      sortValue: (row) => ipoReturnValue(row.returnPct),
      width: '136px',
    },
  ], [])

  const pipelineColumns = useMemo<Array<Column<UpcomingIpoRow>>>(() => {
    const symbol: Column<UpcomingIpoRow> = { key: 'symbol', header: 'Symbol', cell: (row) => <b className="ipo-symbol">{row.symbol}</b>, sortValue: (row) => row.symbol, width: '66px' }
    const company: Column<UpcomingIpoRow> = {
      key: 'company',
      header: 'Company',
      cell: (row) => <CompanyCell company={row.company} price={row.priceRange} />,
      sortValue: (row) => row.company.toLowerCase(),
    }
    const filed: Column<UpcomingIpoRow> = {
      key: 'filed',
      header: 'Filed',
      cell: (row) => {
        const age = row.filingDate ? ipoDaysBetween(row.filingDate, today) : null
        return (
          <span className="ipo-filed" title={`Filed ${row.filingDate ?? 'unknown'}; IPO date not scheduled`}>
            {row.filingDate ? ipoShortDate(row.filingDate) : '--'}
            {age !== null ? <small>{age}d</small> : null}
          </span>
        )
      },
      sortValue: (row) => row.filingDate ?? '',
      width: '92px',
    }
    const money = (key: string, header: string, read: (row: UpcomingIpoRow) => string, width: string): Column<UpcomingIpoRow> => ({
      key,
      header,
      align: 'right',
      numeric: true,
      cell: (row) => read(row),
      sortValue: (row) => {
        const value = ipoNumericSortValue(read(row))
        return Number.isFinite(value) ? value : null
      },
      width,
    })

    const band: Column<UpcomingIpoRow> = {
      key: 'priceRange',
      header: 'Range',
      align: 'right',
      numeric: true,
      cell: (row) => <span title={row.priceRange}>{compactBand(row.priceRange)}</span>,
      sortValue: (row) => ipoPriceBand(row.priceRange)?.high ?? null,
      width: '84px',
    }

    if (stage === 'scheduled') {
      return [
        {
          key: 'date',
          header: 'Expected',
          cell: (row) => <span title="Expected IPO date; may change">{ipoShortDate(row.date)}</span>,
          sortValue: upcomingIpoSortKey,
          width: '76px',
        },
        symbol,
        company,
        band,
        money('dealSize', 'Deal', (row) => row.dealSize, '76px'),
      ]
    }
    if (stage === 'terms') {
      return [
        filed,
        symbol,
        company,
        band,
        {
          key: 'raise',
          header: <span title="Price-range midpoint × shares offered. An estimate, not a reported deal size.">≈ Raise</span>,
          align: 'right',
          numeric: true,
          cell: (row) => formatIpoAmount(ipoImpliedRaise(row)),
          sortValue: (row) => ipoImpliedRaise(row),
          width: '74px',
        },
      ]
    }
    return [filed, symbol, company, money('shares', 'Shares', (row) => row.sharesOffered, '112px')]
  }, [stage, today])

  /* ------------------------------------------------------------------- render */

  const filtersActive = month !== null || binId !== null || search.trim() !== ''
  const waitingCompleted = !completed && completedQuery.isFetching
  const waitingUpcoming = !upcoming && upcomingQuery.isFetching

  return (
    <div className="ipo-page" aria-busy={busy}>
      <div className="ipo-frame">
        <header className="ipo-head">
          <div className="ipo-title">
            <h1>IPO</h1>
            <p>How {year}&apos;s US listings trade, and the deals still waiting to price.</p>
          </div>
          <div className="ipo-deal" role="group" aria-label="Deal type">
            {DEAL_TYPES.map((option) => (
              <button
                key={option.id}
                type="button"
                title={option.title}
                aria-pressed={dealType === option.id}
                onClick={() => setDealType(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <Button onClick={() => void refresh()} disabled={busy}>Refresh</Button>
          <MobileDisclosure label="Export">
            <Button variant="accent" onClick={() => void copy('priced')} disabled={!completed?.rows.length}>Copy priced</Button>
            <Button variant="accent" onClick={() => void copy('pipeline')} disabled={!upcoming?.rows.length}>Copy pipeline</Button>
          </MobileDisclosure>
          <p className="sr-only" role="status">{announcement}</p>
        </header>

        <div className="ipo-body">
          {/* Class of the year ------------------------------------------------ */}
          <section className="ipo-panel ipo-class" aria-label={`Class of ${year}`}>
            <PanelHead title={`Class of ${year}`} meta={completed ? `${summary.count} priced` : undefined}>
              <SourceLink url={completed?.sourceUrl} source={completed?.source} fetchedAt={completed?.fetchedAt} />
            </PanelHead>
            {summary.count ? (
              <div className="ipo-class-grid">
                <div className="ipo-verdict">
                  <small>Median return from IPO price</small>
                  <strong data-tone={toneOf(summary.medianReturn)}>{formatIpoReturn(summary.medianReturn)}</strong>
                  <span
                    className="ipo-breadth"
                    role="img"
                    aria-label={`${breadth}% of priced IPOs trade at or above their IPO price`}
                  >
                    <i style={{ inlineSize: `${breadth}%` }} />
                  </span>
                  <span className="ipo-breadth-text">
                    <b>{summary.aboveIssue}</b> of {summary.withReturn} at or above issue · {breadth}%
                  </span>
                  <dl>
                    <div>
                      <dt title="Pulled up by the biggest winners; compare with the median">Mean</dt>
                      <dd data-tone={toneOf(summary.meanReturn)}>{formatIpoReturn(summary.meanReturn)}</dd>
                    </div>
                    <div>
                      <dt>Best</dt>
                      <dd title={summary.best?.row.company}>
                        {summary.best ? <><b>{summary.best.row.symbol}</b><span data-tone={toneOf(summary.best.value)}>{formatIpoReturn(summary.best.value, 0)}</span></> : '--'}
                      </dd>
                    </div>
                    <div>
                      <dt>Worst</dt>
                      <dd title={summary.worst?.row.company}>
                        {summary.worst ? <><b>{summary.worst.row.symbol}</b><span data-tone={toneOf(summary.worst.value)}>{formatIpoReturn(summary.worst.value, 0)}</span></> : '--'}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="ipo-cadence">
                  <div className="ipo-chart-label">
                    Pricings by month <span><i data-tone="up" /> at or above issue <i data-tone="down" /> below</span>
                  </div>
                  <div className="ipo-months" role="group" aria-label="Filter the aftermarket by month">
                    {summary.months.map((stat) => {
                      const future = isCurrentYear && stat.month > currentMonth
                      const label = `${ipoMonthLabel(stat.month)}: ${stat.count} priced, ${stat.above} at or above issue, ${stat.below} below`
                      return (
                        <button
                          key={stat.month}
                          type="button"
                          aria-pressed={month === stat.month}
                          aria-label={label}
                          title={stat.medianReturn !== null ? `${label}; median ${formatIpoReturn(stat.medianReturn)}` : label}
                          disabled={future || !stat.count}
                          onClick={() => setMonth(month === stat.month ? null : stat.month)}
                        >
                          <span className="ipo-month-count">{future ? '' : stat.count}</span>
                          <span className="ipo-month-bar" style={{ blockSize: `${(stat.count / monthScale) * 100}%` }}>
                            {stat.unknown ? <i data-tone="flat" style={{ flexGrow: stat.unknown }} /> : null}
                            {stat.below ? <i data-tone="down" style={{ flexGrow: stat.below }} /> : null}
                            {stat.above ? <i data-tone="up" style={{ flexGrow: stat.above }} /> : null}
                          </span>
                          <span className="ipo-month-name">{ipoMonthLabel(stat.month)}</span>
                          <span className="ipo-month-median" data-tone={toneOf(stat.medianReturn)}>
                            {stat.medianReturn !== null ? formatIpoReturn(stat.medianReturn, 0) : ''}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="ipo-spread">
                  <div className="ipo-chart-label">Return since IPO</div>
                  <div className="ipo-bins" role="group" aria-label="Filter the aftermarket by return">
                    {summary.bins.map(({ bin, count }) => (
                      <button
                        key={bin.id}
                        type="button"
                        aria-pressed={binId === bin.id}
                        aria-label={`${bin.label}: ${count} IPOs`}
                        disabled={!count}
                        onClick={() => setBinId(binId === bin.id ? null : bin.id)}
                      >
                        <span className="ipo-bin-label">{bin.label}</span>
                        <span className="ipo-bin-track">
                          <i data-tone={bin.max <= 0 ? 'down' : 'up'} style={{ inlineSize: `${(count / binScale) * 100}%` }} />
                        </span>
                        <span className="ipo-bin-count">{count}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <p className="ipo-empty">
                {waitingCompleted
                  ? 'Loading this year’s priced IPOs…'
                  : completed?.rows.length
                    ? 'No priced IPOs of this deal type yet.'
                    : `No priced IPOs available for ${year}.`}
              </p>
            )}
          </section>

          {/* Aftermarket ------------------------------------------------------- */}
          <section className="ipo-panel ipo-after" aria-label="Aftermarket">
            <PanelHead
              title="Aftermarket"
              meta={classRows.length ? `${aftermarketRows.length} of ${classRows.length}` : undefined}
            >
              {month !== null ? (
                <button type="button" className="ipo-chip" onClick={() => setMonth(null)} aria-label={`Clear month filter ${ipoMonthLabel(month)}`}>
                  {ipoMonthLabel(month)} <span aria-hidden="true">×</span>
                </button>
              ) : null}
              {binId !== null ? (
                <button type="button" className="ipo-chip" onClick={() => setBinId(null)} aria-label="Clear return filter">
                  {IPO_RETURN_BINS.find((bin) => bin.id === binId)?.label} <span aria-hidden="true">×</span>
                </button>
              ) : null}
              <input
                type="search"
                className="ipo-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Symbol or company"
                aria-label="Search priced IPOs"
                spellCheck={false}
                autoComplete="off"
              />
            </PanelHead>
            <DataTable
              columns={aftermarketColumns}
              rows={aftermarketRows}
              rowKey={(row, index) => `${row.date}-${row.symbol}-${index}`}
              rowSymbol={(row) => (row.symbol !== '--' ? row.symbol : null)}
              layout="fixed"
              minWidth="540px"
              defaultSort={{ key: 'date', direction: 'desc' }}
              empty={
                waitingCompleted
                  ? 'Loading priced IPOs…'
                  : filtersActive && classRows.length
                    ? 'No IPOs match these filters'
                    : 'No priced IPOs'
              }
            />
          </section>

          {/* Pipeline ---------------------------------------------------------- */}
          <section className="ipo-panel ipo-pipe" aria-label="Pipeline">
            <PanelHead title="Pipeline" meta={upcoming ? `through ${ipoShortDate(upcoming.endDate)}` : undefined}>
              <SourceLink url={upcoming?.sourceUrl} source={upcoming?.source} fetchedAt={upcoming?.fetchedAt} />
            </PanelHead>

            <div className="ipo-flow">
              <div className="ipo-chart-label">
                New filings per week <span>{weeklyTotal} in 12 weeks</span>
              </div>
              <div className="ipo-weeks" role="img" aria-label={`${weeklyTotal} new filings in the last 12 weeks`}>
                {weekly.map((week) => (
                  <span key={week.start} title={`Week of ${ipoShortDate(week.start)}: ${week.count} filings`}>
                    <i style={{ blockSize: `${(week.count / weeklyScale) * 100}%` }} />
                  </span>
                ))}
              </div>
            </div>

            <div className="ipo-stages" role="group" aria-label="Pipeline stage">
              {STAGES.map((option) => {
                const count = stageRows[option.id].length
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={stage === option.id}
                    onClick={() => setChosenStage(option.id)}
                  >
                    <strong>{upcoming ? count : '—'}</strong>
                    <span>{option.label}</span>
                    <small>{option.id === 'terms' && termsRaise > 0 ? `≈ ${formatIpoAmount(termsRaise)} sought` : option.hint}</small>
                  </button>
                )
              })}
            </div>
            <p className="ipo-note">
              {stage === 'scheduled'
                ? 'Expected dates are estimates and often move.'
                : 'A filing is not a confirmed IPO, and many never list.'}
            </p>
            <DataTable
              key={stage}
              columns={pipelineColumns}
              rows={stageRows[stage]}
              rowKey={(row, index) => `${row.date}-${row.filingDate ?? ''}-${row.symbol}-${index}`}
              rowSymbol={(row) => (row.symbol !== '--' ? row.symbol : null)}
              layout="fixed"
              minWidth="400px"
              defaultSort={stage === 'scheduled' ? { key: 'date', direction: 'asc' } : { key: 'filed', direction: 'desc' }}
              empty={
                waitingUpcoming
                  ? 'Loading the IPO pipeline…'
                  : stage === 'scheduled'
                    ? `Nothing on the calendar through ${upcoming ? ipoShortDate(upcoming.endDate) : 'year end'}`
                    : 'No filings at this stage'
              }
            />
          </section>
        </div>
      </div>
    </div>
  )
}
