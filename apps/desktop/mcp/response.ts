import { z } from 'zod'
import { McpError } from './errors.js'

const field = z.string().min(1).max(120).regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/)
export const responseSchema = z.object({
  mode: z.enum(['full', 'summary']).optional(),
  collection: field.optional(),
  fields: z.array(z.string().min(1).max(120).regex(/^[A-Za-z0-9_-]+$/)).min(1).max(40).optional(),
  offset: z.number().int().min(0).max(1_000_000).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
  maxBytes: z.number().int().min(4096).max(1_048_576).optional(),
  snapshot: z.string().regex(/^(new|[a-f0-9]{32})$/).optional(),
  filter: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).refine(value => Object.keys(value).length <= 10).optional(),
  sortBy: field.optional(),
  descending: z.boolean().optional(),
}).strict()
export type ResponseOptions = z.infer<typeof responseSchema>
export class ResponseSelectionError extends McpError {
  constructor(message: string) { super(message, 'INVALID_ARGUMENTS') }
}
export const responseJsonSchema = {
  type: 'object' as const, additionalProperties: false,
  description: 'Optional response controls. collection is a dot path to an array inside data; fields select top-level fields of each row (or data). Pagination requires an array. maxBytes bounds JSON data; sources, timestamps and warnings are preserved separately. Summary samples at most 3 rows per array and shortens long text. Data over maxBytes is replaced by an omission notice whose outline lists each collection with its item count, size, fields and largest fields, so the next call can select what it needs.',
  properties: {
    mode: { type: 'string', enum: ['full', 'summary'] }, collection: { type: 'string', maxLength: 120 },
    fields: { type: 'array', items: { type: 'string', maxLength: 120 }, minItems: 1, maxItems: 40 },
    offset: { type: 'integer', minimum: 0, maximum: 1_000_000 }, limit: { type: 'integer', minimum: 1, maximum: 1000 },
    maxBytes: { type: 'integer', minimum: 4096, maximum: 1_048_576 },
    snapshot: { type: 'string', pattern: '^(new|[a-f0-9]{32})$' },
    filter: { type: 'object', maxProperties: 10, additionalProperties: { type: ['string', 'number', 'boolean', 'null'] } },
    sortBy: { type: 'string' }, descending: { type: 'boolean' },
  },
}

