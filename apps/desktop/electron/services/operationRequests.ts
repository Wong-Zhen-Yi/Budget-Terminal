import Ajv, { type ValidateFunction } from 'ajv'
import schemas from '../../mcp/schemas.json'
import { SERVICE_OPERATIONS, type ServiceOperationName } from '../shared/operationCatalog.js'

/** The client sent something the operation does not accept. Safe to show the client. */
export class OperationRequestError extends Error {}

const ajv = new Ajv({ strict: false })
const validators = new Map<ServiceOperationName, ValidateFunction>()

export function hasRequestSchema(operation: ServiceOperationName): boolean {
  return operation in schemas
}

/** Check a request from an untrusted client and drop everything but its schema fields and priority. */
export function parseOperationRequest(operation: ServiceOperationName, value: unknown): unknown {
  if (SERVICE_OPERATIONS[operation].request === 'none') return undefined
  let request = value
  if (operation === 'quantScan' && request === null) request = {}
  const { background, backgroundOrder, ...fields } = request && typeof request === 'object' && !Array.isArray(request)
    ? request as Record<string, unknown> : {}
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

/** Remove this computer's file locations from a saved-data answer. */
export function redactLocalPaths(result: unknown): unknown {
  if (!result || typeof result !== 'object' || !('data' in result)) return result
  const { data } = result
  if (!data || typeof data !== 'object' || !('sourcePath' in data)) return result
  const { automaticBackup: _automaticBackup, ...portable } = data as Record<string, unknown>
  return { ...result, data: { ...portable, sourcePath: '' } }
}
