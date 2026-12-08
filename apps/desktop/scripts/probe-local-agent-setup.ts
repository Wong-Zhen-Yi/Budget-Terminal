import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'

import { ollamaServeLaunchEnv } from '../electron/services/ollamaClient.js'
import {
  createLocalAgentSetup, describeOllamaPull, downloadOfficialFile, hasRecommendedModel, isOfficialOllamaDownload,
  localAgentPackagePlan, ollamaArchiveEntryAllowed, ollamaNeedsRocm,
} from '../electron/services/localAgentSetup.js'

const nvidia = { devices: [{ name: 'NVIDIA GeForce RTX 4070', vendorId: '10de' }], failed: false }
const integrated = { devices: [{ name: 'Intel(R) UHD Graphics 770', vendorId: '8086' }], failed: false }
const amd = { devices: [{ name: 'AMD Radeon RX 7800 XT', vendorId: '1002' }], failed: false }

assert.equal(isOfficialOllamaDownload('https://ollama.com/download/ollama-linux-amd64.tar.zst'), true)
assert.equal(isOfficialOllamaDownload('https://github.com/ollama/ollama/releases/download/v0.40.21/ollama-linux-amd64.tar.zst'), true)
assert.equal(isOfficialOllamaDownload('https://release-assets.githubusercontent.com/github-production-release-asset/1'), true)
assert.equal(isOfficialOllamaDownload('http://ollama.com/download/ollama-linux-amd64.tar.zst'), false)
assert.equal(isOfficialOllamaDownload('https://user:pass@ollama.com/download/ollama-linux-amd64.tar.zst'), false)
assert.equal(isOfficialOllamaDownload('https://evil.example/download/ollama-linux-amd64.tar.zst'), false)
assert.equal(isOfficialOllamaDownload('https://ollama.com/install.sh'), false)
await assert.rejects(() => downloadOfficialFile('https://evil.example/ollama', '/tmp/budget-terminal-ollama-rejected', new AbortController().signal, () => {}, async () => {
  throw new Error('A refused host must not be fetched')
}), /official site/)
await assert.rejects(() => downloadOfficialFile('https://ollama.com/download/ollama-linux-amd64.tar.zst', '/tmp/budget-terminal-ollama-rejected', new AbortController().signal, () => {}, async () => ({
  ok: true, status: 200, url: 'https://evil.example/payload', headers: new Headers(), body: new ReadableStream(),
})), /left the official Ollama site/)

const linux = localAgentPackagePlan('linux', 'x64', false)
const linuxAmd = localAgentPackagePlan('linux', 'arm64', true)
const windows = localAgentPackagePlan('win32', 'x64', false)
assert.deepEqual(linux?.map(file => file.url), ['https://ollama.com/download/ollama-linux-amd64.tar.zst'])
assert.deepEqual(linuxAmd?.map(file => file.url), [
  'https://ollama.com/download/ollama-linux-arm64.tar.zst',
  'https://ollama.com/download/ollama-linux-arm64-rocm.tar.zst',
])
assert.equal(windows?.[0].kind, 'installer')
assert.equal(localAgentPackagePlan('linux', 'ia32', false), null)
assert.equal(ollamaNeedsRocm(amd.devices), true)
assert.equal(ollamaNeedsRocm(nvidia.devices), false)
assert.equal(ollamaArchiveEntryAllowed('bin/ollama', 'archive'), true)
assert.equal(ollamaArchiveEntryAllowed('lib/ollama/libggml.so', 'archive'), true)
assert.equal(ollamaArchiveEntryAllowed('../etc/passwd', 'archive'), false)
assert.equal(ollamaArchiveEntryAllowed('/etc/passwd', 'archive'), false)
assert.equal(ollamaArchiveEntryAllowed('Ollama.app/Contents/Resources/ollama', 'zip'), true)
assert.equal(ollamaArchiveEntryAllowed('bin/ollama', 'zip'), false)
assert.equal(describeOllamaPull({ status: 'downloading', completed: 1, total: 4 }), 'Downloading Qwen3 8B… 25%')
assert.equal(hasRecommendedModel(['qwen3:8b']), true)
assert.equal(hasRecommendedModel(['llama3.1:8b']), false)