function sample(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}… [shortened]` : value
  if (!value || typeof value !== 'object') return value
  if (depth > 12) return '[nested data omitted]'
  if (Array.isArray(value)) return value.slice(0, 3).map(item => sample(item, depth + 1))
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, sample(entry, depth + 1)]))
}

const sizeOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? 'null')

/**
 * What an over-budget response holds, so a client can narrow it in one call instead of guessing:
 * each array collection (dot path) with its item count, size, row fields and heaviest fields,
 * and the size of every other top-level value. Names and sizes only, never values.
 */
export function responseOutline(data: unknown, maxEntries = 30) {
  const collections: { collection: string; items: number; bytes: number; fields?: string[]; largestFields?: string[] }[] = []
  const values: { path: string; bytes: number }[] = []
  function visit(value: unknown, path: string, depth: number) {
    if (collections.length + values.length >= maxEntries) return
    if (Array.isArray(value)) {
      const rows = value.slice(0, 20).filter((row): row is Record<string, unknown> => !!row && typeof row === 'object' && !Array.isArray(row))
      const weights = new Map<string, number>()
      for (const row of rows) for (const [field, entry] of Object.entries(row)) weights.set(field, (weights.get(field) ?? 0) + sizeOf(entry))
      const fields = [...weights.keys()].slice(0, 40)
      const largest = [...weights.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).filter(([, weight]) => weight > 1024).map(([field]) => field)
      collections.push({ collection: path, items: value.length, bytes: sizeOf(value), ...(fields.length ? { fields } : {}), ...(largest.length ? { largestFields: largest } : {}) })
      return
    }
    if (!value || typeof value !== 'object') { if (path) values.push({ path, bytes: sizeOf(value) }); return }
    const entries = Object.entries(value)
    if (path && (depth >= 3 || !entries.some(([, entry]) => entry && typeof entry === 'object'))) { values.push({ path, bytes: sizeOf(value) }); return }
    for (const [key, entry] of entries) visit(entry, path ? `${path}.${key}` : key, depth + 1)
  }
  visit(data, '', 0)
  collections.sort((a, b) => b.bytes - a.bytes)
  return { collections, values: values.filter(entry => entry.bytes > 256).sort((a, b) => b.bytes - a.bytes).slice(0, 10) }
}

/** Projection never discards envelope metadata/errors; all shaping is visible to clients. */
export function shapeResponse(result: unknown, options: ResponseOptions = {}, schemaFields: ReadonlySet<string> = new Set()): unknown {
  if (!result || typeof result !== 'object' || !('data' in result)) return result
  const envelope = result as Record<string, unknown>
  let data = structuredClone(envelope.data)
  const provenance: unknown[] = []
  let provenanceOmitted = false
  let provenanceBytes = 0
  function sources(value: unknown, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 20) return
    if (Array.isArray(value)) { for (const row of value) sources(row, depth + 1); return }
    const entries = Object.entries(value)
    const details = Object.fromEntries(entries.filter(([key]) => /^(sources?|priceSource|symbol|ticker|market|currency|priceBasis|changeBasis|fallbackReason|url|publishedAt|fetchedAt|sourcedAt|completedAt|reportedAt|period|asOf|readAt|expiresAt|freshness|warnings?|errors|coverage)$/i.test(key)))
    if (Object.keys(details).length) {
      const bytes = Buffer.byteLength(JSON.stringify(details))
      if (provenance.length < 100 && provenanceBytes + bytes <= 32_768) { provenance.push(details); provenanceBytes += bytes }
      else provenanceOmitted = true
    }
    for (const [key, entry] of entries) if (!(key in details)) sources(entry, depth + 1)
  }
  const shaped = Boolean(options.snapshot || options.filter || options.sortBy || options.collection || options.fields || options.mode === 'summary' || options.offset !== undefined || options.limit !== undefined)
  if (shaped) sources(data)
  let holder: Record<string, unknown> = { data }
  let key = 'data'
  if (options.collection) {
    for (const part of options.collection.split('.')) {
      if (!holder[key] || typeof holder[key] !== 'object' || !Object.hasOwn(holder[key] as object, part)) throw new ResponseSelectionError('Response collection path does not exist in data.')
      holder = holder[key] as Record<string, unknown>
      key = part
    }
  }
  let selected = holder[key]
  const rows = Array.isArray(selected) ? selected : [selected]
  const knownFields = new Set(rows.flatMap(row => row && typeof row === 'object' ? Object.keys(row) : []))
  for (const field of [...(options.fields ?? []), ...Object.keys(options.filter ?? {}), ...(options.sortBy ? [options.sortBy] : [])]) {
    if ((rows.length || schemaFields.size) && !knownFields.has(field) && !schemaFields.has(field)) throw new ResponseSelectionError(`Unknown response field: ${field}. Inspect the output schema or read without field selection.`)
  }
  if (options.filter || options.sortBy) {
    if (!Array.isArray(selected)) throw new ResponseSelectionError('Filtering and sorting require an array collection.')
    if (options.filter) selected = selected.filter(row => row && typeof row === 'object' && Object.entries(options.filter!).every(([field, value]) => Object.hasOwn(row, field) && row[field] === value))
    if (options.sortBy) {
      const field = options.sortBy
      selected = [...selected as unknown[]].sort((a, b) => {
        const left = (a as Record<string, unknown> | null)?.[field]
        const right = (b as Record<string, unknown> | null)?.[field]
        if (left == null) return right == null ? 0 : 1
        if (right == null) return -1
        const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right))
        return options.descending ? -order : order
      })
    }
  }
  let page: Record<string, unknown> | undefined
  if (options.collection || options.offset !== undefined || options.limit !== undefined) {
    if (!Array.isArray(selected)) throw new ResponseSelectionError('Response pagination requires an array; set collection to its path inside data.')
    const total = selected.length
    const offset = options.offset ?? 0
    const limit = options.limit ?? 100
    selected = selected.slice(offset, offset + limit)
    page = { total, offset, limit, nextOffset: offset + limit < total ? offset + limit : null }
  }
  if (options.fields) {
    const fields = options.fields
    const pick = (row: unknown) => row && typeof row === 'object' && !Array.isArray(row)
      ? Object.fromEntries(fields.filter(field => Object.hasOwn(row, field)).map(field => [field, (row as Record<string, unknown>)[field]])) : row
    selected = Array.isArray(selected) ? selected.map(pick) : pick(selected)
  }
  holder[key] = selected
  // The root holder may have been replaced while traversing a collection.
  if (!options.collection) data = holder.data
  if (options.mode === 'summary') data = sample(data)
  const maxBytes = options.maxBytes ?? 262_144
  const bytes = Buffer.byteLength(JSON.stringify(data) ?? 'null')
  const omitted = bytes > maxBytes
  if (omitted) {
    if (!shaped) sources(envelope.data)
    // The outline lets the next call select exactly what it needs, for example a collection without its largest fields.
    data = { omitted: true, reason: 'Response data exceeds maxBytes. Choose a collection from outline and request it with response.collection, response.fields (leave out largestFields unless needed) and response.limit.', originalBytes: bytes, outline: responseOutline(data) }
  }
  return { ...envelope, data, ...(shaped || omitted ? { response: {
    mode: options.mode ?? 'full', ...(page ? { page } : {}), fields: options.fields,
    maxBytes, omitted, sampled: options.mode === 'summary', provenance, provenanceOmitted,
  } } : {}) }
}
