import { mkdtemp, rm } from 'node:fs/promises'
import { rejects } from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  cacheStatusText,
  completedIpoStatus,
  completedWindow,
  dedupeCompleted,
  dedupeUpcoming,
  formatCacheAge,
  formatIpoDate,
  formatIpoPrice,
  formatIpoPriceRange,
  formatIpoQuantity,
  ipoNumericSortValue,
  ipoPercentSortValue,
  normalizeCompletedRows,
  normalizeUpcomingRows,
  parseIpoDate,
  upcomingEndDate,
  upcomingIpoStatus,
  cleanText,
  todayIso,
  IPO_UPCOMING_SOURCE_URL,
  IPO_FILINGS_SOURCE_URL,
  IPO_FILINGS_SOURCE_NAME,
  IPO_NASDAQ_SOURCE_NAME,
  IPO_YAHOO_SOURCE_NAME,
  upcomingIpoClipboard,
  isSpacIpo,
  matchesIpoDealType,
  ipoPriceBand,
  ipoShareCount,
  ipoImpliedRaise,
  ipoReturnValue,
  ipoReturnBin,
  ipoClassSummary,
  ipoPipelineStage,
  ipoDaysBetween,
  ipoWeekStart,
  ipoFilingsByWeek,
  formatIpoAmount,
  formatIpoReturn,
} from '../electron/shared/ipo.js'
import type { CompletedIpoRow, UpcomingIpoRow } from '../electron/shared/contract.js'
import {
  parseCompletedHtml, parseUpcomingHtml, parseIpoFilingsHtml, parseNasdaqUpcoming,
  liveUpcoming, getUpcomingIpos, clearIpoCache,
} from '../electron/services/ipo.js'

/**
 * The IPO page's verification story, standing in for
 * `scripts/test_ipo_calendar_cache.py`.
 *
 * `--offline` runs the pure checks alone: every date format, both calendar windows, both
 * dedupe orderings, the cache normalisation and the two sort keys, plus a parse of each
 * StockAnalysis table shape from a fixture. The live run scrapes both pages into a
 * throwaway cache directory and prints the tables for a side-by-side read against the
 * PySide6 page, then repeats the load to prove the disk cache made the second one free.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`)
  }
}

/* ------------------------------------------------------------------ fixtures */

/** The upcoming calendar's shape: nine columns, `Company Name`, `Shares Offered`. */
const UPCOMING_HTML = `
<html><body>
<table>
  <thead><tr>
    <th>IPO Date</th><th>Symbol</th><th>Company Name</th><th>Exchange</th>
    <th>Price Range</th><th>Shares Offered</th><th>Deal Size</th><th>Market Cap</th><th>Revenue</th>
  </tr></thead>
  <tbody>
    <tr>
      <td>Mar 14, 2099</td><td>abcd</td><td>Alpha&nbsp;Beta  Corp</td><td>NASDAQ</td>
      <td>$10.00 - $12.00</td><td>5,000,000</td><td>$60.00M</td><td>$1.20B</td><td>$310.00M</td>
    </tr>
    <tr>
      <td>Feb 03, 2099</td><td>EFGH</td><td>Gamma Holdings</td><td>NYSE</td>
      <td>$18.00</td><td>-</td><td></td><td>$4.00B</td><td>-</td>
    </tr>
    <tr>
      <td></td><td>NODATE</td><td>Dropped, no date</td><td>NYSE</td>
      <td>-</td><td>-</td><td>-</td><td>-</td><td>-</td>
    </tr>
  </tbody>
</table>
<table><thead><tr><th>Unrelated</th></tr></thead><tbody><tr><td>ignored</td></tr></tbody></table>
</body></html>
`

/** The completed page: six columns, and the `IPO Price` header that identifies it. */
const COMPLETED_HTML = `
<html><body>
<table>
  <thead><tr>
    <th>IPO Date</th><th>Symbol</th><th>Company Name</th>
    <th>IPO Price</th><th>Current</th><th>Return</th>
  </tr></thead>
  <tbody>
    <tr><td>Jan 12, 2099</td><td>aaa</td><td>Delta Inc</td><td>$20.00</td><td>$28.40</td><td>42.00%</td></tr>
    <tr><td>Mar 02, 2099</td><td>BBB</td><td>Epsilon Ltd</td><td>$15.00</td><td>$13.14</td><td>-12.40%</td></tr>
  </tbody>
</table>
</body></html>
`

