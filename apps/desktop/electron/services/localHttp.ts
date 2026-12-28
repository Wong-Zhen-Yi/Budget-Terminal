import { execFile } from 'node:child_process'
import { timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, Server } from 'node:http'
import { win32 } from 'node:path'
import { promisify } from 'node:util'

/** Listen on this computer only and return the port. */
export function listenOnLoopback(server: Server, port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve((server.address() as { port: number }).port)
    })
  })
}

/** A web page cannot pass: it sends an Origin, and a rebound name sends its own Host. */
export function isLocalRequest(request: IncomingMessage, port: number): boolean {
  return request.headers.origin === undefined && request.headers.host === `127.0.0.1:${port}`
}

export function hasBearerToken(request: IncomingMessage, token: string): boolean {
  const expected = Buffer.from(`Bearer ${token}`)
  const actual = Buffer.from(request.headers.authorization ?? '')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** The request body, or null when it is larger than `maximum` bytes. */
export async function readBody(request: IncomingMessage, maximum: number): Promise<Buffer | null> {
  if (Number(request.headers['content-length'] ?? 0) > maximum) { request.resume(); return null }
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > maximum) { request.resume(); return null }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** Create the folder for a runtime descriptor, readable only by this user. */
export async function preparePrivateDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if (process.platform === 'win32') {
    const execute = promisify(execFile)
    // Full paths: Git Bash and similar shells put a different whoami first on PATH.
    const system = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
    const { stdout } = await execute(win32.join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { windowsHide: true })
    const sid = stdout.match(/S-1-[\d-]+/)?.[0]
    if (!sid) throw new Error('Could not identify the runtime descriptor owner.')
    await execute(win32.join(system, 'icacls.exe'), [directory, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`], { windowsHide: true })
  } else await chmod(directory, 0o700)
}

/** Write the port and token a local client needs. Its folder must be private already. */
export async function writeRuntimeDescriptor(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600 })
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}
