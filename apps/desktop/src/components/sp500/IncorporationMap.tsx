import { useMemo, useState } from 'react'
import type { Sp500Incorporation, Sp500IncorporatedCompany } from '@shared/sp500'
import { US_STATES } from '@shared/usStates'
import { US_STATE_BOUNDARIES } from '@/assets/us-state-boundaries'
import { Button } from '@/components/ui/Button'
import './IncorporationMap.css'

const states = (Object.keys(US_STATES) as Array<keyof typeof US_STATES>).sort((a, b) => US_STATES[a].localeCompare(US_STATES[b]))
const levels = ['0', '1–4', '5–9', '10–24', '25+']
const companyCount = (count: number) => `${count} ${count === 1 ? 'company' : 'companies'}`

function density(count: number): number {
  if (count >= 25) return 4
  if (count >= 10) return 3
  if (count >= 5) return 2
  return count > 0 ? 1 : 0
}

function jurisdictionKey(company: Sp500IncorporatedCompany): string {
  return company.jurisdiction?.state ?? (company.jurisdiction ? 'other' : 'unknown')
}

export function IncorporationMap({ data, source }: { data?: Sp500Incorporation; source?: string }) {
  const [selection, select] = useState('')
  const [search, setSearch] = useState('')
  const groups = useMemo(() => {
    const buckets = new Map<string, Sp500IncorporatedCompany[]>()
    for (const company of data?.companies ?? []) {
      const key = jurisdictionKey(company)
      const bucket = buckets.get(key)
      if (bucket) bucket.push(company)
      else buckets.set(key, [company])
    }
    return buckets
  }, [data])
  const total = data?.companies.length ?? 0
  const other = groups.get('other')?.length ?? 0
  const unknown = groups.get('unknown')?.length ?? 0
  const delaware = groups.get('DE')?.length ?? 0
  const candidates = selection ? groups.get(selection) ?? [] : data?.companies ?? []
  const needle = search.trim().toLowerCase()
  const displayed = needle ? candidates.filter(company =>
    [company.name, ...company.symbols, company.jurisdiction?.name].some(value => value?.toLowerCase().includes(needle))) : candidates
  const selectState = (state: string) => select(current => current === state ? '' : state)

  return <section className="sp-incorporation" aria-label="S&P 500 incorporation">
    <div className="sp-incorporation-map">
      <header className="sp-incorporation-heading">
        <div>
          <h2>Where S&amp;P 500 companies are incorporated</h2>
          <p>Legal jurisdictions reported to the SEC</p>
        </div>
        {data && <button type="button" className="sp-incorporation-delaware" aria-pressed={selection === 'DE'} onClick={() => selectState('DE')}>
          <span className="num">{delaware}</span>
          <span>Delaware<br /><small>{total ? (100 * delaware / total).toFixed(1) : '0'}% of companies</small></span>
        </button>}
      </header>
      <div className="sp-incorporation-plot">
        {data ? <svg viewBox="-66 0 1036 620" role="group" aria-label="US map by number of S&P 500 companies incorporated in each state">
          {states.map(code => {
            const name = US_STATES[code]
            const count = groups.get(code)?.length ?? 0
            const { path, label } = US_STATE_BOUNDARIES[code]
            return <g key={code} className="sp-incorporation-state" data-density={density(count)}
              role="button" tabIndex={0} aria-label={`${name}, ${companyCount(count)}`}
              aria-pressed={selection === code} onClick={() => selectState(code)} onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  selectState(code)
                }
              }}>
              <title>{name} · {companyCount(count)}</title>
              <path d={path} fillRule="evenodd" />
              {label && <text x={label[0]} y={label[1]} aria-hidden="true">{code}</text>}
              {code === 'DE' && <g className="sp-incorporation-callout" aria-hidden="true">
                <line x1="857" y1="255" x2="897" y2="255" />
                <rect x="897" y="242" width="36" height="26" />
                <text x="915" y="255">DE</text>
              </g>}
            </g>
          })}
        </svg> : <p className="p-4 text-sm text-text-muted">Incorporation data is unavailable.</p>}
      </div>
      <footer className="sp-incorporation-map-footer">
        <div className="sp-incorporation-legend" aria-label="Map legend">
          <span>Companies per state</span>
          {levels.map((label, index) => <span key={label}><i data-density={index} />{label}</span>)}
        </div>
        {data && <div className="sp-incorporation-source">
          {source ? <a href={source} target="_blank" rel="noreferrer">SEC EDGAR</a> : 'SEC EDGAR'} · Incorporation baseline {data.baselineAsOf}
        </div>}
      </footer>
    </div>
    <div className="sp-incorporation-directory">
      <header>
        <div className="sp-incorporation-directory-title">
          <h2>Company directory</h2>
          {data && <span className="num">{total} companies</span>}
        </div>
        <label>
          <span className="sr-only">Jurisdiction</span>
          <select value={selection} onChange={event => select(event.target.value)}>
            <option value="">All jurisdictions</option>
            {other > 0 && <option value="other">Other jurisdictions ({other})</option>}
            {unknown > 0 && <option value="unknown">Unknown jurisdiction ({unknown})</option>}
            {states.map(code => <option key={code} value={code}>{US_STATES[code]} ({groups.get(code)?.length ?? 0})</option>)}
          </select>
        </label>
        <label>
          <span className="sr-only">Search companies</span>
          <input type="search" placeholder="Search by company or ticker" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        {data && <div className="sp-incorporation-directory-filters">
          {other > 0 && <Button variant="toggle" active={selection === 'other'} onClick={() => selectState('other')}>Other jurisdictions {other}</Button>}
          {unknown > 0 && <Button variant="toggle" active={selection === 'unknown'} onClick={() => selectState('unknown')}>Unknown {unknown}</Button>}
          <span className="num" aria-live="polite">{displayed.length} shown</span>
        </div>}
      </header>
      <div className="sp-incorporation-list" role="region" aria-label="Filtered companies" tabIndex={0}>
        <ul>
          {displayed.map(company => <li key={company.cik ?? company.symbols[0]}>
            <div>
              <strong>{company.name}</strong>
              <span className="num">{company.symbols.join(' · ')}</span>
            </div>
            {company.jurisdiction
              ? <a href={company.jurisdiction.sourceUrl} target="_blank" rel="noreferrer" title={`SEC source for ${company.name}`}>{company.jurisdiction.name}</a>
              : <span>Unknown</span>}
          </li>)}
        </ul>
        {data && !displayed.length && <p>{needle ? 'No companies match this search.' : 'No companies in this jurisdiction.'}</p>}
      </div>
    </div>
  </section>
}