const FILINGS_HTML = `
<table><thead><tr><th>Filing Date</th><th>Symbol</th><th>Company Name</th><th>Price Range</th><th>Shares Offered</th></tr></thead>
<tbody>
<tr><td>Mar 10, 2099</td><td>wait</td><td>Waiting Company</td><td>$10.00</td><td>2,000,000</td></tr>
<tr><td>Mar 12, 2099</td><td>NEW</td><td>Newest Filing</td><td>-</td><td>-</td></tr>
<tr><td>Mar 12, 2099</td><td>NEW</td><td>Newest Filing</td><td>-</td><td>-</td></tr>
<tr><td>Mar 20, 2099</td><td>FUTURE</td><td>Invalid Future Filing</td><td>-</td><td>-</td></tr>
<tr><td></td><td>INVALID</td><td>No Filing Date</td><td>-</td><td>-</td></tr>
</tbody></table>`

const EMPTY_CALENDAR_HTML = '<h1>IPO Calendar</h1><p>There are no IPOs scheduled for next week.</p>'
const NASDAQ_FIXTURE = {
  status: { rCode: 200 },
  data: {
    upcoming: { upcomingTable: { rows: [{ expectedPriceDate: '03/18/2099', proposedTickerSymbol: 'NEXT', companyName: 'Next Listing', proposedExchange: 'NYSE' }] } },
    filed: { rows: [{ filedDate: '03/12/2099', proposedTickerSymbol: 'WAIT', companyName: 'Waiting Company' }] },
  },
}

/* -------------------------------------------------------------------- checks */

function checkDates(): void {
  equal(parseIpoDate('2026-03-14'), '2026-03-14', 'ISO')
  equal(parseIpoDate('2026-03-14T09:30:00'), '2026-03-14', 'ISO with a time behind it')
  equal(parseIpoDate('Mar 14, 2026'), '2026-03-14', '%b %d, %Y')
  equal(parseIpoDate('March 14, 2026'), '2026-03-14', '%B %d, %Y')
  equal(parseIpoDate('Mar 4, 2026'), '2026-03-04', 'an unpadded day, which strptime accepts')
  equal(parseIpoDate('03/14/2026'), '2026-03-14', '%m/%d/%Y')
  equal(parseIpoDate('03/14/26'), '2026-03-14', '%m/%d/%y maps 00-68 to the 2000s')
  equal(parseIpoDate('03/14/95'), '1995-03-14', '%m/%d/%y maps 69-99 to the 1900s')
  equal(parseIpoDate('2026-02-30'), null, 'an impossible day is rejected, as strptime does')
  equal(parseIpoDate('Smarch 14, 2026'), null, 'an unknown month name is rejected')
  equal(parseIpoDate(''), null, 'a blank date drops the row')
  equal(parseIpoDate(null), null, 'a missing date drops the row')

  equal(formatIpoDate('2026-03-04'), 'Mar 04, 2026', "%b %d, %Y zero-pads the day")
  equal(formatIpoDate('not a date'), '', 'an unparseable ISO string formats to nothing')

  equal(cleanText('Alpha Beta  Corp'), 'Alpha Beta Corp', 'NBSP and runs of whitespace collapse')

  equal(upcomingEndDate('2026-03-14'), '2026-12-31', 'the window always ends on 31 December')
  const current = completedWindow(2026, '2026-03-14')
  equal(current.start, '2026-01-01', 'the completed window opens on 1 January')
  equal(current.end, '2026-03-14', 'the current year runs only to today')
  equal(completedWindow(2025, '2026-03-14').end, '2025-12-31', 'an earlier year runs to its own end')
}

