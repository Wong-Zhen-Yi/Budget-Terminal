import type { ServiceOperationKind, ServiceOperationName } from '../operationCatalog.js'
import type { ServiceEventType } from './events.js'
import type { MarketProvider } from './marketData.js'

/** The headless host's local HTTP interface. See docs/architecture-headless.md. */
export const HEADLESS_API_VERSION = 1

/** `GET /v1/contract` */
export interface HeadlessContract {
  version: typeof HEADLESS_API_VERSION
  /** False when the host was started with edits allowed. */
  readOnly: boolean
  operations: Array<{ name: ServiceOperationName; kind: ServiceOperationKind; request: 'none' | 'optional' | 'required' }>
  events: readonly ServiceEventType[]
  providers: MarketProvider[]
}

export type HeadlessErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'READ_ONLY' | 'NOT_FOUND' | 'METHOD_NOT_ALLOWED'
  | 'INVALID_REQUEST' | 'TOO_LARGE' | 'BUSY' | 'FAILED' | 'STOPPING'

/** Every response that is not the operation's own answer. */
export interface HeadlessError {
  error: { code: HeadlessErrorCode; message: string }
}

/** How a local client finds a running host. Readable by this user only. */
export interface HeadlessRuntime {
  version: typeof HEADLESS_API_VERSION
  port: number
  token: string
  pid: number
}