const library = ollamaServeLaunchEnv('/home/me/.local/bin/ollama', new URL('http://127.0.0.1:11434/'), {
  PATH: '/usr/bin', LD_LIBRARY_PATH: '/opt/lib', ANTHROPIC_API_KEY: 'secret', OPENAI_API_KEY: 'secret',
}, file => file === '/home/me/.local/lib/ollama')
assert.equal(library.LD_LIBRARY_PATH, '/home/me/.local/lib/ollama:/opt/lib')
assert.equal(library.ANTHROPIC_API_KEY, undefined)
assert.equal(library.OPENAI_API_KEY, undefined)
assert.equal(library.OLLAMA_HOST, '127.0.0.1:11434')

const home = await mkdtemp(path.join(tmpdir(), 'budget-terminal-local-agent-'))
try {
  const binary = path.join(home, '.local', 'bin', 'ollama')
  let up = false
  let names: string[] = []
  const downloads: string[] = []
  let extracted = false
  const started: string[] = []
  const locate = () => existsSync(binary) ? binary : null
  const extract = async (_archive: string, dest: string) => {
    extracted = true
    await mkdir(path.join(dest, 'bin'), { recursive: true })
    await mkdir(path.join(dest, 'lib', 'ollama'), { recursive: true })
    await writeFile(path.join(dest, 'bin', 'ollama'), 'ollama')
    await writeFile(path.join(dest, 'lib', 'ollama', 'libggml.so'), 'lib')
  }
  const blocked = createLocalAgentSetup({
    platform: 'linux', arch: 'x64', home, gpus: async () => integrated, locate,
    download: async () => { downloads.push('blocked') },
    extract, startServer: () => { started.push('blocked') },
  })
  await blocked.configure('install')
  const refused = await settle(blocked)
  assert.equal(refused.phase, 'idle')
  assert.match(refused.error ?? '', /discrete GPU/)
  assert.equal(downloads.length, 0)
  assert.equal(existsSync(binary), false)

  const unsafeDownloads: string[] = []
  let unsafeExtract = false
  const unsafe = createLocalAgentSetup({
    platform: 'linux', arch: 'x64', home, gpus: async () => nvidia, locate,
    download: async url => { unsafeDownloads.push(url) },
    listArchive: async () => ['../etc/passwd'],
    extract: async () => { unsafeExtract = true },
    ping: async () => false,
  })
  await unsafe.configure('install')
  const rejected = await settle(unsafe)
  assert.match(rejected.error ?? '', /unexpected path/)
  assert.equal(unsafeExtract, false)
  assert.equal(unsafeDownloads.length, 1)
  assert.equal(isOfficialOllamaDownload(unsafeDownloads[0]), true)
  assert.equal(existsSync(binary), false)

  let hanging = 0
  const hangingSetup = createLocalAgentSetup({
    platform: 'linux', arch: 'x64', home, gpus: async () => nvidia, locate,
    download: (_url, _dest, signal) => {
      hanging += 1
      return new Promise((_resolve, reject) => {
        const abort = () => {
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        }
        if (signal.aborted) { abort(); return }
        signal.addEventListener('abort', abort, { once: true })
      })
    },
    listArchive: async () => ['bin/ollama'],
    extract, ping: async () => up,
  })
  const first = await hangingSetup.configure('install')
  assert.equal(first.phase, 'installing')
  const deadline = Date.now() + 1000
  while (hanging < 1 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
  const second = await hangingSetup.configure('install')
  assert.equal(second.phase, 'installing')
  assert.equal(hanging, 1, 'A second Install must not start another download')
  await hangingSetup.configure('cancel')
  const cancelled = await settle(hangingSetup)
  assert.match(cancelled.error ?? '', /cancelled/i)
  assert.equal(cancelled.phase, 'idle')
  await assert.rejects(() => hangingSetup.configure({ model: 'llama3' }), /Choose Install Ollama/)

  const setup = createLocalAgentSetup({
    platform: 'linux', arch: 'x64', home, gpus: async () => nvidia, locate,
    download: async url => { downloads.push(url) },
    listArchive: async () => ['bin/ollama', 'lib/ollama/libggml.so'],
    extract,
    ping: async () => up,
    tags: async () => names,
    startServer: file => { started.push(file); up = true },
    pullModel: async (_endpoint, _signal, onProgress) => {
      onProgress('Downloading Qwen3 8B… 40%')
      names = ['qwen3:8b']
    },
  })
  await setup.configure('install')
  const installed = await settle(setup)
  assert.equal(installed.error, undefined)
  assert.equal(installed.installed, true)
  assert.equal(installed.running, true)
  assert.equal(installed.model, null)
  assert.equal(existsSync(binary), true)
  assert.equal(existsSync(path.join(home, '.local', 'lib', 'ollama', 'libggml.so')), true)
  assert.equal(extracted, true)
  assert.deepEqual(downloads, ['https://ollama.com/download/ollama-linux-amd64.tar.zst'])
  assert.equal(started.at(-1), binary)
  const progress: string[] = []
  const pulling = createLocalAgentSetup({
    platform: 'linux', arch: 'x64', home, gpus: async () => nvidia, locate,
    ping: async () => true,
    tags: async () => names,
    pullModel: async (_endpoint, _signal, onProgress) => {
      onProgress('Downloading Qwen3 8B… 40%')
      progress.push('pull')
      names = ['qwen3:8b']
    },
    download: async () => { throw new Error('Download model must not download the installer again') },
  })
  const mid = await pulling.configure('pull')
  assert.equal(mid.phase, 'pulling')
  const ready = await settle(pulling)
  assert.equal(ready.model, 'qwen3:8b')
  assert.equal(ready.running, true)
  assert.match(ready.summary, /Ready/)
  assert.deepEqual(progress, ['pull'])

  const amdDownloads: string[] = []
  const amdHome = path.join(home, 'amd')
  const amdBinary = path.join(amdHome, '.local', 'bin', 'ollama')
  const amdSetup = createLocalAgentSetup({
    platform: 'linux', arch: 'x64', home: amdHome, gpus: async () => amd,
    locate: () => existsSync(amdBinary) ? amdBinary : null,
    download: async url => { amdDownloads.push(url) },
    listArchive: async () => ['bin/ollama', 'lib/ollama/libggml.so'],
    extract, ping: async () => true, startServer: () => {},
  })
  await amdSetup.configure('install')
  const amdReady = await settle(amdSetup)
  assert.equal(amdReady.installed, true, amdReady.error ?? 'AMD install failed')
  assert.deepEqual(amdDownloads, [
    'https://ollama.com/download/ollama-linux-amd64.tar.zst',
    'https://ollama.com/download/ollama-linux-amd64-rocm.tar.zst',
  ])

  let installedExe = false
  const windowsOrder: string[] = []
  const windowsSetup = createLocalAgentSetup({
    platform: 'win32', arch: 'x64', home, gpus: async () => nvidia,
    locate: () => installedExe ? 'C:\\Users\\me\\AppData\\Local\\Programs\\Ollama\\ollama.exe' : null,
    download: async url => { windowsOrder.push(url) },
    verifyInstaller: async () => { windowsOrder.push('verify') },
    runInstaller: async () => { windowsOrder.push('run'); installedExe = true },
    ping: async () => true,
    startServer: file => { windowsOrder.push(file) },
  })
  await windowsSetup.configure('install')
  const windowsReady = await settle(windowsSetup)
  assert.equal(windowsReady.installed, true, windowsReady.error ?? 'Windows install failed')
  assert.equal(windowsReady.running, true)
  assert.deepEqual(windowsOrder, [
    'https://ollama.com/download/OllamaSetup.exe',
    'verify',
    'run',
  ])

  const macHome = path.join(home, 'mac')
  const macLink = path.join(macHome, '.local', 'bin', 'ollama')
  const macSetup = createLocalAgentSetup({
    platform: 'darwin', arch: 'arm64', home: macHome, gpus: async () => nvidia,
    locate: () => existsSync(macLink) ? macLink : null,
    download: async () => {},
    listArchive: async () => ['Ollama.app/Contents/Resources/ollama'],
    extract: async (_archive, dest) => {
      const file = path.join(dest, 'Ollama.app', 'Contents', 'Resources', 'ollama')
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, 'ollama')
    },
    ping: async () => true,
    startServer: () => {},
  })
  await macSetup.configure('install')
  const macReady = await settle(macSetup)
  assert.equal(macReady.installed, true, macReady.error ?? 'macOS install failed')
  assert.equal(existsSync(path.join(macHome, 'Applications', 'Ollama.app', 'Contents', 'Resources', 'ollama')), true)
  assert.equal(existsSync(macLink), true)
} finally {
  await rm(home, { recursive: true, force: true })
}

async function settle(setup: ReturnType<typeof createLocalAgentSetup>) {
  const deadline = Date.now() + 2000
  let status = await setup.status()
  while (status.phase !== 'idle' && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10))
    status = await setup.status()
  }
  assert.equal(status.phase, 'idle', status.error ?? status.progress)
  return status
}

console.log('PASS: local agent setup downloads only official Ollama builds and pulls qwen3:8b from Labs')
