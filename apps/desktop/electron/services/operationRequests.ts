import Ajv, { type ValidateFunction } from 'ajv'
import { z } from 'zod'
import schemas from '../../mcp/schemas.json'
import { CACHE_SETTING_BOUNDS } from '../shared/cachePolicy.js'
import { MARKET_API_PROVIDERS } from '../shared/marketApiKeys.js'
import { SERVICE_OPERATIONS, type ServiceOperationName } from '../shared/operationCatalog.js'

/** The client sent something the operation does not accept. Safe to show the client. */
export class OperationRequestError extends Error {}

const ajv = new Ajv({ strict: false })
const validators = new Map<ServiceOperationName, ValidateFunction>()

const marketProviderIds = MARKET_API_PROVIDERS.map(provider => provider.id) as [
  (typeof MARKET_API_PROVIDERS)[number]['id'],
  ...(typeof MARKET_API_PROVIDERS)[number]['id'][],
]

const desktopOnlySchemas: Partial<Record<ServiceOperationName, z.ZodType>> = {
  mutateMarketApiKeys: z.discriminatedUnion('type', [
    z.object({ type: z.literal('save'), provider: z.enum(marketProviderIds), key: z.string().max(4096) }).strict(),
    z.object({ type: z.literal('remove'), provider: z.enum(marketProviderIds) }).strict(),
  ]),
  startupPriority: z.number().int().min(0).max(10_000).nullable(),
  configureCache: z.object({
    rendererMiB: z.number().int().min(CACHE_SETTING_BOUNDS.rendererMiB.min).max(CACHE_SETTING_BOUNDS.rendererMiB.max),
    marketMiB: z.number().int().min(CACHE_SETTING_BOUNDS.marketMiB.min).max(CACHE_SETTING_BOUNDS.marketMiB.max),
    assetsMiB: z.number().int().min(CACHE_SETTING_BOUNDS.assetsMiB.min).max(CACHE_SETTING_BOUNDS.assetsMiB.max),
    retentionDays: z.number().int().min(CACHE_SETTING_BOUNDS.retentionDays.min).max(CACHE_SETTING_BOUNDS.retentionDays.max),
  }).strict(),
  pageProgress: z.string().min(1).max(100_000),
  heatmapProgress: z.string().min(1).max(50),
}

export function hasRequestSchema(operation: ServiceOperationName): boolean {
  return operation in schemas
}

/**
 * Normalize structured-clone IPC values to JSON-equivalent shapes without coercing types:
 * omits `undefined` object properties and rejects non-finite numbers (`NaN` / `Infinity`).
 */
function sanitizeStructuredValue(value: unknown, depth = 0): unknown {
  if (depth > 32) throw new OperationRequestError('Invalid request for this Budget Terminal feature.')
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new OperationRequestError('Invalid numeric value in request.')
    return value
  }
  if (Array.isArray(value)) return value.map(item => sanitizeStructuredValue(item, depth + 1))
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) clean[key] = sanitizeStructuredValue(entry, depth + 1)
    }
    return clean
  }
  return value
}

/** Check a request from an untrusted client and drop everything but its schema fields and priority. */
export function parseOperationRequest(operation: ServiceOperationName, value: unknown): unknown {
  if (SERVICE_OPERATIONS[operation].request === 'none') return undefined
  let request = value
  if (operation === 'quantScan' && request === null) request = {}
  if (request !== undefined && (!request || typeof request !== 'object' || Array.isArray(request))) {
    throw new OperationRequestError('Invalid request for this Budget Terminal feature.')
  }
  const normalized = request === undefined ? {} : sanitizeStructuredValue(request) as Record<string, unknown>
  const { background, backgroundOrder, ...fields } = normalized
  let validate = validators.get(operation)
  if (!validate) {
    validate = ajv.compile(schemas[operation as keyof typeof schemas])
    validators.set(operation, validate)
  }
  if (!validate(fields)) throw new OperationRequestError('Invalid request for this Budget Terminal feature.')
  return {
    ...fields,
    ...(background === true ? { background: true } : {}),
    ...(background === true && typeof backgroundOrder === 'number' && Number.isInteger(backgroundOrder) && backgroundOrder >= 0 && backgroundOrder <= 1000 ? { backgroundOrder } : {}),
  }
}

/** Validate any desktop Electron IPC service operation, including desktop-only routes. */
export function parseDesktopOperationRequest(operation: ServiceOperationName, value: unknown): unknown {
  if (SERVICE_OPERATIONS[operation].request === 'none') return undefined
  const desktopSchema = desktopOnlySchemas[operation]
  if (desktopSchema) {
    const parsed = desktopSchema.safeParse(value)
    if (!parsed.success) throw new OperationRequestError('Invalid request for this Budget Terminal feature.')
    return parsed.data
  }
  if (hasRequestSchema(operation)) return parseOperationRequest(operation, value)
  return value
}

/** Remove this computer's file locations from a saved-data answer. */
export function redactLocalPaths(result: unknown): unknown {
  if (!result || typeof result !== 'object' || !('data' in result)) return result
  const { data } = result
  if (!data || typeof data !== 'object' || !('sourcePath' in data)) return result
  const { automaticBackup: _automaticBackup, ...portable } = data as Record<string, unknown>
  return { ...result, data: { ...portable, sourcePath: '' } }
}