function checkWindowsAndDedupe(): void {
  const today = '2026-03-14'
  const raw = [
    // Exactly today and exactly the last day of the year both survive.
    { date: '2026-03-14', symbol: 'onday', company: 'On Today' },
    { date: '2026-12-31', symbol: 'EOY', company: 'Year End' },
    // A day either side of the window does not.
    { date: '2026-03-13', symbol: 'PAST', company: 'Yesterday' },
    { date: '2027-01-01', symbol: 'NEXT', company: 'Next Year' },
    // A duplicate on the same date, symbol and company, differing only in case.
    { date: '2026-12-31', symbol: 'eoy', company: 'YEAR END', exchange: 'NYSE' },
  ]
  const rows = normalizeUpcomingRows(raw, today)
  equal(rows.length, 2, 'the window drops the past and the next year, and the dedupe drops the twin')
  equal(rows[0].date, '2026-03-14', 'upcoming rows come back oldest first')
  equal(rows[0].symbol, 'ONDAY', 'the symbol is uppercased')
  equal(rows[1].revenue, '--', 'a missing optional field is the literal em-dash pair')
  // The survivor of a duplicate pair is whichever sorts first, and the sort runs on the
  // company as scraped: 'YEAR END' precedes 'Year End' because upper case sorts first.
  equal(rows[1].exchange, 'NYSE', 'the twin that sorts first is the one kept')
  equal(rows[1].dateDisplay, 'Dec 31, 2026', 'a cached row with no display date gets one')

  const completed = normalizeCompletedRows(
    [
      { date: '2026-01-12', symbol: 'AAA', company: 'Delta', ipoPrice: '$20.00' },
      { date: '2026-03-02', symbol: 'BBB', company: 'Epsilon' },
      { date: '2025-12-31', symbol: 'OLD', company: 'Last Year' },
      { date: '2026-03-15', symbol: 'AHEAD', company: 'Tomorrow' },
    ],
    2026,
    today,
  )
  equal(completed.length, 2, 'the completed window excludes both other years and the future')
  equal(completed[0].date, '2026-03-02', 'completed rows come back newest first')
  equal(completed[1].currentPrice, '--', 'a completed row with no quote reads as the em-dash pair')

  equal(normalizeUpcomingRows('not an array', today).length, 0, 'a corrupt cache reads as empty')
  equal(normalizeUpcomingRows([null, 3, 'x'], today).length, 0, 'non-object cache entries are skipped')

  // The orderings are each other's reverse, which is what puts the next listing at the
  // top of one table and the most recent one at the top of the other.
  const identity = [
    { date: '2026-01-01', symbol: 'A', company: 'A' },
    { date: '2026-06-01', symbol: 'B', company: 'B' },
  ]
  equal(dedupeUpcoming(identity as never)[0].date, '2026-01-01', 'upcoming sorts ascending')
  equal(dedupeCompleted(identity as never)[0].date, '2026-06-01', 'completed sorts descending')
}

/** The Yahoo fallback's formatters; the StockAnalysis scrape needs none of them. */
function checkYahooFormatters(): void {
  equal(formatIpoPrice(18), '$18.00', 'a price always carries two decimals')
  equal(formatIpoPrice(1234.5), '$1,234.50', 'a price carries thousands separators')
  equal(formatIpoPrice(0), '--', 'a zero price is missing, not free')
  equal(formatIpoPrice(null), '--', 'an absent price prints the em-dash pair')

  equal(formatIpoPriceRange(10, 12), '$10.00 - $12.00', 'a band prints both ends')
  equal(formatIpoPriceRange(10, null), '$10.00', 'a band with no top prints the bottom')
  equal(formatIpoPriceRange(null, 12), '$12.00', 'a band with no bottom prints the top')
  equal(
    formatIpoPriceRange(10, 10.004),
    '$10.00',
    'ends within half a cent collapse to one price, as a fixed-price deal should',
  )
  equal(formatIpoPriceRange(null, null), '--', 'an empty band prints the em-dash pair')

  equal(formatIpoQuantity(5_000_000), '5,000,000', 'a share count carries separators and no decimals')
  equal(formatIpoQuantity(null), '--', 'an absent share count prints the em-dash pair')
}

