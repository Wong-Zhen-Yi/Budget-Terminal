import type { BackgroundRequest } from './contract.js'

export interface MemoryPricesRequest extends BackgroundRequest { force?: boolean }

/** DRAMeXchange's public price boards, grouped by what a gigabyte of each one buys. */
export const MEMORY_CATEGORIES = [
  { id: 'dram', label: 'DRAM chips', short: 'DRAM', kind: 'dram' },
  { id: 'module', label: 'DRAM modules', short: 'Modules', kind: 'dram' },
  { id: 'lpddr', label: 'Mobile DRAM', short: 'LPDDR', kind: 'dram' },
  { id: 'gddr', label: 'Graphics DRAM', short: 'GDDR', kind: 'dram' },
  { id: 'flash', label: 'NAND flash chips', short: 'NAND', kind: 'nand' },
  { id: 'wafer', label: 'NAND wafers', short: 'Wafers', kind: 'nand' },
  { id: 'emmc', label: 'eMMC / UFS', short: 'eMMC', kind: 'nand' },
  { id: 'card', label: 'Memory cards', short: 'Cards', kind: 'nand' },
  { id: 'usb', label: 'USB flash (mCOB)', short: 'USB', kind: 'nand' },
] as const

export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number]['id']
export type MemoryCadence = 'daily' | 'weekly' | 'biweekly' | 'monthly'

/** One DRAMeXchange line, normalized to US dollars per gigabyte. */
export interface MemoryQuote {
  id: string
  name: string
  category: MemoryCategory
  /** Capacity of one quoted unit (chip, die equivalent, module or card) in gigabytes. */
  capacityGb: number
  /** Session average in USD per unit. */
  average: number
  high?: number
  low?: number
  /** Session (or average) change in percent as published. */
  changePct?: number
  perGb: number
  /** Effectively tested parts trade at a discount and are excluded from category medians. */
  ett: boolean
  cadence: MemoryCadence
  /** Board's "Last Update" time in epoch ms. */
  updatedAt: number
}

/** A dated set of per-gigabyte observations; categories hold the capacity-weighted basket of graded (non-eTT) lines. */
export interface MemoryHistoryPoint {
  /** YYYY-MM-DD of the newest board update in the observation (Taipei time). */
  date: string
  source: 'archive' | 'live'
  categories: Partial<Record<MemoryCategory, number>>
  /** USD per GB keyed by quote id. */
  items: Record<string, number>
}

/** Inflation-adjusted (constant 2020 US$) price per gigabyte by year. */
export interface MemoryLongRunPoint {
  year: number
  dram?: number
  flash?: number
  ssd?: number
  hdd?: number
}

export interface MemoryArchiveStatus {
  /** Monthly public archive captures known for the price board. */
  captures: number
  /** Captures already read (including those without usable tables). */
  examined: number
  running: boolean
}

export interface MemoryPricesPayload {
  quotes: MemoryQuote[]
  history: MemoryHistoryPoint[]
  longRun: MemoryLongRunPoint[]
  archive: MemoryArchiveStatus
}

export const MEMORY_SOURCE = 'DRAMeXchange (TrendForce), Internet Archive, Our World in Data'
export const MEMORY_SPOT_URL = 'https://www.dramexchange.com/'
export const MEMORY_LONG_RUN_URL = 'https://ourworldindata.org/grapher/historical-cost-of-computer-memory-and-storage'
export const MEMORY_LONG_RUN_CSV = 'https://ourworldindata.org/grapher/historical-cost-of-computer-memory-and-storage.csv?v=1&csvType=full&useColumnShortNames=true'
/** Earlier homepage captures load prices through scripts, so their tables are empty. */
export const MEMORY_ARCHIVE_FROM = '201401'

export function emptyMemoryPayload(): MemoryPricesPayload {
  return { quotes: [], history: [], longRun: [], archive: { captures: 0, examined: 0, running: false } }
}

const SECTION_CATEGORY: Array<[RegExp, MemoryCategory]> = [
  [/^DRAM\b/i, 'dram'],
  [/^Module\b/i, 'module'],
  [/^Flash\b/i, 'flash'],
  [/^GDDR\b/i, 'gddr'],
  [/^LPDDR\b/i, 'lpddr'],
  [/^Wafer\b/i, 'wafer'],
  [/^(?:eMMC|UFS)\b/i, 'emmc'],
  [/^Memory Card\b/i, 'card'],
  [/^mCOB\b/i, 'usb'],
]

