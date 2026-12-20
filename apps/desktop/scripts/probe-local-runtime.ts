import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { mock } from 'node:test'
import { catalogEntries, catalogFit, catalogPlan, recommendedEntry } from '../electron/services/localRuntime/catalog.js'
import { allowedDownloadHost, downloadFile, partialPath } from '../electron/services/localRuntime/download.js'
import { ENGINE_TAG, engineArtifacts, engineEnvironment, hermesEngine, installedEngine } from '../electron/services/localRuntime/engine.js'
import { Hardware, cudaLoads, linuxRam, parseEngineDevices, parseNvidiaSmi } from '../electron/services/localRuntime/hardware.js'
import { hubFiles } from '../electron/services/localRuntime/huggingFace.js'
import { fitToFreeMemory, launchKeys, nextWindow, planLaunch, refused, type HardwareBudget, type LaunchPlan, type ModelProfile } from '../electron/services/localRuntime/planner.js'
import { IDLE_UNLOAD_MS, LocalRuntime, displayName, localNeedsGpu, type RuntimeOptions } from '../electron/services/localRuntime/runtime.js'
import { LlamaServer, cleanOrphans } from '../electron/services/localRuntime/server.js'

// Offline: no GPU, download or inference. The expected launch settings in the fixture are Hermes Agent's own output.
const directory = await mkdtemp(path.join(tmpdir(), 'budget-local-runtime-'))
const GIB = 2 ** 30
const wait = async (check: () => boolean | Promise<boolean>, label: string) => {
  const until = Date.now() + 10_000
  while (Date.now() < until) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)) }
  assert.fail(`Timed out waiting for ${label}`)
}
try {
  const fixture = JSON.parse(await readFile(new URL('./fixtures/hermes-local-plans.json', import.meta.url), 'utf8'))
  const budgetOf = (vram: number, ram: number, uma = false): HardwareBudget => ({ usableVramBytes: vram * GIB, totalDeviceBytes: vram * GIB, ramAvailableBytes: ram * GIB, uma, gpuName: '', platform: 'linux', gpuPciId: null, commitRoomBytes: null })
  const sorted = (value: Record<string, string>) => Object.fromEntries(Object.entries(value).sort())
  const same = (plan: LaunchPlan, want: any, label: string) => {
    if (want.refused) { assert(refused(plan.decision), `${label}: Hermes refuses it`); return }
    assert(!refused(plan.decision), `${label}: Hermes runs it`)
    assert.deepEqual([plan.decision.window, plan.decision.spillBytes, plan.mtpPrefill, plan.overheadBytes], [want.window, want.spill, want.prefill, want.overhead], label)
  }
  let compared = 0
  for (const machine of fixture.gpus) {
    const budget = budgetOf(machine.vram, machine.ram, !!machine.uma)
    for (const entry of catalogEntries()) {
      const want = machine.models[entry.id]
      const label = `${entry.id} on ${machine.vram}+${machine.ram} GB`
      const plan = catalogPlan(entry, budget)
      same(plan, want, label)
      assert.equal(catalogFit(entry, budget), want.fit, label)
      if (!refused(plan.decision)) assert.deepEqual(sorted(launchKeys(plan.profile, plan.decision, { mtp: entry.mtp || !!entry.mtp_head, mtpPrefill: plan.mtpPrefill, mtpDepth: entry.mtp_draft_depth, uma: budget.uma })), sorted(want.keys), label)
      compared++
    }
    assert.equal(recommendedEntry(budget, ENGINE_TAG)?.id ?? null, machine.recommended, `The recommendation on ${machine.vram}+${machine.ram} GB`)
  }
  for (const test of fixture.synthetic) {
    const spec = test.profile
    const profile: ModelProfile = { name: spec.name, weightsBytes: spec.w, nCtxTrain: spec.native, layers: spec.layers.map(([kind, bytes]: [any, number]) => ({ kind, bytes })), swaWindow: spec.swa, moe: spec.moe, architecture: spec.arch, nVocab: spec.vocab,
      kvScale: 1, ffnBlockBytes: new Map(Object.entries(spec.ffn).map(([block, bytes]) => [Number(block), bytes as number])), lazyBytes: 0, windowComputePerToken: 0, measuredWindowCompute: 0, recurrentStateBytes: 0, kvQ8Ok: spec.q8 }
    const budget = budgetOf(test.vram, test.ram)
    const plan = planLaunch(profile, budget, { mtp: test.mtp, requestedWindow: test.req ?? undefined })
    const label = `${spec.name} on ${test.vram}+${test.ram} GB, mtp ${test.mtp}, window ${test.req}`
    same(plan, test.want, label)
    if (!refused(plan.decision)) {
      assert.deepEqual(sorted(launchKeys(profile, plan.decision, { mtp: test.mtp, mtpPrefill: plan.mtpPrefill })), sorted(test.want.keys), label)
      const live = { ...budget, usableVramBytes: Math.trunc(budget.usableVramBytes * 0.8) }
      const fitted = fitToFreeMemory(plan, profile, live, { mtp: test.mtp }).decision
      assert.equal(refused(fitted) ? null : fitted.window, test.want.fitted, `${label}: beside other programs`)
    }
    assert.equal(nextWindow(profile, budget, { currentWindow: 65_536, tokensPerSecond: 30, idle: true }), test.want.grow, `${label}: growth`)
    compared++
  }
  console.log(`PASS: ${compared} launch plans match Hermes Agent`)

  // Which computers may run a local model.
  const gpuOf = (platform: NodeJS.Platform, arch: string, name: string | null, extra: { smi?: string; header?: string; failed?: boolean; glibc?: [number, number] } = {}) => new Hardware({
    platform, arch, gpus: async () => ({ devices: name ? [{ name }] : [], failed: !!extra.failed }), ram: async () => ({ total: 32 * GIB, available: 20 * GIB }), glibc: () => extra.glibc ?? [2, 39],
    run: async (_command, args) => { if (args.some(arg => arg.includes('memory.total'))) return extra.smi ?? ''; if (args.some(arg => arg.includes('compute_cap'))) return '8.6\n'; if (!args.length) return extra.header ?? ''; return '' },
  })
  const rtx = { smi: '12288, 11200, NVIDIA GeForce RTX 3060, 0x248710DE\n', header: 'CUDA UMD Version: 13.5' }
  assert.deepEqual(await gpuOf('linux', 'x64', 'NVIDIA GeForce RTX 3060', rtx).gpu(), { state: 'ready', name: 'NVIDIA GeForce RTX 3060', backend: 'cuda' })
  assert.equal((await gpuOf('linux', 'x64', 'NVIDIA GeForce RTX 3060', { ...rtx, header: 'CUDA Version: 12.4' }).gpu()).backend, 'vulkan', 'An older driver uses Vulkan')
  assert.equal((await gpuOf('linux', 'x64', 'NVIDIA GeForce RTX 3060', { ...rtx, glibc: [2, 35] }).gpu()).backend, 'vulkan', 'An older Linux uses Vulkan')
  assert.equal((await gpuOf('win32', 'x64', 'AMD Radeon RX 7800 XT').gpu()).backend, 'vulkan')
  assert.equal((await gpuOf('win32', 'x64', 'Intel Arc A770').gpu()).backend, 'vulkan')
  assert.equal((await gpuOf('darwin', 'arm64', null).gpu()).backend, 'metal')
  for (const [platform, arch, name] of [['darwin', 'x64', null], ['win32', 'x64', 'Intel(R) UHD Graphics 770'], ['win32', 'x64', 'AMD Radeon(TM) Graphics'], ['linux', 'x64', null], ['linux', 'x64', 'VMware SVGA'], ['win32', 'arm64', 'Qualcomm Adreno']] as const) {
    assert.equal((await gpuOf(platform, arch, name).gpu()).state, 'missing', `${name ?? 'No GPU'} on ${platform} ${arch} is refused`)
  }
  assert.equal((await gpuOf('linux', 'x64', null, { failed: true }).gpu()).state, 'unreadable')
  assert.deepEqual([cudaLoads([13, 5], []), cudaLoads([13, 0], ['8.6']), cudaLoads([13, 0], ['7.5']), cudaLoads([12, 8], ['8.6']), cudaLoads(null, [])], [true, true, false, false, false])
  const budget = (await gpuOf('linux', 'x64', 'NVIDIA GeForce RTX 3060', rtx).budget(null))!
  assert.equal(budget.capacity.usableVramBytes, 10 * GIB, '2 GB of the card is left for the desktop')
  assert.equal(budget.live?.usableVramBytes, 11_200 * 2 ** 20 - GIB < 10 * GIB ? 11_200 * 2 ** 20 - GIB : 10 * GIB)
  assert.equal(parseNvidiaSmi(rtx.smi)[0].pciId, 0x248710de)
  assert.deepEqual(parseEngineDevices('Available devices:\n  Vulkan0: AMD Radeon RX 7900 XTX (RADV NAVI31) (24560 MiB, 24000 MiB free)\n'), [{ name: 'AMD Radeon RX 7900 XTX (RADV NAVI31)', total: 24_560 * 2 ** 20, free: 24_000 * 2 ** 20 }])
  assert.deepEqual(linuxRam('MemTotal: 1000 kB\nMemFree: 10 kB\nMemAvailable: 0 kB\n'), { total: 1_024_000, available: 0 })
  console.log('PASS: local models run only on a discrete GPU or Apple silicon')

  // Downloads.
  for (const url of ['https://huggingface.co/a/b', 'https://cas-bridge.xethub.hf.co/x', 'https://release-assets.githubusercontent.com/x']) assert(allowedDownloadHost(url), url)
  for (const url of ['http://huggingface.co/a', 'https://huggingface.co.evil.test/a', 'https://user:pw@github.com/a', 'https://evil.test/a', 'https://github.com:8443/a']) assert(!allowedDownloadHost(url), url)
  for (const backend of ['cuda', 'vulkan', 'metal'] as const) for (const target of [['linux', 'x64'], ['linux', 'arm64'], ['win32', 'x64'], ['win32', 'arm64'], ['darwin', 'arm64']] as const) {
    for (const artifact of engineArtifacts(backend, target[0], target[1]) ?? []) assert(allowedDownloadHost(artifact.url) && /^[0-9a-f]{64}$/.test(artifact.sha256), artifact.url)
  }
  // Hermes' identical engine is used in place; any other build, target or tampered record is not.
  {
    const tools = path.join(directory, 'hermes-tools')
    const entry = `llamacpp-cuda-${ENGINE_TAG.slice(1)}-linux-x64`
    await mkdir(path.join(tools, entry), { recursive: true })
    await writeFile(path.join(tools, entry, 'llama-server'), '')
    const row = { entry, target: 'linux-x64', version: ENGINE_TAG.slice(1), artifacts: engineArtifacts('cuda', 'linux', 'x64')!.map(artifact => artifact.sha256).reverse() }
    const facts = (value: object) => writeFile(path.join(tools, 'facts.json'), JSON.stringify({ schema: 1, packages: { 'llamacpp-cuda': { ...row, ...value } } }))
    await facts({})
    assert.equal(hermesEngine('cuda', tools, 'linux', 'x64'), path.join(tools, entry, 'llama-server'))
    if (process.platform === 'linux' && process.arch === 'x64') assert.equal(installedEngine(path.join(directory, 'own'), 'cuda', tools), path.join(tools, entry, 'llama-server'), 'Install finds Hermes\' runtime')
    assert.equal(hermesEngine('cuda', tools, 'linux', 'arm64'), null, 'Another target')
    assert.equal(hermesEngine('vulkan', tools, 'linux', 'x64'), null, 'Another backend')
    for (const change of [{ version: '1' }, { artifacts: row.artifacts.slice(1) }, { artifacts: [...row.artifacts.slice(1), '0'.repeat(64)] }, { entry: '../x' }, { target: 'win32-x64' }]) {
      await facts(change)
      assert.equal(hermesEngine('cuda', tools, 'linux', 'x64'), null, JSON.stringify(change))
    }
    await writeFile(path.join(tools, 'facts.json'), 'not json')
    assert.equal(hermesEngine('cuda', tools, 'linux', 'x64'), null)
    assert.equal(hermesEngine('cuda', path.join(directory, 'no-hermes'), 'linux', 'x64'), null)
    console.log('PASS: the runtime Hermes installed is reused when it is the same build')
  }
  const bytes = Buffer.from('local model bytes '.repeat(1000))
  const sha = createHash('sha256').update(bytes).digest('hex')
  const url = 'https://huggingface.co/owner/model/resolve/main/model.gguf'
  const partials = path.join(directory, 'partials')
  const ranges: (string | null)[] = []
  const hub = (etag = sha): typeof fetch => async (input, init) => {
    const range = new Headers(init?.headers).get('range')
    if (String(input) === url) return new Response(null, { status: 302, headers: { location: 'https://cdn-lfs.hf.co/file', 'x-linked-etag': `"${etag}"` } })
    ranges.push(range)
    const from = range ? Number(/(\d+)-/.exec(range)![1]) : 0
    return new Response(bytes.subarray(from), { status: from ? 206 : 200, headers: { 'content-length': String(bytes.length - from) } })
  }
  const options = (fetchImpl: typeof fetch) => ({ signal: new AbortController().signal, partials, fetchImpl, freeBytes: async () => 100 * GIB })
  const dest = path.join(directory, 'model.gguf')
  await mkdir(partials, { recursive: true })
  await writeFile(partialPath(partials, url), bytes.subarray(0, 500))
  await downloadFile({ url, dest }, options(hub()))
  assert.deepEqual(await readFile(dest), bytes)
  assert.deepEqual(ranges, ['bytes=500-'], 'A download continues from its partial file')
  await assert.rejects(downloadFile({ url, dest: `${dest}.bad` }, options(hub('0'.repeat(64)))), /checksum/)
  assert(!existsSync(`${dest}.bad`) && !existsSync(partialPath(partials, url)), 'A file that fails its checksum is deleted')
  await assert.rejects(downloadFile({ url, dest: `${dest}.evil` }, options(async () => new Response(null, { status: 302, headers: { location: 'https://evil.test/file' } }))), /official site/)
  await assert.rejects(downloadFile({ url, dest: `${dest}.big` }, { ...options(hub()), freeBytes: async () => 1000 }), /disk space/)
  console.log('PASS: downloads resume, verify checksums, check disk space and stay on official hosts')

  // A whole runtime, with a stand-in engine and a tiny model file.
  const str = (text: string) => { const body = Buffer.from(text); const size = Buffer.alloc(8); size.writeBigUInt64LE(BigInt(body.length)); return Buffer.concat([size, body]) }
  const u32 = (value: number) => { const out = Buffer.alloc(4); out.writeUInt32LE(value); return out }
  const u64 = (value: number) => { const out = Buffer.alloc(8); out.writeBigUInt64LE(BigInt(value)); return out }
  const gguf = (template: string) => {
    const meta: [string, number | string][] = [['general.architecture', 'llama'], ['llama.block_count', 4], ['llama.context_length', 131_072], ['llama.embedding_length', 512], ['llama.attention.head_count', 8], ['llama.attention.head_count_kv', 8], ['llama.vocab_size', 1000], ['tokenizer.chat_template', template]]
    return Buffer.concat([Buffer.from('GGUF'), u32(3), u64(1), u64(meta.length), ...meta.flatMap(([key, value]) => [str(key), typeof value === 'number' ? Buffer.concat([u32(4), u32(value)]) : Buffer.concat([u32(8), str(value)])]), str('token_embd.weight'), u32(2), u64(512), u64(1000), u32(1), u64(0)])
  }
  const hermes = path.join(directory, 'hermes')
  await mkdir(path.join(hermes, 'assets'), { recursive: true })
  await writeFile(path.join(hermes, 'Fixture-9B-Q4_K_M.gguf'), gguf('{{ tools }} <think>'))
  await writeFile(path.join(hermes, 'NoTools-Q4_K_M.gguf'), gguf('plain'))
  await writeFile(path.join(hermes, 'Split-Q4_K_M-00001-of-00002.gguf'), gguf('{{ tools }}'))
  await writeFile(path.join(hermes, 'mmproj-x.gguf'), 'x')
  await writeFile(path.join(hermes, 'gemma-4-E4B-it-mmproj.gguf'), 'x')
  const gemmaHub = await hubFiles('google/gemma-4-E4B-it-qat-q4_0-gguf', null, async () => Response.json([
    { path: 'gemma-4-E4B_q4_0-it.gguf', size: 5_150_000_000 },
    { path: 'gemma-4-E4B-it-mmproj.gguf', size: 990_000_000 },
    { path: 'mmproj-BF16.gguf', size: 900_000_000 },
  ]))
  assert.deepEqual(gemmaHub.map(file => file.paths[0]), ['gemma-4-E4B_q4_0-it.gguf'], 'Both prefix and suffix mmproj files are excluded from Hub downloads')
  const served: string[] = []
  let loaded: string[] = []
  let live = false
  let answer = 'Paris'
  let launches = 0
  const settings = (root: string, hardware = gpuOf('linux', 'x64', 'NVIDIA GeForce RTX 3060', rtx)): RuntimeOptions => ({
    root, hermesModels: hermes, hardware, engine: () => '/fixture/llama-server', fetch: async () => { throw new TypeError('offline') },
    serve: server => {
      launches++
      served.push(server.presets)
      return {
        get running() { return live }, start: async () => { live = true }, stop: async () => { live = false; loaded = [] }, models: async () => new Map(), loaded: async () => loaded,
        reload: async (presets: string) => { if (presets !== served.at(-1)) served.push(presets) }, unload: async (id: string) => { loaded = loaded.filter(entry => entry !== id) },
        request: async () => { loaded = ['Fixture-9B-Q4_K_M']; return Response.json({ choices: [{ message: { content: answer } }] }) },
      }
    },
  })
  const runtime = new LocalRuntime(settings(path.join(directory, 'runtime')))
  let chosen = ''
  runtime.listen({ changed: () => {}, chosen: async id => { chosen = id } })
  const ready = await runtime.ready()
  assert.deepEqual(ready.models.map(model => [model.id, model.name, model.thinking, model.vision]), [['Fixture-9B-Q4_K_M', 'Fixture 9B', true, false]], 'Hermes models are offered; models without tools, half-downloaded splits and projector files are not')
  assert.equal(launches, 0, 'Reading the models never starts the server')
  const rows = (await runtime.status()).models
  const downloads = [
    ['Qwen3.5-9B-Q4_K_M', 'Qwen3.5 9B', 'unsloth/Qwen3.5-9B-GGUF'],
    ['gemma-4-E4B_q4_0-it', 'Gemma 4 E4B', 'google/gemma-4-E4B-it-qat-q4_0-gguf'],
  ]
  assert.deepEqual(rows.filter(row => row.tested).map(row => [row.id, row.name, row.installed]), downloads.map(([id, name]) => [id, name, false]))
  const testedRoot = path.join(directory, 'tested')
  for (const [id, name, repo] of downloads) {
    const requested: string[] = []
    const tested = new LocalRuntime({ ...settings(testedRoot), fetch: async input => {
      requested.push(String(input))
      if (String(input).includes('/tree/')) return Response.json([{ path: `${id}.gguf`, size: 5e9 }])
      return new Response(gguf('{{ tools }}'))
    } })
    await tested.configure({ type: 'download', id })
    await wait(async () => !(await tested.status()).job, 'the tested model download')
    assert.deepEqual(requested, [`https://huggingface.co/api/models/${repo}/tree/main?recursive=true`, `https://huggingface.co/${repo}/resolve/main/${id}.gguf`])
    const matches = (await tested.status()).models.filter(row => row.id === id)
    assert.deepEqual(matches.map(row => [row.name, row.tested, row.installed, row.removable]), [[name, true, true, true]])
    await tested.close()
  }
  const shared = new LocalRuntime({ ...settings(path.join(directory, 'shared')), hermesModels: path.join(testedRoot, 'models') })
  const sharedRows = (await shared.status()).models.filter(row => row.tested)
  assert.deepEqual(sharedRows.map(row => [row.id, row.installed, row.removable]), downloads.map(([id]) => [id, true, false]))
  await shared.close()
  console.log('PASS: tested models download the selected GGUF files and recognize shared Hermes copies')
  assert.equal(rows.find(row => row.id === 'NoTools-Q4_K_M')?.problem, 'This model cannot use tools, so Agents cannot use it.')
  assert.equal(rows.find(row => row.id === 'Fixture-9B-Q4_K_M')?.removable, false)
  const removal = await runtime.configure({ type: 'remove', id: 'Fixture-9B-Q4_K_M' })
  assert.match(removal.error ?? '', /cannot be removed/)
  assert(existsSync(path.join(hermes, 'Fixture-9B-Q4_K_M.gguf')), 'Hermes files are never deleted')
  await runtime.configure({ type: 'use', id: 'Fixture-9B-Q4_K_M' })
  await wait(async () => !(await runtime.status()).job, 'the model to start')
  assert.equal(chosen, 'Fixture-9B-Q4_K_M')
  assert.match(served[0], /\[Fixture-9B-Q4_K_M\]\nctx-size = 131072\n/)
  assert(loaded.length, 'The model stays loaded for the next message')
  const release = await runtime.acquire('Fixture-9B-Q4_K_M')
  await runtime.unloadAll()
  assert.equal(loaded.length, 1, 'A model in use is not unloaded')
  assert.equal(runtime.memory, 'busy')
  assert.match((await runtime.configure({ type: 'unload' })).error ?? '', /is working/)
  release()
  assert.equal(runtime.memory, 'idle')
  assert.equal(IDLE_UNLOAD_MS, 3 * 60_000)
  const unloaded = await runtime.configure({ type: 'unload' })
  assert.equal(loaded.length, 0, 'Unload frees the GPU at once')
  assert.deepEqual([unloaded.memory, unloaded.error], [null, undefined])
  ;(await runtime.acquire('Fixture-9B-Q4_K_M'))()
  loaded = ['Fixture-9B-Q4_K_M']
  mock.timers.enable({ apis: ['setTimeout'] })
  ;(await runtime.acquire('Fixture-9B-Q4_K_M'))()
  mock.timers.tick(IDLE_UNLOAD_MS - 1)
  assert.equal(loaded.length, 1)
  mock.timers.tick(1)
  mock.timers.reset()
  await wait(() => loaded.length === 0 && runtime.memory === null, 'the idle unload')
  await assert.rejects(runtime.acquire('Missing-model'), /no longer on this computer/)
  live = false
  ;(await runtime.acquire('Fixture-9B-Q4_K_M'))()
  assert.equal(launches, 2, 'A server that crashed starts again for the next message')
  answer = 'Berlin'; chosen = ''
  await runtime.configure({ type: 'use', id: 'Fixture-9B-Q4_K_M' })
  await wait(async () => !(await runtime.status()).job, 'the failed check')
  assert.match((await runtime.status()).error ?? '', /did not answer a test question/)
  assert.equal(chosen, '', 'A model that fails its check is not chosen')
  await runtime.close()
  assert.equal(live, false)

  let installs = 0
  const stopped = new LocalRuntime({ ...settings(path.join(directory, 'paused')), engine: () => null, install: async (_root, _backend, install) => {
    installs++
    await new Promise((_resolve, reject) => install.signal.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError'))))
    return ''
  } })
  await stopped.configure({ type: 'install' })
  await stopped.configure({ type: 'pause' })
  await wait(async () => !!(await stopped.status()).job?.paused, 'the pause')
  await stopped.configure({ type: 'resume' })
  assert.equal(installs, 2)
  await stopped.configure({ type: 'cancel' })
  await wait(async () => !(await stopped.status()).job, 'the cancel')

  const refusedRuntime = new LocalRuntime({ ...settings(path.join(directory, 'blocked'), gpuOf('win32', 'x64', 'Intel(R) UHD Graphics 770')), install: async () => { throw new Error('must not install') } })
  for (const command of [{ type: 'install' }, { type: 'download', id: 'qwen3.8-27b' }, { type: 'downloadFile', repo: 'a/b', path: 'c.gguf' }, { type: 'use', id: 'Fixture-9B-Q4_K_M' }, { type: 'addFile' }]) await assert.rejects(refusedRuntime.configure(command), /compatible GPU/, command.type)
  await assert.rejects(refusedRuntime.acquire('Fixture-9B-Q4_K_M'), /compatible GPU/)
  assert.deepEqual(await refusedRuntime.ready(), { installed: false, models: [], error: localNeedsGpu })
  assert.deepEqual([(await refusedRuntime.status()).gpu, (await refusedRuntime.status()).models], ['missing', []])
  assert(!existsSync(path.join(directory, 'blocked')), 'A computer without a compatible GPU gets no files')
  assert.equal(displayName('Qwen3.5-9B-Q4_K_M'), 'Qwen3.5 9B')
  console.log('PASS: models start, unload, recover and stay blocked without a compatible GPU')

  assert.deepEqual(engineEnvironment({ PATH: '/bin', OPENAI_API_KEY: 'x', GH_TOKEN: 'x', DB_PASSWORD: 'x', CUDA_VISIBLE_DEVICES: '0' }), { PATH: '/bin', CUDA_VISIBLE_DEVICES: '0' })
  if (process.platform !== 'win32') {
    const engineRoot = path.join(directory, 'engine')
    await mkdir(engineRoot, { recursive: true })
    const binary = path.join(engineRoot, 'llama-server')
    await writeFile(binary, `#!${process.execPath}
const args = process.argv.slice(2), value = name => args[args.indexOf(name) + 1]
const key = require('fs').readFileSync(value('--api-key-file'), 'utf8')
require('http').createServer((req, res) => {
  if (req.url === '/health') return res.end('ok')
  if (req.headers.authorization !== 'Bearer ' + key) { res.statusCode = 401; return res.end() }
  res.end(JSON.stringify({ data: [{ id: 'm', status: { value: 'loaded' } }], argv: args }))
}).listen(Number(value('--port')), value('--host'))
`)
    await chmod(binary, 0o755)
    const runRoot = path.join(directory, 'run')
    const server = new LlamaServer({ binary, runRoot, presets: '', residents: 1 })
    await server.start()
    assert.deepEqual(await server.loaded(), ['m'])
    const { argv } = await (await server.request('/models')).json() as { argv: string[] }
    const own = path.join(runRoot, String(process.pid))
    const key = await readFile(path.join(own, 'key'), 'utf8')
    assert.equal(argv[argv.indexOf('--host') + 1], '127.0.0.1')
    assert(!argv.includes(key), 'The key stays off the command line')
    assert.equal((await stat(path.join(own, 'key'))).mode & 0o077, 0, 'Only this user can read the key')
    const port = argv[argv.indexOf('--port') + 1]
    assert.equal((await fetch(`http://127.0.0.1:${port}/models`)).status, 401, 'Other programs are refused')
    const { pid } = JSON.parse(await readFile(path.join(own, 'server.json'), 'utf8'))
    await cleanOrphans(runRoot, [engineRoot])
    process.kill(pid, 0)
    await server.stop()
    assert.throws(() => process.kill(pid, 0), 'The server stops with the app')
    assert(!existsSync(own), 'The key and settings are removed')
    console.log('PASS: the server is private to this app and stops with it')
  }
} finally { await rm(directory, { recursive: true, force: true }) }