function checkSortKeys(): void {
  equal(ipoNumericSortValue('$1.20B'), 1_200_000_000, 'a B suffix multiplies by a billion')
  equal(ipoNumericSortValue('$60.00M'), 60_000_000, 'an M suffix multiplies by a million')
  equal(ipoNumericSortValue('5,000K'), 5_000_000, 'a K suffix multiplies by a thousand, commas ignored')
  equal(ipoNumericSortValue('5,000,000'), 5_000_000, 'a plain share count reads as itself')
  equal(ipoNumericSortValue('$10.00 - $12.00'), 12, 'a price range sorts on its upper bound')
  equal(
    ipoNumericSortValue('$1.2B - $2.4B'),
    2_400_000_000,
    'the suffix is stripped before the range split, so the upper bound keeps its scale',
  )
  equal(ipoNumericSortValue('--'), Number.NEGATIVE_INFINITY, 'a missing value sorts to the bottom')
  equal(ipoNumericSortValue('-'), Number.NEGATIVE_INFINITY, 'a bare dash sorts to the bottom')
  equal(ipoNumericSortValue(''), Number.NEGATIVE_INFINITY, 'an empty cell sorts to the bottom')
  equal(ipoNumericSortValue('n/a'), Number.NEGATIVE_INFINITY, 'unparseable text sorts to the bottom')

  equal(ipoPercentSortValue('42.00%'), 42, 'a percentage reads as its number')
  equal(ipoPercentSortValue('-12.40%'), -12.4, 'the percent key keeps a negative sign')
  equal(ipoPercentSortValue('--'), Number.NEGATIVE_INFINITY, 'a missing return sorts to the bottom')
}

function checkCacheText(): void {
  equal(formatCacheAge(59 * 60), '59m', 'under an hour prints whole minutes')
  equal(formatCacheAge(3.5 * 3600), '3.5h', 'under two days prints hours to one decimal')
  equal(formatCacheAge(2.1 * 24 * 3600), '2.1d', 'past two days prints days')
  equal(formatCacheAge(null), '', 'an unknown age prints nothing')
  equal(formatCacheAge(Number.NaN), '', 'a non-finite age prints nothing')

  equal(cacheStatusText(3600, 0), 'Cache fresh: 1.0h old', 'inside the TTL the cache reads fresh')
  equal(
    cacheStatusText(48 * 3600, 0),
    'Cache stale: 2.0d old',
    'past the 24h TTL the cache reads stale',
  )
  equal(
    cacheStatusText(null, 0),
    'Cache status unavailable',
    'no age and no timestamp leaves nothing to say',
  )
}

function checkStatusStrings(): void {
  const today = '2026-03-14'
  const base = { source: 'StockAnalysis IPO Calendar', fetchedAt: 0, fromCache: false, stale: false }

  equal(
    upcomingIpoStatus({ ...base, rowCount: 12 }, today).text,
    '12 upcoming IPO(s) through 2026-12-31 from StockAnalysis IPO Calendar',
    'the upcoming status names the count, the window and the source',
  )
  equal(
    upcomingIpoStatus({ ...base, rowCount: 12, fromCache: true, stale: true }, today).text,
    '12 upcoming IPO(s) through 2026-12-31 from StockAnalysis IPO Calendar; cache loaded; refresh failed, stale cache shown',
    'the cache and stale suffixes append in the reference order',
  )
  equal(
    upcomingIpoStatus({ ...base, rowCount: 0 }, today).text,
    'No upcoming IPO rows available through 2026-12-31. Dates are estimated and may change.',
    'an empty calendar replaces the line rather than appending to it',
  )
  equal(upcomingIpoStatus({ ...base, rowCount: 0 }, today).tone, 'warning', 'an empty calendar warns')

  equal(
    completedIpoStatus({ ...base, source: 'StockAnalysis Completed IPOs', rowCount: 5 }, 2026).text,
    '5 completed IPO(s) in 2026 from StockAnalysis Completed IPOs',
    'the completed status names its year',
  )
  equal(
    completedIpoStatus({ ...base, rowCount: 0 }, 2026).text,
    'No completed IPO rows available for 2026.',
    'an empty completed year has its own line',
  )
}