/** Chip boards quote density in bits; module, card and storage boards quote bytes. */
const BIT_DENSITY = new Set<MemoryCategory>(['dram', 'lpddr', 'gddr', 'flash', 'wafer'])
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function decode(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim()
}

/** "Dec.1 2026    18:10 (GMT+8)" → epoch ms. */
export function parseBoardTime(text: string): number | undefined {
  const match = /Last Update:\s*([A-Za-z]{3})[a-z]*\.?\s*(\d{1,2}),?\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*\(GMT([+-]\d{1,2})\)/i.exec(text)
  if (!match) return undefined
  const month = MONTHS.indexOf(match[1].toLowerCase())
  if (month < 0) return undefined
  const offset = Number(match[6])
  const time = Date.UTC(Number(match[3]), month, Number(match[2]), Number(match[4]) - offset, Number(match[5]))
  return Number.isFinite(time) ? time : undefined
}

/** Capacity of one quoted unit in GB, or undefined when the name carries no density. */
export function memoryCapacityGb(name: string, category: MemoryCategory): number | undefined {
  const match = /(?<![\w.])(\d+(?:\.\d+)?)\s?(Tb|TB|Gb|GB|G|Mb|MB)(?![a-z])/.exec(name)
  if (!match) return undefined
  const value = Number(match[1])
  const unit = match[2]
  const bits = unit === 'Tb' || unit === 'Gb' || unit === 'Mb' || (unit === 'G' && BIT_DENSITY.has(category))
  const scale = unit.startsWith('T') ? 1024 : unit.startsWith('M') ? 1 / 1024 : 1
  const gigabytes = value * scale / (bits ? 8 : 1)
  return gigabytes > 0 && Number.isFinite(gigabytes) ? gigabytes : undefined
}

/** Stable id across the board's cosmetic renames ("8G (1G*8) 2400 Mbps" vs "8Gb (1Gx8) 2400"). */
export function memoryQuoteId(name: string, category: MemoryCategory): string {
  let text = name.toLowerCase().replace(/\*/g, 'x').replace(/\b(?:mhz|mbps)\b/g, ' ')
  if (BIT_DENSITY.has(category)) text = text.replace(/(?<![\w.])(\d+)g(?![a-z])/g, '$1gb')
  const slug = text.replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '')
  return `${category}:${slug}`
}

function cadenceFrom(header: string): MemoryCadence {
  if (/Biweekly/i.test(header)) return 'biweekly'
  if (/Weekly/i.test(header)) return 'weekly'
  if (/Monthly/i.test(header)) return 'monthly'
  return 'daily'
}

function price(text: string | undefined): number | undefined {
  if (!text) return undefined
  const value = Number(text.replace(/[$,\s]/g, ''))
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/**
 * Read every public price board on a DRAMeXchange homepage (live or archived).
 * Sections without a recognizable category, capacity or session average are skipped.
 */
export function parseDramExchangeBoards(html: string): MemoryQuote[] {
  const quotes: MemoryQuote[] = []
  const seen = new Set<string>()
  let section: { category?: MemoryCategory; updatedAt?: number } | undefined
  const chunks = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').split(/<table\b/i)
  for (const chunk of chunks) {
    const text = decode(`<table${chunk}`)
    const title = /^([A-Za-z][A-Za-z0-9 /&.-]{1,40}?)\s+Price\b[^|]*?Last Update/i.exec(text)
    if (title && !/Session Average/i.test(text)) {
      const label = title[1].trim()
      section = { category: SECTION_CATEGORY.find(([pattern]) => pattern.test(label))?.[1], updatedAt: parseBoardTime(text) }
      continue
    }
    if (!section?.category || !section.updatedAt || !/Session Average/i.test(text)) continue
    const { category, updatedAt } = section
    section = undefined
    const header = /<tr[\s\S]*?Session Average[\s\S]*?<\/tr>/i.exec(chunk)?.[0] ?? text
    const cadence = cadenceFrom(decode(header))
    for (const row of chunk.split(/<tr\b/i).slice(1)) {
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell => decode(cell[1]))
      if (cells.length < 6) continue
      const name = cells[0]
      const average = price(cells[5])
      const capacityGb = memoryCapacityGb(name, category)
      if (!name || !average || !capacityGb) continue
      const id = memoryQuoteId(name, category)
      if (seen.has(id)) continue
      seen.add(id)
      const change = /(-?\d+(?:\.\d+)?)\s*%/.exec(cells[6] ?? '')
      quotes.push({
        id, name, category, capacityGb, average,
        high: price(cells[3]) ?? price(cells[1]),
        low: price(cells[4]) ?? price(cells[2]),
        changePct: change ? Number(change[1]) : undefined,
        perGb: average / capacityGb,
        ett: /\betT\b/i.test(name),
        cadence,
        updatedAt,
      })
    }
  }
  return quotes
}

