import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { chmod, copyFile, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { downloadFile, type DownloadOptions } from './download.js'

/** The llama.cpp build Hermes Agent pins (pm/lock.json; see NOTICE), with the same checksums. */

export type EngineBackend = 'cuda' | 'vulkan' | 'metal'
export const ENGINE_TAG = 'b12969'
export interface EngineArtifact { url: string; sha256: string }

const release = (name: string, sha256: string): EngineArtifact => ({ url: `https://github.com/ggml-org/llama.cpp/releases/download/${ENGINE_TAG}/${name}`, sha256 })
const gompX64: EngineArtifact = { url: 'https://archive.ubuntu.com/ubuntu/pool/main/g/gcc-12/libgomp1_12-20220319-1ubuntu1_amd64.deb', sha256: '8627999dd5f3d38473774ce7924a62af9a2840b2238bc52611e38257bc140b5d' }
const gompArm: EngineArtifact = { url: 'https://ports.ubuntu.com/ubuntu-ports/pool/main/g/gcc-12/libgomp1_12-20220319-1ubuntu1_arm64.deb', sha256: 'c1719335234ccdef7558e97b37b1f6baf069911ce2f26d2789336051a7c929cd' }
const vcX64: EngineArtifact = { url: 'https://download.visualstudio.microsoft.com/download/pr/3984a6ef-2ffc-4c07-962e-bf9e9b862819/24a1c8dba0376d9b008ac2ba430d13c06664fc6f163511fd7866485030e289af/Microsoft.VC.14.51.CRT.Redist.X64.base.vsix', sha256: '24a1c8dba0376d9b008ac2ba430d13c06664fc6f163511fd7866485030e289af' }
const vcArm: EngineArtifact = { url: 'https://download.visualstudio.microsoft.com/download/pr/3984a6ef-2ffc-4c07-962e-bf9e9b862819/4090d939c83e50ba36a3023bd46c7ea622082fadd88a42bd0a9bba445ff710c8/Microsoft.VC.14.51.CRT.Redist.ARM64.base.vsix', sha256: '4090d939c83e50ba36a3023bd46c7ea622082fadd88a42bd0a9bba445ff710c8' }

const ARTIFACTS: Record<EngineBackend, Record<string, EngineArtifact[]>> = {
  cuda: {
    'linux-x64': [release('llama-b12969-bin-ubuntu-cuda-13.5-x64.tar.gz', 'bbdfa1bd5bf4dd879d522d209f6ea125c96ca9ab5df790ce1f63e2ad6f08c636'), release('cudart-llama-b12969-bin-ubuntu-cuda-13.5-x64.tar.gz', '943dc0fdd2fe3118c9aa81d868f1bdf22065195acc47038a65f6447c7b9e6031'), gompX64],
    'linux-arm64': [release('llama-b12969-bin-ubuntu-cuda-13.5-arm64.tar.gz', '4e7d0d69608bbf77483c2aac2467954cae470ad8c1888fdee03ed7bce10a7c48'), release('cudart-llama-b12969-bin-ubuntu-cuda-13.5-arm64.tar.gz', 'b56484991c53b766871eb243caa7e057bcbeae857d36709fc4fde55c0d00012e'), gompArm],
    'win32-x64': [release('llama-b12969-bin-win-cuda-13.5-x64.zip', '47f40ffa82e8cff8ce8f9d05e98662485ce3c4a6ebe780e7931e4827509af07b'), release('cudart-llama-bin-win-cuda-13.5-x64.zip', 'c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba'), vcX64],
    'win32-arm64': [release('llama-b12969-bin-win-cuda-13.5-arm64.zip', '287c72b2f9a0458470e65eadd002f38804535a8b829d0b8e220fe317b6f3faba'), release('cudart-llama-bin-win-cuda-13.5-arm64.zip', 'f89e7b2457f627d052dd99f42205ddfd01964454809754cdc649cffc74320dca'), vcArm],
  },
  vulkan: {
    'linux-x64': [release('llama-b12969-bin-ubuntu-vulkan-x64.tar.gz', '0c2a4668bb8d1dc2cf968796620966e73faaae23dc652b279cc718fa538e3da0'), gompX64],
    'linux-arm64': [release('llama-b12969-bin-ubuntu-vulkan-arm64.tar.gz', '26d20d0bbfa1b2cd758107dbf92551f497f7e2247d4245daa0ac30530e594b0f'), gompArm],
    'win32-x64': [release('llama-b12969-bin-win-vulkan-x64.zip', '3fee05b4c7123a20a4a4c314b117ad87c31191565ed5baf84af90ee0766a344f'), vcX64],
  },
  metal: { 'darwin-arm64': [release('llama-b12969-bin-macos-arm64.tar.gz', 'e0cc727cd259ab9d6019c42fac923bada1ea6b99399922ee80b0ade3f4ed61f9')] },
}

/** The files one backend needs on this platform, or null when there is no build. */
export function engineArtifacts(backend: EngineBackend, platform: NodeJS.Platform = process.platform, arch: string = process.arch): EngineArtifact[] | null {
  return ARTIFACTS[backend][`${platform}-${arch}`] ?? null
}

const serverName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
const engineDir = (root: string, backend: EngineBackend) => path.join(root, 'engine', `${backend}-${ENGINE_TAG}`)

/** Hermes Agent's tool store, where its package manager unpacks llama.cpp. */
export const hermesTools = () => path.join(process.env.HERMES_HOME || path.join(homedir(), '.hermes'), 'tools')

/**
 * The llama-server Hermes already installed, when it is this exact build: Hermes records each package in its store's
 * facts.json with the checksums of the files it unpacked, and those must be the ones pinned here. It is used in place
 * and never changed, moved or deleted.
 */
export function hermesEngine(backend: EngineBackend, tools: string = hermesTools(), platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  const artifacts = engineArtifacts(backend, platform, arch)
  if (!artifacts) return null
  try {
    const facts = JSON.parse(readFileSync(path.join(tools, 'facts.json'), 'utf8').replace(/^\uFEFF/, '')) as { packages?: Record<string, { entry?: unknown; target?: unknown; version?: unknown; artifacts?: unknown }> }
    const row = facts.packages?.[`llamacpp-${backend}`]
    if (!row || row.target !== `${platform}-${arch}` || `b${String(row.version)}` !== ENGINE_TAG) return null
    if (typeof row.entry !== 'string' || !/^[\w.+-]+$/.test(row.entry) || !Array.isArray(row.artifacts)) return null
    const wanted = artifacts.map(artifact => artifact.sha256).sort()
    const have = row.artifacts.map(String).sort()
    if (wanted.length !== have.length || wanted.some((sha, index) => sha !== have[index])) return null
    const binary = path.join(tools, row.entry, platform === 'win32' ? 'llama-server.exe' : 'llama-server')
    return existsSync(binary) ? binary : null
  } catch { return null }
}

/** The installed llama-server, or null: this app's own copy, else the identical build Hermes installed. The marker is written only after the program started once. */
export function installedEngine(root: string, backend: EngineBackend, tools: string = hermesTools()): string | null {
  const binary = path.join(engineDir(root, backend), serverName)
  if (existsSync(binary) && existsSync(path.join(engineDir(root, backend), '.ready'))) return binary
  return hermesEngine(backend, tools)
}

/** Credentials never reach the engine. It talks only to this app. */
export function engineEnvironment(environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment).filter(([key]) => !/_API_KEY|_TOKEN|_SECRET|PASSWORD|_CREDENTIALS|^ELECTRON_RUN_AS_NODE$|^LLAMA_(?:ARG_|API_)/i.test(key)))
}