function checkParsers(): void {
  // The fixtures are dated in 2099 so the window can never age them out.
  const upcoming = parseUpcomingHtml(UPCOMING_HTML, '2099-01-01')
  equal(upcoming.length, 2, 'the undated row is dropped and the unrelated table is ignored')
  equal(upcoming[0].symbol, 'EFGH', 'rows come back oldest first')
  equal(upcoming[0].dealSize, '--', 'an empty cell becomes the em-dash pair')
  // A dash the page itself printed is passed through as scraped — only an *empty* cell
  // becomes the em-dash pair. Both sort to the bottom, so the distinction is cosmetic
  // and matches what the reference renders.
  equal(upcoming[0].sharesOffered, '-', 'a scraped bare dash is passed through unchanged')
  equal(upcoming[1].company, 'Alpha Beta Corp', 'the NBSP in a company name is cleaned')
  equal(upcoming[1].symbol, 'ABCD', 'a lower-case symbol is uppercased')
  equal(upcoming[1].priceRange, '$10.00 - $12.00', 'the price range is passed through as scraped')
  equal(upcoming[1].date, '2099-03-14', 'the display date is parsed to ISO for sorting')

  const completed = parseCompletedHtml(COMPLETED_HTML, 2099, '2099-12-31')
  equal(completed.length, 2, 'both completed rows survive')
  equal(completed[0].symbol, 'BBB', 'completed rows come back newest first')
  equal(completed[0].returnPct, '-12.40%', 'the return is passed through with its sign')
  equal(completed[1].ipoPrice, '$20.00', 'the IPO price is passed through as scraped')

  // Each parser must refuse the other's page: the upcoming table has no `IPO Price`
  // header, and the completed one has no `Price Range`.
  equal(
    parseCompletedHtml(UPCOMING_HTML, 2099, '2099-12-31').length,
    0,
    'the completed parser refuses a table with no IPO Price column',
  )
  equal(
    parseUpcomingHtml('<html><body><p>no tables here</p></body></html>', '2099-01-01').length,
    0,
    'a page with no table parses to nothing rather than throwing',
  )
}

async function checkFallbacksAndCache(): Promise<void> {
  const today = '2099-03-14'
  const noYahoo = async () => { throw new Error('Yahoo unavailable') }
  let yahooCalls = 0
  const primary = await liveUpcoming(today, async () => UPCOMING_HTML, async () => { yahooCalls++; return [] })
  equal(primary.rows[0].symbol, 'ABCD', 'scheduled primary rows take precedence')
  equal(yahooCalls, 0, 'healthy primary avoids Yahoo requests')

  equal(parseIpoFilingsHtml(FILINGS_HTML, today).length, 2, 'filings parser reads the current provider table shape')
  const filings = await liveUpcoming(today, async url => {
    if (url === IPO_UPCOMING_SOURCE_URL) return EMPTY_CALENDAR_HTML
    if (url === IPO_FILINGS_SOURCE_URL) return FILINGS_HTML
    throw new Error('Unexpected request')
  }, noYahoo)
  equal(filings.source, IPO_FILINGS_SOURCE_NAME, 'an empty calendar still loads pending filings')
  equal(filings.rows.length, 2, 'pending filings dedupe and reject invalid/future filing dates')
  equal(filings.rows[0].symbol, 'NEW', 'newest pending filing sorts first')
  equal(filings.rows[0].date, '', 'a filing date never becomes an IPO date')
  equal(filings.rows[0].dateDisplay, 'TBD', 'pending dates are explicitly TBD')
  equal(filings.rows[0].filingDate, '2099-03-12', 'filing dates normalize to ISO')
  equal(normalizeUpcomingRows(filings.rows, today).length, 2, 'TBD rows survive cache normalization')
  assert(upcomingIpoClipboard(filings.rows).includes('TBD\t2099-03-12'), 'export distinguishes listing and filing dates')
  assert(upcomingIpoStatus({ rowCount: 2, pendingCount: 2, source: filings.source, fetchedAt: 0, fromCache: false, stale: false }, today).text.includes('0 scheduled IPO(s)'), 'pending filings are not counted as scheduled listings')

  const nasdaq = await liveUpcoming(today, async url => {
    if (url.includes('api.nasdaq.com')) return JSON.stringify(NASDAQ_FIXTURE)
    throw new Error('HTTP 403')
  }, noYahoo)
  equal(nasdaq.source, IPO_NASDAQ_SOURCE_NAME, 'Nasdaq works when StockAnalysis is blocked')
  equal(nasdaq.rows[0].date, '2099-03-18', 'Nasdaq listing dates parse correctly')
  equal(parseNasdaqUpcoming({ ...NASDAQ_FIXTURE, data: { ...NASDAQ_FIXTURE.data, upcoming: { upcomingTable: { rows: null } } } }, today)[0].dateDisplay, 'TBD', 'Nasdaq filings remain visible without scheduled listings')

  equal(parseNasdaqUpcoming({ ...NASDAQ_FIXTURE, data: { ...NASDAQ_FIXTURE.data, upcoming: { upcomingTable: { rows: null } }, withdrawn: { rows: [{ companyName: 'Waiting Company' }] } } }, today).length, 0, 'withdrawn companies must not appear as pending Nasdaq filings')
  const yahoo = await liveUpcoming(today, async () => '<html>Challenge page, no IPO table</html>', async () => primary.rows)
  equal(yahoo.source, IPO_YAHOO_SOURCE_NAME, 'HTTP 200 challenge/unrecognised markup triggers fallback')
  await rejects(() => liveUpcoming(today, async () => '<html>No table</html>', noYahoo), /StockAnalysis calendar:.*Nasdaq:.*Yahoo:/, 'all-source failures report reasons, not an empty success')
  const empty = await liveUpcoming(today, async url => {
    if (url.includes('api.nasdaq.com')) return JSON.stringify({ ...NASDAQ_FIXTURE, data: { upcoming: { upcomingTable: { rows: null } }, filed: { rows: null } } })
    throw new Error('HTTP 403')
  }, noYahoo)
  equal(empty.rows.length, 0, 'an authoritative empty response remains valid when no filings exist')

  const temporary = await mkdtemp(join(tmpdir(), 'budget-ipo-offline-'))
  const previous = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA }
  process.env.APPDATA = temporary
  process.env.LOCALAPPDATA = temporary
  try {
    const rows = normalizeUpcomingRows([{ date: '', filingDate: todayIso(), symbol: 'WAIT', company: 'Cache Fixture' }], todayIso())
    let loads = 0
    const load = async () => { loads++; return { ...filings, rows } }
    const first = await getUpcomingIpos(false, load)
    assert(!first.payload.fromCache, 'initial startup load fetches without a manual Refresh')
    const second = await getUpcomingIpos(false, load)
    equal(loads, 1, 'fresh cache avoids a second network load')
    assert(second.payload.fromCache && second.payload.rows[0].filingDate === todayIso(), 'pending filings survive the actual disk round-trip')
    await getUpcomingIpos(true, load)
    equal(loads, 2, 'Refresh bypasses fresh disk cache')
    const failed = await getUpcomingIpos(true, async () => { throw new Error('Offline fixture') })
    assert(failed.payload.stale && failed.errors.length === 1 && failed.payload.rows.length === 1, 'refresh failures preserve rows with a visible stale warning')
    await clearIpoCache()
  } finally {
    for (const key of ['APPDATA', 'LOCALAPPDATA'] as const) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
    await rm(temporary, { recursive: true, force: true })
  }
}

