import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import type { Socket } from 'node:net'
import { MOBILE_BODY_LIMIT, MOBILE_HTTP_PORT } from '../shared/mobileAccess.js'
import type { MobileTailnet } from './mobileTailscale.js'
import { startMobileDirect } from './mobileDirect.js'

export type MobileRequest = (channel: string, args: unknown[]) => unknown
type MobileAccess = { getTailnet: () => MobileTailnet | null; port?: number; directPort?: number; onRefused?: () => void } | { localToken: string }
export const LOCAL_MOBILE_HEADER = 'x-budget-terminal-local-mobile'
export class MobileRequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}
export class MobileDownload {
  constructor(readonly body: Buffer, readonly contentType: 'application/pdf' | 'application/zip') {}
}

const contentTypes: Record<string, string> = { js: 'text/javascript', css: 'text/css', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2', json: 'application/json', wasm: 'application/wasm' }
const compress = promisify(gzip)
// Data compresses to about a sixth of its size, which matters on a relayed Tailscale link.
const COMPRESS_FROM_BYTES = 1_024
const acceptsGzip = (request: IncomingMessage) => /(?:^|,\s*)gzip(?:\s*[,;]|$)/i.test(request.headers['accept-encoding'] ?? '')
async function sendData(request: IncomingMessage, response: ServerResponse, { status, type, body }: { status: number; type: string; body: Buffer }) {
  response.setHeader('Vary', 'Accept-Encoding')
  if (type !== 'application/json' || body.length < COMPRESS_FROM_BYTES || !acceptsGzip(request)) {
    response.writeHead(status, { 'Content-Type': type }).end(body)
    return
  }
  const compressed = await compress(body, { level: 4 })
  response.writeHead(status, { 'Content-Type': type, 'Content-Encoding': 'gzip' }).end(compressed)
}
// Most reads finish at once from the computer's cache. Answer those on the first request and
// make only slow ones poll. A few at a time, so waiting never takes all of a phone's connections.
const ASYNC_GRACE_MS = 250
const MAX_GRACE_REQUESTS = 3
const updatingPage = '<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">' +
  '<meta http-equiv="refresh" content="3"><title>Budget Terminal</title></head>' +
  '<body style="margin:0;padding:24px;background:#080b12;color:#d5dee9;font:16px system-ui,sans-serif">' +
  '<p>Budget Terminal is updating. This page will reload by itself.</p></body></html>'
const policy = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/",
  "connect-src 'self'", "worker-src 'self' blob:", "frame-src https://www.youtube-nocookie.com",
  "frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'", "form-action 'none'",
].join('; ')

