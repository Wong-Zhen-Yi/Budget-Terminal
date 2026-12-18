import { useState } from 'react'
import type { PositionRow } from '@shared/portfolioMath'
import { useCommand } from '@/stores/commands'
import { exposureReport } from '@shared/exposure'
import { currency, percent, plainPercent, signedCurrency } from '@/lib/format'
import { PrivateNumber } from '@/components/ui/NumberPrivacy'

export function Exposure({ rows, onNavigate }: {
  rows: PositionRow[]
  onNavigate?: (page: string, symbol?: string) => void
}) {
  const [view, setView] = useState('Contribution')
  const [shock, setShock] = useState(-10)
  const { positions, missing, groups, value, gain, growth, topThree } = exposureReport(rows)
  const partial = missing.length > 0
  const maxGain = Math.max(1, ...positions.map(row => Math.abs(row.gain)))
  const ranked = view === 'Contribution' ? [...positions].sort((a, b) => b.gain - a.gain) : positions
  return <section aria-label="Performance and exposure" className="min-h-0 flex-1 overflow-auto bg-surface p-3 text-2xs">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <h2 className="font-semibold uppercase tracking-wide">Performance & exposure</h2>
      <span className={partial ? 'text-warn' : 'text-text-muted'}>{positions.length}/{positions.length + missing.length} priced</span>
    </div>
    {partial && <p className="mt-2 break-words text-warn">Partial amounts · Missing USD prices for {missing.join(', ')}</p>}
    <div className="my-3 grid gap-px bg-border [grid-template-columns:repeat(auto-fit,minmax(min(100%,135px),1fr))]">
      {[[partial ? 'Priced value' : 'Market value', currency(value)], ['Unrealized P&L', signedCurrency(gain)],
        ['Return on cost', percent(growth)], ['Top 3 weight', plainPercent(topThree)]].map(([label, amount]) =>
        <div key={label} className="bg-surface-raised p-2">
          <div className="text-text-muted">{label}</div>
          <strong className="num break-all text-sm"><PrivateNumber>{amount}</PrivateNumber></strong>
        </div>)}
    </div>
    <div className="mb-2 flex flex-wrap gap-1">
      {['Contribution', 'Holdings', 'Sectors'].map(name => <button key={name} type="button"
        aria-pressed={view === name} className="rounded px-2 py-1 hover:bg-surface-hover aria-pressed:bg-accent-dim"
        onClick={() => setView(name)}>{name}</button>)}
    </div>
    {!positions.length ? <p className="py-4 text-text-muted">Include a holding with a USD price to see exposure.</p> :
      view === 'Sectors' ? <>
        <label className="flex flex-wrap items-center gap-2 py-2">Sector move
          <input type="range" min="-50" max="50" step="5" value={shock} onChange={event => setShock(Number(event.target.value))} />
          <output>{percent(shock, 0)}</output>
        </label>
        <p className="text-text-muted">Estimated P&L if only the named group moves. Uses heatmap groups. Fund constituents are excluded.</p>
        {groups.map(group => <div key={group.name} className="border-b border-border py-3">
          <div className="flex flex-wrap justify-between gap-2">
            <strong>{group.name}</strong>
            <span>{plainPercent(group.weight)}</span>
            <span className="num ml-auto"><PrivateNumber>{currency(group.amount)} · {signedCurrency(group.amount * shock / 100)}</PrivateNumber></span>
          </div>
          <div className="mt-1 text-text-muted">{positions.filter(row => row.sector === group.name).map(row => row.ticker).join(' · ')}</div>
          {group.weight !== null && <div className="mt-2 h-1 bg-surface-hover"><div className="h-full bg-accent" style={{ width: group.weight + '%' }} /></div>}
        </div>)}
      </> : <>
        <p className="mb-1 text-text-muted">{view === 'Contribution' ? 'Contribution in percentage points of total cost.' : 'Largest positions first.'} Select a ticker for fundamentals.</p>
        {ranked.map(row => <div key={row.ticker} className="flex flex-wrap items-center gap-x-3 border-b border-border py-2">
          <button className="font-semibold hover:underline" onClick={() => onNavigate?.('fundamentals', row.ticker)}>{row.ticker}</button>
          <span className="min-w-0 truncate text-text-muted">{row.sector}</span>
          <button className="text-text-muted hover:text-text hover:underline" aria-label={'Journal for ' + row.ticker}
            onClick={() => {
              useCommand.setState({ pending: { id: 'articles', action: 'journal', symbol: row.ticker, label: 'Journal', implemented: true } })
              onNavigate?.('articles', row.ticker)
            }}>Journal</button>
          <div className="num ml-auto flex flex-wrap gap-x-3">
            {view === 'Contribution' ? <>
              <span className={row.gain < 0 ? 'text-down' : row.gain > 0 ? 'text-up' : ''}><PrivateNumber>{signedCurrency(row.gain)}</PrivateNumber></span>
              <span>{row.contribution === null ? '—' : row.contribution.toFixed(2) + ' pp'}</span>
            </> : <><PrivateNumber>{currency(row.amount)}</PrivateNumber><span>{plainPercent(row.weight)}</span></>}
          </div>
          <div aria-hidden className="mt-2 h-1 w-full bg-surface-hover">
            {view === 'Contribution' ? <div className={row.gain < 0 ? 'h-full bg-down' : 'h-full bg-up'}
              style={{ width: Math.abs(row.gain) / maxGain * 100 + '%' }} /> :
              row.weight !== null && <div className="h-full bg-accent" style={{ width: row.weight + '%' }} />}
          </div>
        </div>)}
      </>}
    <p className="mt-3 text-text-muted">Included long positions in USD. Excludes cash, margin, options, dividends and realized trades. Return uses current cost basis.</p>
  </section>
}