/** The rebuilt page's summaries: SPAC tagging, number parsing, class stats, pipeline stages. */
function checkAnalytics(): void {
  assert(isSpacIpo('Compute AI Acquisition Corp.', '$10.00'), 'acquisition corp is a SPAC')
  assert(isSpacIpo('Spirit SPAC Europa Acquisition Corporation', '$10.00'), 'SPAC in the name')
  assert(isSpacIpo('Research Alliance Corporation V', '$10.00'), 'numbered $10.00 series is a SPAC')
  assert(!isSpacIpo('Research Alliance Corporation V', '$4.00 - $6.00'), 'a series name alone is not enough')
  assert(!isSpacIpo('Anthropic, PBC', '$83.00'), 'operating company is not a SPAC')
  assert(matchesIpoDealType('Anthropic, PBC', '$83.00', 'operating') && !matchesIpoDealType('Anthropic, PBC', '$83.00', 'spac'), 'deal type filter')

  const band = ipoPriceBand('$4.00 - $6.00')
  assert(band?.low === 4 && band.high === 6, 'price band parses both ends')
  equal(ipoPriceBand('$10.00')?.high, 10, 'fixed price is a one-point band')
  equal(ipoPriceBand('-'), null, 'a dash has no band')
  equal(ipoPriceBand('--'), null, 'a double dash has no band')
  equal(ipoShareCount('15,000,000'), 15_000_000, 'share count')
  equal(ipoShareCount('-'), null, 'missing share count stays missing')
  equal(ipoImpliedRaise({ priceRange: '$4.00 - $6.00', sharesOffered: '4,000,000' }), 20_000_000, 'implied raise uses the band midpoint')
  equal(ipoImpliedRaise({ priceRange: '-', sharesOffered: '4,000,000' }), null, 'no band, no raise')
  equal(ipoReturnValue('-30.12%'), -30.12, 'negative return')
  equal(ipoReturnValue('--'), null, 'missing return is not zero')
  equal(ipoReturnBin(-50).id, 'down-big', 'bins are lower-inclusive')
  equal(ipoReturnBin(0).id, 'up', 'break-even sits with at-or-above issue')
  equal(ipoReturnBin(250).id, 'moon', 'open-ended top bin')
  equal(formatIpoAmount(20_000_000), '$20.0M', 'amount formatting')
  equal(formatIpoReturn(-5), '−5.0%', 'return uses a real minus sign')
  equal(formatIpoReturn(null), '--', 'missing return prints as a dash')

  const priced = (date: string, symbol: string, returnPct: string): CompletedIpoRow => ({
    date, dateDisplay: date, symbol, company: `${symbol} Inc.`, ipoPrice: '$10.00', currentPrice: '$10.00', returnPct,
  })
  const summary = ipoClassSummary([
    priced('2026-01-05', 'AAA', '20%'),
    priced('2026-01-20', 'BBB', '-10%'),
    priced('2026-03-02', 'CCC', '0%'),
    priced('2026-03-09', 'DDD', '--'),
    priced('2026-03-10', 'EEE', '150%'),
  ])
  equal(summary.count, 5, 'class count includes rows without a return')
  equal(summary.withReturn, 4, 'missing returns are left out of the stats')
  equal(summary.aboveIssue, 3, 'break-even counts as at or above issue')
  equal(summary.medianReturn, 10, 'median of an even count averages the middle pair')
  equal(summary.best?.row.symbol, 'EEE', 'best performer')
  equal(summary.worst?.row.symbol, 'BBB', 'worst performer')
  const march = summary.months[2]
  assert(march.count === 3 && march.above === 2 && march.unknown === 1 && march.below === 0, 'monthly stacks')
  equal(summary.bins.reduce((sum, entry) => sum + entry.count, 0), 4, 'every readable return lands in one bin')

  const pending = (filingDate: string, priceRange: string): UpcomingIpoRow => ({
    date: '', filingDate, dateDisplay: 'TBD', symbol: 'X', company: 'X Inc.', exchange: '--', priceRange,
    sharesOffered: '--', dealSize: '--', marketCap: '--', revenue: '--',
  })
  equal(ipoPipelineStage({ ...pending('2026-11-01', '-'), date: '2026-12-10' }), 'scheduled', 'dated row is scheduled')
  equal(ipoPipelineStage(pending('2026-11-01', '$4.00 - $6.00')), 'terms', 'price band means terms are set')
  equal(ipoPipelineStage(pending('2026-11-01', '-')), 'filed', 'no band means filing only')
  equal(ipoDaysBetween('2026-11-27', '2026-12-01'), 4, 'days across a month end')
  equal(ipoWeekStart('2026-12-01'), '2026-11-30', 'weeks start on Monday')
  equal(ipoWeekStart('2026-11-29'), '2026-11-23', 'Sunday belongs to the previous week')
  const weeks = ipoFilingsByWeek([pending('2026-11-30', '-'), pending('2026-11-27', '-'), pending('2026-01-01', '-')], '2026-12-01', 4)
  equal(weeks.length, 4, 'requested number of weeks')
  equal(weeks[3].start, '2026-11-30', 'last week holds today')
  assert(weeks[3].count === 1 && weeks[2].count === 1, 'filings land in their own week')
  equal(weeks.reduce((sum, week) => sum + week.count, 0), 2, 'filings outside the window are ignored')
}

