import { operations, type Operation } from '../../mcp/operations.js'
import { featureOperations } from '../../mcp/features.js'
import { SERVICE_OPERATIONS, type ServiceOperationName } from '../shared/operationCatalog.js'
import { failed } from '../shared/envelope.js'
import type { Envelope } from '../shared/contract.js'
import type { ScreenshotPayload, ScreenshotRequest } from '../shared/screenshot.js'
import { getSharedDispatcher, type MainDispatcher } from '../services/dispatcher.js'

const defaultScreenshot = async (): Promise<Envelope<ScreenshotPayload>> =>
  failed({ screenshots: [] }, 'Screenshot capture requires an Electron window.', 'Electron page capture')

/** Thin MCP adapter over the shared main-process dispatcher and declarative operation catalog. */
export function createServiceRoutes(
  screenshot: (request: ScreenshotRequest) => Promise<Envelope<ScreenshotPayload>> = defaultScreenshot,
  dispatcher: MainDispatcher = getSharedDispatcher(),
): Map<Operation, (request: unknown) => unknown> {
  const services = dispatcher.createServiceMap((_operation, spec) => spec.transports.mcp)
  const routes = new Map<Operation, (request: unknown) => unknown>()

  for (const operation of Object.keys(operations) as Operation[]) {
    if (featureOperations.has(operation)) {
      routes.set(operation, () => { throw new Error('MCP feature requires the shared dispatcher.') })
      continue
    }
    if (operation === 'screenshot') {
      routes.set(operation, (request) => screenshot(request as ScreenshotRequest))
      continue
    }
    const run = services.get(operation as ServiceOperationName)
    if (!run) throw new Error(`Missing MCP service route: ${operation}`)
    routes.set(operation, run)
    services.delete(operation as ServiceOperationName)
  }

  if (services.size) {
    const unclassified = [...services.keys()].map(name => `${name} (${SERVICE_OPERATIONS[name].channel})`).join(', ')
    throw new Error(`Operation catalog and MCP allowlist differ. Unclassified MCP operations: ${unclassified}.`)
  }
  return routes
}