/**
 * Price of one of each listed part divided by their combined gigabytes. Weighting by
 * capacity keeps tiny legacy parts (1Gb SLC at $25/GB) from swamping mainstream densities.
 */
export function basketPerGb(quotes: readonly Pick<MemoryQuote, 'average' | 'capacityGb' | 'ett'>[]): number | undefined {
  const graded = quotes.filter(quote => !quote.ett)
  const lines = graded.length ? graded : quotes
  const capacity = lines.reduce((sum, quote) => sum + quote.capacityGb, 0)
  return capacity > 0 ? lines.reduce((sum, quote) => sum + quote.average, 0) / capacity : undefined
}

/** Taipei calendar date for a board timestamp. */
export function boardDate(time: number): string {
  return new Date(time + 8 * 3_600_000).toISOString().slice(0, 10)
}

export function memoryHistoryPoint(quotes: readonly MemoryQuote[], source: MemoryHistoryPoint['source']): MemoryHistoryPoint | undefined {
  if (!quotes.length) return undefined
  const categories: MemoryHistoryPoint['categories'] = {}
  for (const { id } of MEMORY_CATEGORIES) {
    const value = basketPerGb(quotes.filter(quote => quote.category === id))
    if (value !== undefined) categories[id] = value
  }
  return {
    date: boardDate(Math.max(...quotes.map(quote => quote.updatedAt))),
    source,
    categories,
    items: Object.fromEntries(quotes.map(quote => [quote.id, quote.perGb])),
  }
}

/** Internet Archive CDX JSON rows → capture timestamp and archived URL. */
export function parseArchiveCaptures(body: string): Array<{ timestamp: string; original: string }> {
  const rows = JSON.parse(body) as unknown
  if (!Array.isArray(rows)) throw new Error('Archive index was not a list')
  return rows.slice(1).flatMap(row => {
    if (!Array.isArray(row)) return []
    const [timestamp, original] = row
    return typeof timestamp === 'string' && /^\d{14}$/.test(timestamp) && typeof original === 'string'
      && /^https?:\/\/(?:www\.)?dramexchange\.com(?::\d+)?\/$/i.test(original) ? [{ timestamp, original }] : []
  })
}

/** Our World in Data CSV in constant 2020 US$ per terabyte → per gigabyte. */
export function parseLongRunCsv(body: string): MemoryLongRunPoint[] {
  const [head, ...lines] = body.trim().split(/\r?\n/)
  const columns = head.split(',')
  const index = (name: string) => columns.indexOf(name)
  const year = index('year')
  const fields = { dram: index('memory'), flash: index('flash'), ssd: index('ssd'), hdd: index('ddrives') } as const
  if (year < 0 || fields.dram < 0) throw new Error('Unexpected long-run memory columns')
  const points = lines.flatMap(line => {
    const cells = line.split(',')
    const point: MemoryLongRunPoint = { year: Number(cells[year]) }
    if (!Number.isInteger(point.year)) return []
    for (const [key, column] of Object.entries(fields) as Array<[keyof typeof fields, number]>) {
      const value = column >= 0 && cells[column] !== '' ? Number(cells[column]) / 1000 : NaN
      if (Number.isFinite(value) && value > 0) point[key] = value
    }
    return Object.keys(point).length > 1 ? [point] : []
  })
  if (!points.length) throw new Error('No long-run memory prices')
  return points.sort((a, b) => a.year - b.year)
}