// Development only: the phone UI comes from the Vite dev server, so edits hot-reload.
// Requests still pass the same owner, token and origin checks before reaching Vite.
const devHeaders = ['accept', 'accept-language', 'if-none-match', 'if-modified-since', 'cache-control', 'user-agent']
const devUpgradeHeaders = ['connection', 'upgrade', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions', 'user-agent']
const devResponseHeaders = ['content-type', 'content-length', 'etag', 'last-modified', 'cache-control', 'vary']
const pick = (headers: IncomingHttpHeaders, names: string[]) =>
  Object.fromEntries(names.flatMap(name => headers[name] === undefined ? [] : [[name, headers[name]!]]))

// Vite injects the React Refresh preamble as an inline module. Allow exactly the inline
// scripts in the page Vite returned, by hash, instead of opening script-src to 'unsafe-inline'.
function devPagePolicy(page: string) {
  const hashes = [...page.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`)
  return policy.replace("script-src 'self'", ["script-src 'self'", ...new Set(hashes)].join(' '))
}

function proxyDevRequest(devServer: URL, path: string, request: IncomingMessage, response: ServerResponse) {
  return new Promise<void>((resolve, reject) => {
    const upstream = httpRequest({
      hostname: devServer.hostname, port: devServer.port, path, method: 'GET',
      headers: { ...pick(request.headers, devHeaders), host: devServer.host },
    }, reply => {
      reply.once('error', reject)
      const headers = pick(reply.headers, devResponseHeaders)
      if (!/^text\/html\b/i.test(reply.headers['content-type'] ?? '')) {
        response.writeHead(reply.statusCode ?? 502, headers)
        reply.pipe(response)
        reply.once('end', resolve)
        return
      }
      const chunks: Buffer[] = []
      reply.on('data', (chunk: Buffer) => chunks.push(chunk))
      reply.once('end', () => {
        const page = Buffer.concat(chunks)
        response.setHeader('Content-Security-Policy', devPagePolicy(page.toString('utf8')))
        response.writeHead(reply.statusCode ?? 502, { ...headers, 'content-length': page.length }).end(page)
        resolve()
      })
    })
    upstream.once('error', () => reject(new MobileRequestError('The Vite dev server is not running. Restart btd -Dev.', 502)))
    upstream.end()
  })
}

async function readArgs(request: IncomingMessage): Promise<unknown[]> {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) throw new MobileRequestError('Send JSON.', 415)
  if (request.headers['transfer-encoding']) throw new MobileRequestError('Send a request with a fixed length.', 413)
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  let value: unknown
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new MobileRequestError('Invalid JSON.') }
  if (!Array.isArray(value) || value.length > 1) throw new MobileRequestError('Invalid arguments.')
  return value
}

export async function createMobileHttp(directory: string, run: MobileRequest, access: MobileAccess, { devServer: devServerUrl }: { devServer?: string } = {}) {
  const devServer = devServerUrl ? new URL(devServerUrl) : undefined
  if (devServer && (devServer.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(devServer.hostname))) {
    throw new Error('The mobile dev server must be a local HTTP address.')
  }
  // Read the built phone UI on demand and reload it when mobile.html changes, so a rebuild
  // while the app is open never leaves phones with a page whose hashed assets were deleted.
  type Asset = { file: string; type: string; compressed?: Promise<Buffer> }
  type Bundle = { stamp: string; html: Buffer; assets: Map<string, Asset> }
  let bundle: Bundle | undefined
  let loading: { stamp: string; promise: Promise<Bundle> } | undefined
  async function loadBundle(stamp: string): Promise<Bundle> {
    const html = await readFile(join(directory, 'mobile.html'))
    const assets: Bundle['assets'] = new Map()
    assets.set('/budget-terminal-icon.png', { file: join(directory, 'budget-terminal-icon.png'), type: 'image/png' })
    assets.set('/manifest.webmanifest', { file: join(directory, 'manifest.webmanifest'), type: 'application/manifest+json' })
    assets.set('/mobile-boot.js', { file: join(directory, 'mobile-boot.js'), type: 'text/javascript' })
    return { stamp, html, assets }
  }
  async function currentBundle(): Promise<Bundle | undefined> {
    const info = await stat(join(directory, 'mobile.html')).catch(() => undefined)
    if (!info) return undefined
    const stamp = `${info.mtimeMs}:${info.size}`
    if (bundle?.stamp === stamp) return bundle
    if (loading?.stamp !== stamp) {
      const promise = loadBundle(stamp)
      loading = { stamp, promise }
      promise.then(next => { if (loading?.promise === promise) { bundle = next; loading = undefined } },
        () => { if (loading?.promise === promise) loading = undefined })
    }
    return loading.promise.catch(() => undefined)
  }
  if (!devServer) await currentBundle()
  // Hashed build files are looked up by name rather than from a listing taken once, so files
  // written later in a rebuild are found. The name pattern rules out paths outside assets/.
  function assetFor(files: Bundle, path: string): Asset | undefined {
    const known = files.assets.get(path)
    if (known || !path.startsWith('/assets/')) return known
    const name = path.slice('/assets/'.length)
    const extension = name.split('.').at(-1) ?? ''
    if (!/^[a-z\d_-][a-z\d_.-]*$/i.test(name) || !Object.hasOwn(contentTypes, extension)) return undefined
    const entry: Asset = { file: join(directory, 'assets', name), type: contentTypes[extension] }
    if (files.assets.size < 4096) files.assets.set(path, entry)
    return entry
  }
  const subscribers = new Map<ServerResponse, IncomingMessage>()
  const directSources = new WeakMap<Socket, string>()
  // Short polling keeps provider waits off Safari's limited HTTP connections.
  // Results are session-only, authenticated, origin-bound and bounded in memory.
  const jobs = new Map<string, { origin: string; expires: number; result?: { status: number; type: string; body: Buffer } }>()
  let resultBytes = 0
  const discardJob = (id: string) => {
    resultBytes -= jobs.get(id)?.result?.body.length ?? 0
    jobs.delete(id)
  }
  const errorResult = (error: unknown) => ({
    status: error instanceof MobileRequestError ? error.status : 500,
    type: 'application/json',
    body: Buffer.from(JSON.stringify({ message: error instanceof MobileRequestError ? error.message : 'Budget Terminal could not complete this request.' })),
  })
  function localPreview(request: IncomingMessage, token: string) {
    const header = request.headers[LOCAL_MOBILE_HEADER]
    const presented = typeof header === 'string' ? Buffer.from(header) : Buffer.alloc(0)
    const expected = Buffer.from(token)
    const host = `127.0.0.1:${request.socket.localPort}`
    return request.headers.host === host && presented.length === expected.length && timingSafeEqual(presented, expected)
      ? `http://${host}` : null
  }
  function authorizedOrigin(request: IncomingMessage) {
    if ('localToken' in access) return localPreview(request, access.localToken)
    const tailnet = access.getTailnet()
    const source = directSources.get(request.socket)
    if (source) {
      const route = tailnet?.direct
      return route?.owners.has(source) && request.headers.host === new URL(route.origin).host ? route.origin : null
    }
    return tailnet?.serving && request.headers.host === new URL(tailnet.origin).host &&
      request.headers['tailscale-user-login'] === tailnet.login && request.headers['x-forwarded-proto'] === 'https'
      ? tailnet.origin : null
  }
  let pending = 0
  let graceRequests = 0
  let bodyBytes = 0
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000, maxHeaderSize: 16_384 }, (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Content-Security-Policy', policy)
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    response.setHeader('X-Frame-Options', 'DENY')
    void (async () => {
      const origin = authorizedOrigin(request)
      if (!origin) {
        if ('getTailnet' in access) access.onRefused?.()
        const message = 'localToken' in access ? 'Open the Budget Terminal mobile window.'
          : 'Connect to Tailscale with the same account as the Budget Terminal computer.'
        response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message)
        return
      }
      const path = request.url ?? ''
      if (request.method === 'GET') {
        if (path.startsWith('/api/results/')) {
          if (request.headers['x-budget-terminal'] !== 'mobile' || request.headers['sec-fetch-site'] === 'cross-site') throw new MobileRequestError('Open Budget Terminal from its original page.', 403)
          const id = path.slice('/api/results/'.length)
          const job = jobs.get(id)
          if (!job || job.origin !== origin || job.expires < Date.now()) throw new MobileRequestError('This mobile request expired. Refresh the page.', 404)
          if (!job.result) response.writeHead(202, { 'Content-Type': 'application/json' }).end('{}')
          else {
            discardJob(id)
            await sendData(request, response, job.result)
          }
          return
        }
        const files = devServer ? undefined : await currentBundle()
        if (path === '/' && !devServer) {
          if (!files) {
            // A build is replacing the phone UI. Refresh shortly instead of showing a broken page.
            response.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '3' }).end(updatingPage)
            return
          }
          response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(files.html)
          return
        }
        if (path === '/api/events' && request.headers['sec-fetch-site'] !== 'cross-site' && request.headers.accept === 'text/event-stream') {
          if (subscribers.size >= 12) throw new MobileRequestError('Too many open mobile tabs.', 503)
          response.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
          response.write('retry: 5000\n\n')
          subscribers.set(response, request)
          response.once('close', () => subscribers.delete(response))
          return
        }
        // Source modules such as /api/client.ts are Vite paths; only the RPC routes above stay local.
        if (devServer && path !== '/api/events' && !path.startsWith('/api/call/')) {
          await proxyDevRequest(devServer, path === '/' ? '/mobile.html' : path, request, response)
          return
        }
        const asset = files && assetFor(files, path)
        if (asset) {
          const bytes = await readFile(asset.file).catch(() => undefined)
          if (!bytes) {
            // Deleted by a rebuild. Short-lived and uncached, so the page's reload gets the new build.
            response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Budget Terminal was updated. Reload this page.')
            return
          }
          if (path.startsWith('/assets/')) response.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
          if (/\.(js|css|json|svg|wasm)$/.test(path)) {
            response.setHeader('Vary', 'Accept-Encoding')
            if (acceptsGzip(request)) {
              const compressed = asset.compressed ??= compress(bytes)
              compressed.catch(() => { if (asset.compressed === compressed) asset.compressed = undefined })
              response.writeHead(200, { 'Content-Type': asset.type, 'Content-Encoding': 'gzip' }).end(await compressed)
              return
            }
          }
          response.writeHead(200, { 'Content-Type': asset.type }).end(bytes)
          return
        }
        if (!files && !devServer && !path.startsWith('/api/')) {
          throw new MobileRequestError('Budget Terminal is updating. Reload this page shortly.', 503)
        }
      }
      if (request.method !== 'POST' || !path.startsWith('/api/call/')) throw new MobileRequestError('Not found.', 404)
      if (request.headers.origin !== origin || request.headers['x-budget-terminal'] !== 'mobile') {
        throw new MobileRequestError('Open Budget Terminal from its original page.', 403)
      }
      const channel = path.slice('/api/call/'.length)
      if (!/^[a-zA-Z0-9:-]{1,80}$/.test(channel)) throw new MobileRequestError('Invalid route.')
      const length = Number(request.headers['content-length'] ?? 0)
      if (!Number.isSafeInteger(length) || length > MOBILE_BODY_LIMIT) throw new MobileRequestError('Request is too large.', 413)
      if (pending >= 512 || bodyBytes + length > 24_000_000) throw new MobileRequestError('Budget Terminal is busy. Try again shortly.', 503)
      pending++
      bodyBytes += length
      try {
        const args = await readArgs(request)
        if (request.headers.prefer === 'respond-async') {
          if (jobs.size >= 512) throw new MobileRequestError('Budget Terminal is busy. Try again shortly.', 503)
          const id = randomUUID()
          const job: { origin: string; expires: number; result?: { status: number; type: string; body: Buffer } } = { origin, expires: Date.now() + 1_800_000 }
          jobs.set(id, job)
          const collectLater = () => {
            if (!response.headersSent && !response.destroyed) response.writeHead(202, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id }))
          }
          let grace: ReturnType<typeof setTimeout> | undefined
          if (graceRequests >= MAX_GRACE_REQUESTS) collectLater()
          else {
            graceRequests++
            grace = setTimeout(() => { grace = undefined; graceRequests--; collectLater() }, ASYNC_GRACE_MS)
          }
          try {
            const result = await run(channel, args)
            job.result = result instanceof MobileDownload
              ? { status: 200, type: result.contentType, body: result.body }
              : { status: 200, type: 'application/json', body: Buffer.from(JSON.stringify(result ?? null)) }
          } catch (error) { job.result = errorResult(error) }
          if (grace) {
            clearTimeout(grace)
            graceRequests--
            // Disconnecting discarded this request; its browser was not told an id to collect.
            if (jobs.get(id) !== job || authorizedOrigin(request) !== origin) {
              jobs.delete(id)
              throw new MobileRequestError('Mobile access changed. Reopen Budget Terminal.', 403)
            }
            jobs.delete(id)
            await sendData(request, response, job.result)
            return
          }
          if (jobs.get(id) !== job) return
          if (resultBytes + job.result.body.length > 64_000_000) job.result = errorResult(new MobileRequestError('Mobile results are too large. Refresh the page.', 503))
          resultBytes += job.result.body.length
          job.expires = Date.now() + 120_000
          return
        }
        const result = await run(channel, args)
        if (authorizedOrigin(request) !== origin) throw new MobileRequestError('Mobile access changed. Reopen Budget Terminal.', 403)
        await sendData(request, response, result instanceof MobileDownload ? { status: 200, type: result.contentType, body: result.body }
          : { status: 200, type: 'application/json', body: Buffer.from(JSON.stringify(result ?? null)) })
      } finally {
        pending--
        bodyBytes -= length
      }
    })().catch(error => {
      if (response.headersSent || response.destroyed) { response.destroy(); return }
      const status = error instanceof MobileRequestError ? error.status : 500
      const message = error instanceof MobileRequestError ? error.message : 'Budget Terminal could not complete this request.'
      response.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' }).end(JSON.stringify({ message }))
    })
  })
  // Upgraded sockets leave the HTTP server's connection list, so close them explicitly.
  const tunnels = new Set<Socket>()
  const track = (socket: Socket) => {
    tunnels.add(socket)
    socket.once('close', () => tunnels.delete(socket))
  }
  if (devServer) server.on('upgrade', (request: IncomingMessage, socket: Socket, head: Buffer) => {
    track(socket)
    socket.once('error', () => socket.destroy())
    const origin = authorizedOrigin(request)
    const protocol = request.headers['sec-websocket-protocol']
    if (!origin || request.headers.origin !== origin || (protocol !== 'vite-hmr' && protocol !== 'vite-ping')) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    const upstream = httpRequest({
      hostname: devServer.hostname, port: devServer.port, path: request.url, method: 'GET',
      headers: { ...pick(request.headers, devUpgradeHeaders), host: devServer.host, origin: devServer.origin },
    })
    upstream.once('upgrade', (reply, upstreamSocket, upstreamHead) => {
      track(upstreamSocket)
      if (socket.destroyed) { upstreamSocket.destroy(); return }
      const lines = [`HTTP/1.1 101 ${reply.statusMessage || 'Switching Protocols'}`]
      for (let index = 0; index < reply.rawHeaders.length; index += 2) lines.push(`${reply.rawHeaders[index]}: ${reply.rawHeaders[index + 1]}`)
      socket.write(`${lines.join('\r\n')}\r\n\r\n`)
      if (upstreamHead.length) socket.write(upstreamHead)
      if (head.length) upstreamSocket.write(head)
      upstreamSocket.once('error', () => socket.destroy())
      upstreamSocket.once('close', () => socket.destroy())
      socket.once('close', () => upstreamSocket.destroy())
      upstreamSocket.pipe(socket).pipe(upstreamSocket)
    })
    upstream.once('response', reply => {
      socket.end(`HTTP/1.1 ${reply.statusCode ?? 502} ${reply.statusMessage ?? ''}\r\nConnection: close\r\n\r\n`)
      reply.resume()
    })
    upstream.once('error', () => socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'))
    upstream.end()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen('localToken' in access ? 0 : access.port ?? MOBILE_HTTP_PORT, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const direct = 'getTailnet' in access && access.directPort !== undefined ? await startMobileDirect(() => access.getTailnet()?.direct, (socket, address) => {
    directSources.set(socket, address)
    server.emit('connection', socket)
  }, access.directPort).catch(() => undefined) : undefined
  const disconnect = () => {
    jobs.clear()
    resultBytes = 0
    for (const response of subscribers.keys()) response.end()
    subscribers.clear()
  }
  const send = (response: ServerResponse, request: IncomingMessage, event: string) => {
    if (!authorizedOrigin(request)) response.end()
    else if (response.writableLength > 262_144) response.destroy()
    else response.write(event)
  }
  const broadcast = (channel: string, payload?: unknown) => {
    if (!subscribers.size) return
    const event = `data: ${JSON.stringify({ channel, payload })}\n\n`
    for (const [response, request] of subscribers) send(response, request, event)
  }
  const heartbeat = setInterval(() => {
    for (const [id, job] of jobs) if (job.expires < Date.now()) discardJob(id)
    for (const [response, request] of subscribers) send(response, request, ': ping\n\n')
  }, 15_000)
  heartbeat.unref()
  return {
    port: (server.address() as { port: number }).port, directPort: direct?.port, broadcast, disconnect,
    close: async () => {
      clearInterval(heartbeat)
      disconnect()
      const closed = new Promise<void>(resolve => server.close(() => resolve()))
      server.closeAllConnections()
      for (const socket of tunnels) socket.destroy()
      await Promise.all([closed, direct?.close()])
    },
  }
}
