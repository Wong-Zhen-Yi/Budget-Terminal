import { randomBytes } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import { HEADLESS_API_VERSION, SERVICE_EVENT_TYPES, SERVICE_OPERATIONS, type HeadlessContract, type HeadlessErrorCode, type ServiceEvent, type ServiceOperationName } from '../shared/contracts/index.js'
import { HEADLESS_SERVICE_OPERATIONS } from '../shared/operationCatalog.js'
import type { ServiceCore } from '../services/core.js'
import { hasBearerToken, isLocalRequest, listenOnLoopback, readBody } from '../services/localHttp.js'
import { marketProviders } from '../services/market/index.js'
import { OperationRequestError, parseOperationRequest, redactLocalPaths } from '../services/operationRequests.js'

const MAX_BODY = 2 * 1024 * 1024
const MAX_CALLS = 32
const MAX_STREAMS = 16
/** A client this far behind is not reading; it reconnects and reads the records again. */
const MAX_UNSENT = 1024 * 1024
const KEEPALIVE_MS = 25_000

export interface HeadlessServerOptions {
  core: Pick<ServiceCore, 'invoke' | 'subscribe'>
  port?: number
  /** Saved-record edits are refused unless this is set. */
  allowWrites?: boolean
}

class HttpError extends Error {
  constructor(readonly status: number, readonly code: HeadlessErrorCode, message: string) { super(message) }
}

/** The service contract over HTTP, for this computer only. Every route needs the token. */
export async function startHeadlessServer({ core, port: requested = 0, allowWrites = false }: HeadlessServerOptions) {
  const token = randomBytes(32).toString('hex')
  const operations = new Set<ServiceOperationName>(HEADLESS_SERVICE_OPERATIONS)
  const streams = new Set<ServerResponse>()
  const calls = new Set<Promise<void>>()
  let closing = false
  let port = 0

  const contract: HeadlessContract = {
    version: HEADLESS_API_VERSION,
    readOnly: !allowWrites,
    operations: [...operations].filter(name => allowWrites || SERVICE_OPERATIONS[name].kind !== 'mutation')
      .map(name => ({ name, kind: SERVICE_OPERATIONS[name].kind, request: SERVICE_OPERATIONS[name].request })),
    events: SERVICE_EVENT_TYPES,
    providers: marketProviders(),
  }

  const server = createServer((request, response) => {
    const send = (status: number, value: unknown) => {
      if (response.destroyed || response.headersSent) return
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      response.end(JSON.stringify(value) ?? 'null')
    }
    const only = (method: string) => {
      if (request.method !== method) throw new HttpError(405, 'METHOD_NOT_ALLOWED', `Use ${method} for this address.`)
    }

    const invoke = async (name: string) => {
      const operation = name as ServiceOperationName
      if (!operations.has(operation)) throw new HttpError(404, 'NOT_FOUND', 'There is no such operation. See /v1/contract.')
      if (SERVICE_OPERATIONS[operation].kind === 'mutation' && !allowWrites) {
        throw new HttpError(403, 'READ_ONLY', 'This host is read only. Restart it with --allow-writes to edit saved records.')
      }
      const body = await readBody(request, MAX_BODY)
      if (!body) throw new HttpError(413, 'TOO_LARGE', 'The request body is too large.')
      let value: unknown
      if (body.length) {
        if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new HttpError(415, 'INVALID_REQUEST', 'Send the request as application/json.')
        try { value = JSON.parse(body.toString('utf8')) } catch { throw new HttpError(400, 'INVALID_REQUEST', 'The request body is not valid JSON.') }
      }
      if (calls.size > MAX_CALLS) throw new HttpError(429, 'BUSY', 'Too many calls are running. Try again when one finishes.')
      send(200, redactLocalPaths(await core.invoke(operation, parseOperationRequest(operation, value) as never)))
    }

    const run = async () => {
      if (!isLocalRequest(request, port)) throw new HttpError(403, 'FORBIDDEN', 'Only local programs may connect.')
      if (!hasBearerToken(request, token)) throw new HttpError(401, 'UNAUTHORIZED', 'Send the token from the runtime file as a Bearer token.')
      if (closing) throw new HttpError(503, 'STOPPING', 'Budget Terminal is shutting down.')
      const { pathname } = new URL(request.url ?? '/', 'http://localhost')
      if (pathname === '/v1/contract') { only('GET'); return send(200, contract) }
      if (pathname === '/v1/events') {
        only('GET')
        if (streams.size >= MAX_STREAMS) throw new HttpError(429, 'BUSY', 'Too many event streams are open.')
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        response.write(': connected\n\n')
        streams.add(response)
        response.once('close', () => streams.delete(response))
        return
      }
      const [, name] = /^\/v1\/operations\/(\w+)$/.exec(pathname) ?? []
      if (!name) throw new HttpError(404, 'NOT_FOUND', 'There is nothing at this address.')
      only('POST')
      return invoke(name)
    }

    const call = run().catch(error => {
      request.resume()
      if (error instanceof HttpError) send(error.status, { error: { code: error.code, message: error.message } })
      else if (error instanceof OperationRequestError) send(400, { error: { code: 'INVALID_REQUEST', message: error.message } })
      // Anything else may hold private provider data, so neither the client nor the log sees it.
      else send(500, { error: { code: 'FAILED', message: 'The operation failed.' } })
    })
    calls.add(call)
    void call.finally(() => calls.delete(call))
  })
  server.requestTimeout = 10_000
  server.headersTimeout = 10_000

  const broadcast = (text: string) => {
    for (const stream of streams) {
      if (stream.writableLength > MAX_UNSENT) stream.destroy()
      else stream.write(text)
    }
  }
  port = await listenOnLoopback(server, requested)
  const unsubscribe = core.subscribe((event: ServiceEvent) => broadcast(`id: ${event.sequence}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`))
  const keepalive = setInterval(() => broadcast(': keepalive\n\n'), KEEPALIVE_MS)
  keepalive.unref()

  return {
    port,
    token,
    /** Stop accepting calls, let the running ones finish, and close. */
    async stop(): Promise<void> {
      closing = true
      clearInterval(keepalive)
      unsubscribe()
      const closed = new Promise<void>(resolve => server.close(() => resolve()))
      for (const stream of streams) stream.end()
      await Promise.allSettled([...calls])
      server.closeIdleConnections()
      await closed
    },
  }
}
