import type { DesktopApi } from '../contract.js'
import type { ServiceOperationName } from '../operationCatalog.js'

type ServiceMethod<Name extends ServiceOperationName> = DesktopApi[Name] extends (...args: infer Args) => infer Result
  ? { request: Args extends [] ? undefined : Args[0]; response: Awaited<Result> }
  : never

/** What a caller sends to run an operation; `undefined` when it takes no request. */
export type ServiceRequest<Name extends ServiceOperationName> = ServiceMethod<Name>['request']

/** What the operation answers with. Data operations answer with an `Envelope<T>`. */
export type ServiceResponse<Name extends ServiceOperationName> = ServiceMethod<Name>['response']

/** Every data operation, independent of how it is reached: IPC, MCP, phone or headless. */
export type ServiceContract = {
  [Name in ServiceOperationName]: (request: ServiceRequest<Name>) => Promise<ServiceResponse<Name>>
}
