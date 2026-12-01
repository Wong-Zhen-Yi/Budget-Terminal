import { useEffect, useMemo, useRef, useState } from 'react'
import type { Sp500Incorporation, Sp500IncorporatedCompany } from '@shared/sp500'
import { US_STATES } from '@shared/usStates'
import { Button } from '@/components/ui/Button'
import { companyKey, stateCodes, UsCompanyMap } from './UsCompanyMap'
import './IncorporationMap.css'

function jurisdictionKey(company: Sp500IncorporatedCompany): string {
  return company.jurisdiction?.state ?? (company.jurisdiction ? 'other' : 'unknown')
}

export function IncorporationMap({ data, source }: { data?: Sp500Incorporation; source?: string }) {
  const [selection, select] = useState({ state: '', company: '' })
  const { state, company: highlighted } = selection
  const [search, setSearch] = useState('')
  const activeRow = useRef<HTMLLIElement>(null)
  const needle = search.trim().toLowerCase()
  const matching = useMemo(() => (data?.companies ?? []).filter(company =>
    !needle || [company.name, ...company.symbols, company.jurisdiction?.name].some(value => value?.toLowerCase().includes(needle))),
  [data, needle])
  const groups = useMemo(() => {
    const buckets = new Map<string, Sp500IncorporatedCompany[]>()
    for (const company of matching) {
      const key = jurisdictionKey(company)
      const bucket = buckets.get(key)
      if (bucket) bucket.push(company)
      else buckets.set(key, [company])
    }
    return buckets
  }, [matching])
  const mapped = data?.companies.filter(company => company.jurisdiction?.state).length ?? 0
  const other = groups.get('other')?.length ?? 0
  const unknown = groups.get('unknown')?.length ?? 0
  const delaware = groups.get('DE')?.length ?? 0
  const displayed = state ? groups.get(state) ?? [] : matching
  const selectJurisdiction = (state: string, company = '') => select({ state, company })
  useEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])

  return <section className="sp-incorporation" aria-label="S&P 500 incorporation">
    <div className="sp-incorporation-map">
      <header className="sp-incorporation-heading">
        <div>
          <h1>S&amp;P 500 Incorporation Map</h1>
          {data && <p>{mapped} U.S. incorporations · {data.companies.length} companies</p>}
        </div>
        {data && <Button variant="toggle" active={state === 'DE'}
          onClick={() => selectJurisdiction(state === 'DE' ? '' : 'DE')}>Delaware {delaware}</Button>}
      </header>
      <UsCompanyMap companies={groups} selection={selection} onSelect={selectJurisdiction} />
      <footer className="sp-incorporation-map-footer">
        <p id="incorporation-map-key"><i aria-hidden="true" /> One dot per company, placed inside its state of incorporation. Circles count crowded states until you zoom in far enough to separate their dots.</p>
        <div className="sp-incorporation-source">
          {source && data && <><a href={source} target="_blank" rel="noreferrer">SEC EDGAR</a> · Baseline {data.baselineAsOf} · </>}
          <a href="https://www.usgs.gov/the-national-map-data-delivery" target="_blank" rel="noreferrer">Map services and data available from U.S. Geological Survey, National Geospatial Program</a>
        </div>
      </footer>
    </div>
    <aside className="sp-incorporation-directory">
      <header>
        <div className="sp-incorporation-directory-title">
          <h2>Company directory</h2>
          <span className="num" aria-live="polite">{displayed.length} shown</span>
        </div>
        <label>
          <span>Jurisdiction</span>
          <select value={state} onChange={event => selectJurisdiction(event.target.value)}>
            <option value="">All jurisdictions</option>
            <option value="other">Other jurisdictions ({other})</option>
            <option value="unknown">Unknown jurisdiction ({unknown})</option>
            {stateCodes.map(code => <option key={code} value={code}>{US_STATES[code]} ({groups.get(code)?.length ?? 0})</option>)}
          </select>
        </label>
        <label>
          <span>Search companies</span>
          <input type="search" placeholder="Company name or ticker" value={search} onChange={event => {
            setSearch(event.target.value)
            if (highlighted) selectJurisdiction(state)
          }} />
        </label>
      </header>
      <div className="sp-incorporation-list" role="region" aria-label="Filtered companies" tabIndex={0}>
        <ul>
          {displayed.map(company => {
            const key = companyKey(company)
            const state = company.jurisdiction?.state
            return <li key={key} ref={highlighted === key ? activeRow : undefined} data-selected={highlighted === key || undefined}>
              <div>
                {state ? <button type="button" aria-label={`Show ${company.name} on map`}
                  onClick={() => selectJurisdiction(state, key)}>{company.name}</button> : <strong>{company.name}</strong>}
                <span className="num">{company.symbols.join(' · ')}</span>
              </div>
              {company.jurisdiction
                ? <a href={company.jurisdiction.sourceUrl} target="_blank" rel="noreferrer" aria-label={`${company.jurisdiction.name} · SEC source for ${company.name}`}>{company.jurisdiction.name}</a>
                : <span>Unknown</span>}
            </li>
          })}
        </ul>
        {!displayed.length && <p>{!data ? 'Incorporation data is unavailable.'
          : needle ? 'No companies match this search.' : 'No companies in this jurisdiction.'}</p>}
      </div>
    </aside>
  </section>
}
