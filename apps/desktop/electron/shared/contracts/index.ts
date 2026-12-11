/**
 * The contract between the core services and any client: desktop, phone, MCP or headless.
 * Nothing here may import React, Electron or Node; `probe:contracts` checks that.
 */
export type { Envelope, EnvelopeError, EnvelopeMeta, Freshness, SavedDataChanged, SavedDataDomain } from '../contract.js'
export { SERVICE_OPERATIONS, SERVICE_OPERATION_NAMES } from '../operationCatalog.js'
export type { ServiceOperationKind, ServiceOperationName, ServiceOperationSpec } from '../operationCatalog.js'
export type { ServiceContract, ServiceRequest, ServiceResponse } from './operations.js'
export { SERVICE_EVENT_TYPES, serviceEventsFor } from './events.js'
export type { ServiceEvent, ServiceEventType } from './events.js'
export { MARKET_CAPABILITIES } from './marketData.js'
export type { MarketCapability, MarketProvider } from './marketData.js'
export { HEADLESS_API_VERSION } from './headless.js'
export type { HeadlessContract, HeadlessError, HeadlessErrorCode, HeadlessRuntime } from './headless.js'