function command(program: string, args: string[], signal: AbortSignal, cwd?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: 'ignore', windowsHide: true, signal, cwd, env: engineEnvironment() })
    child.once('error', reject)
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${path.basename(program)} exited with code ${code ?? 'unknown'}.`)))
  })
}

async function find(directory: string, wanted: (name: string) => boolean): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  return entries.filter(entry => !entry.isDirectory() && wanted(entry.name)).map(entry => path.join(entry.parentPath, entry.name)).sort()
}

/** The data member of a .deb, which is an `ar` archive. */
async function debData(file: string): Promise<{ name: string; bytes: Buffer }> {
  const handle = await open(file, 'r')
  try {
    const bytes = await handle.readFile()
    if (bytes.toString('latin1', 0, 8) !== '!<arch>\n') throw new Error('The runtime library could not be unpacked.')
    for (let offset = 8; offset + 60 <= bytes.length;) {
      const name = bytes.toString('latin1', offset, offset + 16).trim().replace(/\/$/, '')
      const length = Number(bytes.toString('latin1', offset + 48, offset + 58).trim())
      if (name.startsWith('data.tar')) return { name, bytes: bytes.subarray(offset + 60, offset + 60 + length) }
      offset += 60 + length + (length % 2)
    }
    throw new Error('The runtime library could not be unpacked.')
  } finally { await handle.close() }
}

async function unpack(archive: string, name: string, staged: string, signal: AbortSignal): Promise<void> {
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  const scratch = await mkdtemp(path.join(staged, '.unpack-'))
  try {
    if (name.endsWith('.deb')) {
      const data = await debData(archive)
      const zstd = (zlib as unknown as { zstdDecompressSync?: (input: Buffer) => Buffer }).zstdDecompressSync
      const plain = data.name.endsWith('.zst') && zstd ? zstd(data.bytes) : data.bytes
      const tarball = path.join(scratch, plain === data.bytes ? data.name : 'data.tar')
      await writeFile(tarball, plain)
      await command(tar, ['-xf', tarball, '-C', scratch], signal)
      const library = (await find(scratch, file => file === 'libgomp.so.1' || file.startsWith('libgomp.so.1.')))[0]
      if (!library) throw new Error('The runtime library could not be unpacked.')
      await copyFile(await realpath(library), path.join(staged, 'libgomp.so.1'))
    } else if (name.endsWith('.vsix')) {
      await command(tar, ['-xf', archive, '-C', scratch], signal)
      const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
      for (const library of await find(scratch, file => /\.dll$/i.test(file))) {
        if (new RegExp(`[\\\\/]${arch}[\\\\/]Microsoft\\.VC\\d+\\.CRT[\\\\/][^\\\\/]+$`, 'i').test(library)) await copyFile(library, path.join(staged, path.basename(library).toLowerCase()))
      }
    } else {
      await command(tar, ['-xf', archive, '-C', scratch], signal)
      // The engine and the CUDA libraries each arrive in their own folder; both must sit beside llama-server.
      const server = (await find(scratch, file => file === serverName))[0]
      const library = (await find(scratch, file => /cudart|cublas/i.test(file)))[0]
      const from = path.dirname(server ?? library ?? path.join(scratch, 'missing'))
      for (const entry of await readdir(from)) {
        await rm(path.join(staged, entry), { recursive: true, force: true })
        await rename(path.join(from, entry), path.join(staged, entry))
      }
    }
  } finally { await rm(scratch, { recursive: true, force: true }) }
}

/** Download, verify and unpack the pinned engine. Other engine versions are removed once this one starts. */
export async function installEngine(root: string, backend: EngineBackend, options: Omit<DownloadOptions, 'onProgress'> & { onProgress: (done: number, label: string) => void }): Promise<string> {
  const found = installedEngine(root, backend)
  if (found) return found
  const artifacts = engineArtifacts(backend)
  if (!artifacts) throw new Error('There is no local model runtime for this computer.')
  const downloads = path.join(root, 'downloads')
  let finished = 0
  const files: { file: string; name: string }[] = []
  for (const artifact of artifacts) {
    const name = path.posix.basename(new URL(artifact.url).pathname)
    const file = path.join(downloads, name)
    let received = 0
    await downloadFile({ url: artifact.url, dest: file, sha256: artifact.sha256 }, { ...options, onProgress: done => { received = done; options.onProgress(finished + done, 'Downloading the local model runtime') } })
    finished += received
    files.push({ file, name })
  }
  options.onProgress(finished, 'Installing the local model runtime')
  await mkdir(path.join(root, 'engine'), { recursive: true })
  const staged = await mkdtemp(path.join(root, 'engine', '.staged-'))
  try {
    for (const { file, name } of files) await unpack(file, name, staged, options.signal)
    const binary = path.join(staged, serverName)
    if (process.platform !== 'win32') await chmod(binary, 0o755)
    await command(binary, ['--version'], AbortSignal.any([options.signal, AbortSignal.timeout(60_000)]), staged).catch(error => {
      if (options.signal.aborted) throw error
      throw new Error('The local model runtime was downloaded but did not start on this computer.')
    })
    await writeFile(path.join(staged, '.ready'), ENGINE_TAG)
    const target = engineDir(root, backend)
    await rm(target, { recursive: true, force: true })
    await rename(staged, target)
    for (const entry of await readdir(path.join(root, 'engine'))) {
      if (path.join(root, 'engine', entry) !== target) await rm(path.join(root, 'engine', entry), { recursive: true, force: true }).catch(() => undefined)
    }
    await rm(downloads, { recursive: true, force: true })
  } finally { await rm(staged, { recursive: true, force: true }).catch(() => undefined) }
  return installedEngine(root, backend)!
}
