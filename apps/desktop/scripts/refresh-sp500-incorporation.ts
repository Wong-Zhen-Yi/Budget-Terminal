import { rename, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { fetchSecIncorporation } from '../electron/services/secEdgar.js'
import { CONSTITUENTS_URL, parseConstituents } from '../electron/services/sp500Constituents.js'
import { groupSp500Companies, secJurisdiction } from '../electron/services/sp500Incorporation.js'

const response = await fetch(CONSTITUENTS_URL, {
  headers: { 'User-Agent': 'BudgetTerminal/2.0' },
  signal: AbortSignal.timeout(20_000),
})
if (!response.ok) throw new Error(`Constituent list HTTP ${response.status}`)
const companies = groupSp500Companies(parseConstituents(await response.text()))
if (companies.length < 490 || companies.some(company => !company.cik)) throw new Error('Incomplete constituent roster.')

const asOf = new Date().toISOString().slice(0, 10)
const failed: string[] = []
for (let start = 0; start < companies.length; start += 8) {
  await Promise.all(companies.slice(start, start + 8).map(async company => {
    if (!company.cik) return
    try {
      const report = await fetchSecIncorporation(company.cik)
      if (!report?.sourceUrl.startsWith('https://www.sec.gov/Archives/')) throw new Error('No tagged filing cover page')
      company.jurisdiction = secJurisdiction(report.name, report.sourceUrl)
    } catch (error) {
      failed.push(company.symbols.join('/'))
      console.error(`${company.symbols.join('/')}: ${String(error)}`)
    }
  }))
}
if (failed.length) throw new Error(`Could not verify ${failed.length} companies. The existing snapshot is intact.`)

const output = fileURLToPath(new URL('../electron/services/data/sp500-incorporation.json', import.meta.url))
const temporary = `${output}.${process.pid}.tmp`
const rows = companies.map(company => `    ${JSON.stringify(company)}`).join(',\n')
try {
  await writeFile(temporary, `{\n  "asOf": "${asOf}",\n  "companies": [\n${rows}\n  ]\n}\n`)
  await rename(temporary, output)
} finally {
  await rm(temporary, { force: true })
}
console.log(`Updated the incorporation baseline for ${companies.length} companies (${asOf}).`)
