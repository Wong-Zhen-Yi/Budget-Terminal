import type { Sp500Constituent, Sp500IncorporatedCompany, Sp500Incorporation, Sp500Jurisdiction } from '../shared/sp500.js'
import { US_STATES, usStateName } from '../shared/usStates.js'
import { cache } from './cache.js'
import { fetchSecIncorporation } from './secEdgar.js'
import { loadConstituents } from './sp500Constituents.js'
import snapshot from './data/sp500-incorporation.json'

export const INCORPORATION_SOURCE = 'https://www.sec.gov/search-filings/edgar-application-programming-interfaces'
const JURISDICTION_TTL = 30 * 24 * 60 * 60_000
const baseline: Sp500IncorporatedCompany[] = snapshot.companies
const baselineByCik = new Map(baseline.map(company => [company.cik, company]))
const codesByName = new Map(Object.entries(US_STATES).map(([code, name]) => [name.toUpperCase(), code]))

export function groupSp500Companies(rows: Sp500Constituent[]): Sp500IncorporatedCompany[] {
  const companies = new Map<string, Sp500IncorporatedCompany>()
  for (const row of [...rows].sort((a, b) => a.symbol.localeCompare(b.symbol))) {
    const rawCik = row.cik.trim()
    const cik = /^\d{1,10}$/.test(rawCik) && Number(rawCik) > 0 ? rawCik.padStart(10, '0') : null
    const id = cik ?? row.symbol
    const company = companies.get(id)
    if (company) {
      company.symbols.push(row.symbol)
    } else {
      companies.set(id, { cik, name: row.security.replace(/\s*\(Class [^)]+\)$/i, ''), symbols: [row.symbol], jurisdiction: null })
    }
  }
  return [...companies.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export function secJurisdiction(name: string, sourceUrl: string): Sp500Jurisdiction {
  const key = name.toUpperCase().replace(/^(STATE|COMMONWEALTH) OF /, '')
  const state = usStateName(key) ? key : codesByName.get(key) ?? null
  return { name: (state && usStateName(state)) || name, state, sourceUrl }
}

async function loadJurisdiction(cik: string, force: boolean) {
  return cache.resolveWithStaleFallback(`sp500:incorporation:${cik}`, JURISDICTION_TTL, async () => {
    const reported = await fetchSecIncorporation(cik)
    if (!reported) throw new Error('No incorporation jurisdiction in the SEC submission record.')
    return secJurisdiction(reported.name, reported.sourceUrl)
  }, { force })
}

export async function loadSp500Incorporation(force: boolean): Promise<{ data: Sp500Incorporation; warnings: string[] }> {
  const warnings: string[] = []
  let membershipAsOf = snapshot.asOf
  let companies = baseline
  try {
    const membership = await loadConstituents(force)
    if (membership.stale && membership.value.asOf < snapshot.asOf) {
      warnings.push('Index membership refresh failed; using the newer constituent list bundled with the SEC snapshot.')
    } else {
      membershipAsOf = membership.value.asOf
      companies = groupSp500Companies(membership.value.rows)
      if (membership.stale) warnings.push('Index membership refresh failed; using cached constituents.')
    }
  } catch {
    warnings.push('Index membership unavailable; using the constituent list bundled with the SEC snapshot.')
  }

  // The bundled EDGAR snapshot covers the baseline roster. Look up new members
  // through the shared SEC gate, using the compact jurisdiction cache on subsequent loads.
  companies = companies.map(company => ({
    ...company,
    jurisdiction: baselineByCik.get(company.cik)?.jurisdiction ?? company.jurisdiction,
  }))
  const missing = companies.filter((company): company is Sp500IncorporatedCompany & { cik: string } =>
    Boolean(company.cik && !company.jurisdiction))
  for (let i = 0; i < missing.length; i += 4) {
    await Promise.all(missing.slice(i, i + 4).map(async company => {
      try {
        const jurisdiction = await loadJurisdiction(company.cik, force)
        company.jurisdiction = jurisdiction.value
        if (jurisdiction.stale) warnings.push(`SEC jurisdiction refresh failed for ${company.symbols.join(', ')}.`)
      } catch {
        // Keep the member in the directory with an unknown jurisdiction.
      }
    }))
  }
  const unknown = companies.filter(company => !company.jurisdiction).length
  if (unknown) warnings.push(`Incorporation jurisdiction unavailable for ${unknown} of ${companies.length} companies.`)
  return { data: { companies, membershipAsOf, baselineAsOf: snapshot.asOf }, warnings }
}