async function runOffline(): Promise<void> {
  checkDates()
  checkWindowsAndDedupe()
  checkYahooFormatters()
  checkSortKeys()
  checkCacheText()
  checkStatusStrings()
  checkParsers()
  checkAnalytics()
  await checkFallbacksAndCache()
  console.log(
    'offline checks passed: dates, windows, dedupe, Yahoo formatters, sort keys, cache text, ' +
      'status, parsers, page analytics, pending filings, source fallback and isolated disk cache',
  )
}

/* ---------------------------------------------------------------------- live */

function table(headers: string[], rows: string[][], limit: number): void {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.slice(0, limit).map((row) => row[index]?.length ?? 0)),
  )
  const line = (cells: string[]) =>
    cells.map((cell, index) => cell.padEnd(widths[index])).join('  ')
  console.log(line(headers))
  console.log(widths.map((width) => '-'.repeat(width)).join('  '))
  for (const row of rows.slice(0, limit)) console.log(line(row))
  if (rows.length > limit) console.log(`... ${rows.length - limit} more row(s)`)
}

async function runLive(year: number): Promise<void> {
  // Never write the real cache: the probe must not change what the app opens on.
  const temporary = await mkdtemp(join(tmpdir(), 'budget-terminal-ipo-'))
  const previousAppData = process.env.APPDATA
  const previousLocalAppData = process.env.LOCALAPPDATA
  process.env.APPDATA = temporary
  process.env.LOCALAPPDATA = temporary
  try {
    const { getCompletedIpos, getUpcomingIpos } = await import('../electron/services/ipo.js')

    const startedUpcoming = Date.now()
    const upcoming = await getUpcomingIpos(true)
    console.log(
      `\nUpcoming: ${upcoming.payload.rows.length} row(s) through ${upcoming.payload.endDate} ` +
        `in ${((Date.now() - startedUpcoming) / 1000).toFixed(1)}s from ${upcoming.payload.source}`,
    )
    for (const failure of upcoming.errors) console.log(`! ${failure.source}: ${failure.reason}`)
    table(
      ['IPO Date', 'Filed', 'Symbol', 'Company', 'Exchange', 'Price Range', 'Shares', 'Deal', 'Mkt Cap', 'Revenue'],
      upcoming.payload.rows.map((row) => [
        row.dateDisplay,
        row.filingDate || '--',
        row.symbol,
        row.company,
        row.exchange,
        row.priceRange,
        row.sharesOffered,
        row.dealSize,
        row.marketCap,
        row.revenue,
      ]),
      20,
    )

    const startedCompleted = Date.now()
    const completed = await getCompletedIpos(year, true)
    console.log(
      `\nCompleted ${completed.payload.year}: ${completed.payload.rows.length} row(s) ` +
        `in ${((Date.now() - startedCompleted) / 1000).toFixed(1)}s from ${completed.payload.source}`,
    )
    for (const failure of completed.errors) console.log(`! ${failure.source}: ${failure.reason}`)
    table(
      ['IPO Date', 'Symbol', 'Company', 'IPO Price', 'Current', 'Return'],
      completed.payload.rows.map((row) => [
        row.dateDisplay,
        row.symbol,
        row.company,
        row.ipoPrice,
        row.currentPrice,
        row.returnPct,
      ]),
      20,
    )

    // Whatever came back has to survive the window and the dedupe unchanged, or the
    // table would shrink the first time the page repainted from its own cache.
    const today = todayIso()
    assert(
      normalizeUpcomingRows(upcoming.payload.rows, today).length === upcoming.payload.rows.length,
      'a live upcoming row must survive the cache normalisation it was written through',
    )
    assert(
      normalizeCompletedRows(completed.payload.rows, year, today).length ===
        completed.payload.rows.length,
      'a live completed row must survive the cache normalisation it was written through',
    )

    // The second load must come off disk, which is what makes opening the page free.
    const cachedStart = Date.now()
    const cached = await getUpcomingIpos(false)
    assert(cached.payload.fromCache, 'the second unforced load must come from the disk cache')
    console.log(
      `\nSecond upcoming load in ${((Date.now() - cachedStart) / 1000).toFixed(1)}s ` +
        `(cache age ${(cached.payload.cacheAgeSeconds ?? 0).toFixed(1)}s)`,
    )
  } finally {
    if (previousAppData === undefined) delete process.env.APPDATA
    else process.env.APPDATA = previousAppData
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = previousLocalAppData
    await rm(temporary, { recursive: true, force: true })
  }
}

const args = process.argv.slice(2)
await runOffline()
if (!args.includes('--offline')) {
  const positional = args.find((argument) => !argument.startsWith('--'))
  await runLive(Number(positional) || new Date().getFullYear())
}
