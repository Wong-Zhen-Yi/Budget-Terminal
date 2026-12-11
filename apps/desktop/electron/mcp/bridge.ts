import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { catalog, connectionTool, failed, validateCall } from '../../mcp/catalog.js'
import { BRIDGE_VERSION, runtimePath } from '../../mcp/runtime.js'
import { mutationDomains } from '../../mcp/operations.js'
import type { McpDispatcher } from './dispatcher.js'
import { errorDetails } from '../../mcp/errors.js'
import type { McpStatus, SavedDataDomain } from '../shared/contract.js'
import { changedDomains } from '../shared/operationCatalog.js'
import { hasBearerToken, isLocalRequest, listenOnLoopback, preparePrivateDirectory, readBody, writeRuntimeDescriptor } from '../services/localHttp.js'

export interface BridgeOptions {
  dispatcher: McpDispatcher
  onChanged: (domains: SavedDataDomain[]) => void
  onStatusChanged?: () => void
  descriptorPath?: string
}

/** This bridge owns no stores; every operation executes in the existing Electron owner. */
export async function startBridge({ dispatcher, onChanged, onStatusChanged, descriptorPath = runtimePath() }: BridgeOptions) {
  const token = randomBytes(32).toString('hex')
  let closing = false
  let lastSeen = 0
  let lastActivity = 0
  let activeCalls = 0
  const status: McpStatus = {
    available: true,
    tools: catalog.length + 1,
    get connected() { return !closing && (activeCalls > 0 || Date.now() - lastSeen < 15_000) },
    get active() { return !closing && (activeCalls > 0 || Date.now() - lastActivity < 1_500) },
  }
  let statusTimer: ReturnType<typeof setTimeout> | undefined
  const publishStatus = () => {
    clearTimeout(statusTimer)
    statusTimer = undefined
    onStatusChanged?.()
    if (closing || activeCalls) return
    const now = Date.now()
    const deadlines = [lastActivity + 1_500, lastSeen + 15_000].filter(deadline => deadline > now)
    if (deadlines.length) {
      statusTimer = setTimeout(publishStatus, Math.min(...deadlines) - now + 1)
      statusTimer.unref()
    }
  }
  const pending = new Set<Promise<void>>()
  const server = createServer((request, response) => {
    const controller = new AbortController()
    response.once('close', () => controller.abort())
    let streaming = false
    const progress = (completed: number, total?: number) => {
      if (request.headers.accept !== 'application/x-ndjson' || response.destroyed) return
      if (!streaming) {
        streaming = true
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
      }
      response.write(`${JSON.stringify({ progress: completed, ...(total === undefined ? {} : { total }) })}\n`)
    }
    const send = (status: number, value: unknown) => {
      if (!response.destroyed) {
        if (streaming) { response.end(`${JSON.stringify(status === 200 ? { result: value } : value)}\n`); return }
        response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        response.end(JSON.stringify(value))
      }
    }
    const run = async () => {
      if (closing) return send(503, { error: 'Budget Terminal is shutting down.' })
      if (!isLocalRequest(request, port) || !hasBearerToken(request, token)) {
        request.resume()
        return send(403, { error: 'Unauthorized Budget Terminal request.' })
      }
      if (request.method !== 'POST' || request.url !== '/invoke') {
        request.resume()
        return send(404, { error: 'Unknown bridge endpoint.' })
      }
      if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        request.resume()
        return send(415, { error: 'Expected application/json.' })
      }
      const body = await readBody(request, 2 * 1024 * 1024)
      if (!body) return send(413, { error: 'Request body too large.' })
      let call: { name: string; arguments: unknown }
      try {
        const parsed: unknown = JSON.parse(body.toString('utf8'))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
          Object.keys(parsed).some((key) => !['name', 'arguments'].includes(key)) ||
          typeof (parsed as { name?: unknown }).name !== 'string') throw new Error('Malformed call')
        call = parsed as typeof call
      } catch { return send(400, { error: 'Malformed bridge call.' }) }
      if (call.name === connectionTool.name) {
        if (!call.arguments || typeof call.arguments !== 'object' || Array.isArray(call.arguments) || Object.keys(call.arguments).length) return send(400, { error: 'Connection status takes no arguments.' })
        lastSeen = Date.now()
        publishStatus()
        return send(200, { available: true, version: BRIDGE_VERSION, tools: catalog.length + 1, policy: dispatcher.diagnostics().policy })
      }
      let validated: ReturnType<typeof validateCall>
      try { validated = validateCall(call.name, call.arguments) } catch (error) {
        const details = errorDetails(error)
        return send(400, { ...details, error: details.message })
      }
      lastSeen = Date.now()
      activeCalls += 1
      publishStatus()
      try {
        const result = await dispatcher.invoke(call.name, call.arguments, 'external', controller.signal, progress)
        if (validated.operation in mutationDomains && !failed(result)) {
          const domain = mutationDomains[validated.operation as keyof typeof mutationDomains]
          onChanged(changedDomains(domain))
        }
        send(200, result)
      } catch (error) { const details = errorDetails(error); send(500, { ...details, error: details.message }) }
      finally {
        activeCalls -= 1
        lastSeen = Date.now()
        lastActivity = lastSeen
        publishStatus()
      }
    }
    const task = run().catch(() => send(400, { error: 'Could not read bridge request.' }))
    pending.add(task)
    void task.finally(() => pending.delete(task))
  })
  server.requestTimeout = 10_000
  server.headersTimeout = 10_000
  const port = await listenOnLoopback(server)
  server.on('error', () => { closing = true; status.available = false; status.error = 'The local MCP bridge stopped accepting requests.'; publishStatus() })
  try {
    await preparePrivateDirectory(dirname(descriptorPath))
    await dispatcher.initialize()
    await writeRuntimeDescriptor(descriptorPath, { version: BRIDGE_VERSION, port, token, pid: process.pid })
  } catch (error) {
    closing = true
    clearTimeout(statusTimer)
    server.close()
    throw error
  }
  let stopped: Promise<void> | undefined
  return {
    status,
    stop(): Promise<void> {
      stopped ??= (async () => {
        closing = true
        dispatcher.close()
        status.available = false
        publishStatus()
        const closed = new Promise<void>((resolve) => server.close(() => resolve()))
        server.closeIdleConnections()
        await Promise.allSettled([...pending])
        await closed
        await rm(descriptorPath, { force: true })
      })()
      return stopped
    },
  }
}
