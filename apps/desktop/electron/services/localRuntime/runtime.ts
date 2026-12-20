import { existsSync } from 'node:fs'
import { link, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { LocalAgentCommand, LocalAgentJob, LocalAgentSetupStatus, LocalModelFit, LocalModelRow, LocalModelSearch, LocalModelSearchResult } from '../../shared/contract.js'
import { assetName, catalogEntries, catalogFit, catalogPlan, engineBuild, entryForModel, recommendedEntry, refreshCatalog, variantModelId, variantOf, type CatalogAsset, type CatalogEntry } from './catalog.js'
import { downloadFile, partialPath, type DownloadFile } from './download.js'
import { ENGINE_TAG, engineArtifacts, hermesTools, installEngine, installedEngine } from './engine.js'
import { isServable, modelIdFromFile, readGgufHeader, splitParts, supportsThinking, supportsTools } from './gguf.js'
import { Hardware, type GpuSupport } from './hardware.js'
import { REPO, hubFiles, roughFit, searchHub } from './huggingFace.js'
import { nextWindow, refused, type HardwareBudget } from './planner.js'
import { modelProfile, planPresets, presetForModel, renderPresets, residentLimit, type PresetEntry } from './presets.js'
import { LlamaServer, cleanOrphans } from './server.js'

// Match by GGUF basename so installed copies from Hermes and user-added files count too.
const testedModels = [
  { id: 'Qwen3.5-9B-Q4_K_M', name: 'Qwen3.5 9B', repo: 'unsloth/Qwen3.5-9B-GGUF', bytes: 5_680_522_464,
    description: 'Q4_K_M · Tested with portfolio queries and tool calls.' },
  { id: 'gemma-4-E4B_q4_0-it', name: 'Gemma 4 E4B', repo: 'google/gemma-4-E4B-it-qat-q4_0-gguf', bytes: 5_154_941_280,
    description: 'Q4_0 · Tested with economic data and macro summaries.' },
]

/**
 * The local model runtime, run the way Hermes Agent runs its own: a pinned llama.cpp build, Hermes' model catalog,
 * launch settings sized to this graphics card, and one private server. Models already downloaded by Hermes are used
 * in place and never changed. Without a compatible graphics card nothing here installs, downloads or starts.
 */

export const IDLE_UNLOAD_MS = 3 * 60_000
export const localNeedsGpu = 'A local model needs a compatible GPU: a separate NVIDIA, AMD or Intel Arc graphics card, or Apple silicon. Integrated graphics are not enough.'
export const localGpuUnreadable = 'A local model needs a compatible GPU. The graphics cards on this computer could not be read, so local models stay off.'
export const localNoEngine = 'The local model runtime is not installed. Open Settings → Labs → Local agent and select Install runtime.'
export const localNoModel = 'There is no local model that fits this computer yet. Open Settings → Labs → Local agent and download one.'

const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError'

interface Job extends LocalAgentJob { abort: AbortController; stopping: 'pause' | 'cancel' | null; run: (job: Job) => Promise<void>; urls: string[] }

export interface LocalModel {
  id: string
  name: string
  vision: boolean
  thinking: boolean
  efforts: string[]
  overrides: Record<string, string>
  window: number
}
export interface RuntimeOptions {
  root?: string
  hermesModels?: string
  hardware?: Hardware
  fetch?: typeof fetch
  engine?: (gpu: GpuSupport) => string | null
  install?: typeof installEngine
  serve?: (options: ConstructorParameters<typeof LlamaServer>[0]) => Pick<LlamaServer, 'running' | 'start' | 'stop' | 'request' | 'models' | 'loaded' | 'reload' | 'unload'>
  /** Lets the user choose a .gguf file. The desktop app shows its file dialog. */
  chooseFile?: () => Promise<string | null>
}

export class LocalRuntime {
  private readonly hermesModels: string
  private readonly hardware: Hardware
  private readonly fetch: typeof fetch
  private job: Job | null = null
  private failure = ''
  private server: ReturnType<NonNullable<RuntimeOptions['serve']>> | null = null
  private starting: Promise<void> | null = null
  private presets: PresetEntry[] = []
  private active = 0
  /** The model this app last loaded, until it is unloaded. */
  private held = ''
  private idle: NodeJS.Timeout | null = null
  private cleaned: Promise<void> | null = null
  private changed: () => void = () => {}
  private memoryChanged: () => void = () => {}
  private chosen: (id: string) => Promise<void> = async () => {}

  constructor(private options: RuntimeOptions = {}) {
    this.hermesModels = options.hermesModels ?? path.join(process.env.HERMES_HOME ?? path.join(homedir(), '.hermes'), 'models')
    this.hardware = options.hardware ?? new Hardware()
    this.fetch = options.fetch ?? ((...args) => globalThis.fetch(...args))
  }

  /** Called when a model or the runtime is added or removed, and when the user picks a model to use. */
  listen(handlers: { changed: () => void; memory?: () => void; chosen: (id: string) => Promise<void> }): void {
    this.changed = handlers.changed
    this.memoryChanged = handlers.memory ?? (() => {})
    this.chosen = handlers.chosen
  }
  setFileChooser(choose: () => Promise<string | null>): void { this.options.chooseFile = choose }

  /** Read when used: the data folder is configured after this module loads. */
  private get root(): string { return this.options.root ?? path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), '.budget-terminal', 'cache'), 'BudgetTerminal', 'local-models') }
  private get modelsDir(): string { return path.join(this.root, 'models') }
  private get partials(): string { return path.join(this.root, 'partials') }
  private get runRoot(): string { return path.join(this.root, 'run') }

  private engine(gpu: GpuSupport): string | null {
    if (gpu.state !== 'ready' || !gpu.backend) return null
    return this.options.engine ? this.options.engine(gpu) : installedEngine(this.root, gpu.backend)
  }

  /** Every model file that can be served. A file in this app's folder wins over Hermes' copy. */
  private async files(): Promise<string[]> {
    const found = new Map<string, string>()
    for (const directory of [this.modelsDir, this.hermesModels]) {
      for (const name of (await readdir(directory).catch(() => [] as string[])).sort()) {
        const file = path.join(directory, name)
        if (!/\.gguf$/i.test(name) || /^(?:mmproj|dspark|mtp-)/i.test(name) || /(?:^|[-_.])mmproj(?:[-_.]|$)/i.test(name) || !existsSync(file) || !isServable(file)) continue
        const id = modelIdFromFile(file)
        if (!found.has(id)) found.set(id, file)
      }
    }
    return [...found.values()]
  }

  private async windows(): Promise<Record<string, number>> {
    try {
      const value: unknown = JSON.parse(await readFile(path.join(this.root, 'windows.json'), 'utf8'))
      return Object.fromEntries(Object.entries(value as object).filter((entry): entry is [string, number] => Number.isSafeInteger(entry[1])))
    } catch { return {} }
  }

  private async plan(ownBytes = 0, windows?: Record<string, number>): Promise<{ presets: PresetEntry[]; budget: HardwareBudget; live: HardwareBudget | null; files: string[] } | null> {
    const gpu = await this.hardware.gpu()
    const budget = await this.hardware.budget(this.engine(gpu), ownBytes)
    if (!budget) return null
    const files = await this.files()
    return { presets: planPresets(files, { budget: budget.capacity, live: budget.live, engineTag: ENGINE_TAG, windows: windows ?? await this.windows() }), budget: budget.capacity, live: budget.live, files }
  }

  /** Why local models cannot run here, or null when they can. */
  async blocked(): Promise<string | null> {
    const gpu = await this.hardware.gpu()
    if (gpu.state === 'unreadable') return localGpuUnreadable
    if (gpu.state === 'missing') return localNeedsGpu
    return null
  }

  async ready(): Promise<{ installed: boolean; models: LocalModel[]; error?: string }> {
    this.cleaned ??= cleanOrphans(this.runRoot, [path.join(this.root, 'engine'), hermesTools()]).catch(() => undefined)
    const blocked = await this.blocked()
    if (blocked) return { installed: false, models: [], error: blocked }
    if (!this.engine(await this.hardware.gpu())) return { installed: false, models: [] }
    const plan = await this.plan()
    const models = (plan?.presets ?? []).flatMap((preset): LocalModel[] => {
      if (!preset.keys || !this.agentReady(preset.file)) return []
      const entry = entryForModel(preset.modelId)
      return [{ id: preset.modelId, name: displayName(preset.modelId), vision: preset.vision, thinking: supportsThinking(readGgufHeader(preset.file)),
        efforts: entry?.reasoning_efforts ?? [], overrides: entry?.reasoning_effort_overrides ?? {}, window: preset.window }]
    })
    const quality = (id: string) => entryForModel(id)?.quality ?? 0
    const fast = (id: string) => plan?.presets.find(preset => preset.modelId === id)?.spilled ? 1 : 0
    models.sort((a, b) => fast(a.id) - fast(b.id) || quality(b.id) - quality(a.id) || a.name.localeCompare(b.name))
    return { installed: true, models, error: models.length ? undefined : localNoModel }
  }

  private agentReady(file: string): boolean {
    try { return supportsTools(readGgufHeader(file)) } catch { return false }
  }

  // --- The server -----------------------------------------------------------------------------

  /** Start the server, or bring its settings up to date, before a model is used. */
  private async ensureServer(model: string): Promise<void> {
    const blocked = await this.blocked()
    if (blocked) throw new Error(blocked)
    const binary = this.engine(await this.hardware.gpu())
    if (!binary) throw new Error(localNoEngine)
    await this.cleaned
    if (!this.server?.running) {
      if (this.server) { await this.server.stop(); this.server = null }
      const plan = await this.plan()
      if (!plan) throw new Error(localGpuUnreadable)
      this.presets = plan.presets
      this.check(model)
      const options = { binary, runRoot: this.runRoot, presets: renderPresets(plan.presets), residents: residentLimit(plan.presets, plan.budget) }
      const server = this.options.serve ? this.options.serve(options) : new LlamaServer(options)
      await server.start()
      this.server = server
      return
    }
    // Nothing is loaded, so size the window to what the graphics card has free now.
    const loaded = await this.server.loaded().catch(() => [''])
    if (!loaded.length || !this.presets.some(preset => preset.modelId === model)) {
      const plan = await this.plan(this.presets.filter(preset => loaded.includes(preset.modelId)).reduce((sum, preset) => sum + preset.footprint, 0))
      if (plan) {
        const keep = new Map(this.presets.filter(preset => loaded.includes(preset.modelId)).map(preset => [preset.modelId, preset]))
        this.presets = plan.presets.map(preset => keep.get(preset.modelId) ?? preset)
        await this.server.reload(renderPresets(this.presets))
      }
    }
    this.check(model)
  }

  private check(model: string): void {
    const preset = this.presets.find(entry => entry.modelId === model)
    if (!preset) throw new Error('That local model is no longer on this computer. Choose another model.')
    if (!preset.keys) throw new Error(`That local model does not fit this computer. ${preset.refusal ?? ''}`.trim())
  }

  /** Hold the runtime for one reply. Call the returned function when the reply ends; the model unloads after three idle minutes. */
  async acquire(model: string): Promise<() => void> {
    this.active++
    if (this.idle) { clearTimeout(this.idle); this.idle = null }
    let released = false
    const release = () => {
      if (released) return
      released = true
      this.active--
      this.memoryChanged()
      if (this.active === 0 && this.server) {
        this.idle = setTimeout(() => { this.idle = null; void this.unloadAll().catch(() => undefined) }, IDLE_UNLOAD_MS)
        this.idle.unref()
      }
    }
    try {
      while (this.starting) await this.starting.catch(() => undefined)
      const starting = this.ensureServer(model)
      this.starting = starting
      try { await starting } finally { if (this.starting === starting) this.starting = null }
      this.held = model
      this.memoryChanged()
      return release
    } catch (error) { release(); throw error }
  }

  async unloadAll(): Promise<void> {
    while (this.starting) await this.starting.catch(() => undefined)
    const server = this.server
    if (this.active || !server?.running) return
    // The next message waits for this, so it cannot be unloaded while it loads.
    const unloading = (async () => {
      for (const model of await server.loaded()) await server.unload(model)
      if ((await server.loaded()).length) throw new Error('The local model did not unload. Try again.')
      this.held = ''
    })()
    this.starting = unloading
    try { await unloading } finally {
      if (this.starting === unloading) this.starting = null
      this.memoryChanged()
    }
  }

  /** Whether a model is in GPU memory, and whether it is replying now. */
  get memory(): 'busy' | 'idle' | null {
    return this.held && this.server?.running ? this.active ? 'busy' : 'idle' : null
  }

  /** Free the GPU now, when the user asks. */
  async unloadNow(): Promise<void> {
    if (this.active) throw new Error('The local model is working. Stop it before unloading.')
    if (this.idle) { clearTimeout(this.idle); this.idle = null }
    try { await this.unloadAll() } catch { throw new Error('The local model did not unload. Try again.') }
  }

  request(route: string, init?: { body?: unknown; signal?: AbortSignal }): Promise<Response> {
    if (!this.server) throw new TypeError('fetch failed: the local model server is not running')
    return this.server.request(route, init)
  }

  window(model: string): number {
    return this.presets.find(preset => preset.modelId === model)?.window ?? 0
  }

  /** Give the model a larger context window when memory allows. Null means older messages should be summarized instead. */
  async grow(model: string, tokensPerSecond: number | null): Promise<number | null> {
    const preset = this.presets.find(entry => entry.modelId === model)
    const gpu = await this.hardware.gpu()
    const budget = preset && await this.hardware.budget(this.engine(gpu), preset.footprint)
    if (!preset || !budget || !this.server?.running || this.active > 1) return null
    const target = nextWindow(modelProfile(preset.file), budget.capacity, { currentWindow: preset.window, tokensPerSecond, idle: true })
    if (!target) return null
    const windows = { ...await this.windows(), [model]: target }
    const grown = presetForModel(preset.file, { budget: budget.capacity, live: budget.live, engineTag: ENGINE_TAG, windows })
    if (!grown?.keys || grown.window < target) return null
    const previous = this.presets
    this.presets = previous.map(entry => entry === preset ? grown : entry)
    try { await this.server.reload(renderPresets(this.presets)) }
    catch { this.presets = previous; return null }
    await writeFile(path.join(this.root, 'windows.json'), JSON.stringify(windows)).catch(() => undefined)
    return grown.window
  }

  async close(): Promise<void> {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    this.job?.abort.abort()
    const server = this.server
    this.server = null
    await server?.stop()
  }

  // --- Settings -------------------------------------------------------------------------------

  async status(): Promise<LocalAgentSetupStatus> {
    const gpu = await this.hardware.gpu()
    if (gpu.state === 'ready') void refreshCatalog(this.fetch)
    const engineInstalled = !!this.engine(gpu)
    const job = this.job && { kind: this.job.kind, label: this.job.label, done: this.job.done, total: this.job.total, paused: this.job.paused }
    const models = gpu.state === 'ready' ? await this.rows() : []
    const usable = models.filter(model => model.installed && !model.problem)
    return {
      gpu: gpu.state, gpuName: gpu.name, engineInstalled, engineVersion: ENGINE_TAG, models, job, memory: this.memory, error: this.failure || undefined,
      summary: gpu.state === 'unreadable' ? localGpuUnreadable : gpu.state === 'missing' ? localNeedsGpu
        : !engineInstalled ? 'The local model runtime is not installed.'
          : usable.length ? `Ready on ${gpu.name || 'this computer'}. Choose a model to use in Agents.` : 'The runtime is installed. Download a model to use it in Agents.',
    }
  }

  private async rows(): Promise<LocalModelRow[]> {
    const gpu = await this.hardware.gpu()
    const budget = await this.hardware.budget(this.engine(gpu))
    const files = await this.files()
    const windows = await this.windows()
    const recommended = budget ? recommendedEntry(budget.capacity, ENGINE_TAG)?.id : undefined
    const installed = await Promise.all(files.map(async (file): Promise<LocalModelRow> => {
      const id = modelIdFromFile(file)
      const entry = entryForModel(id)
      const own = path.dirname(file) === this.modelsDir
      const sizes = await Promise.all(splitParts(file).map(part => stat(part).then(info => info.size, () => 0)))
      const preset = budget ? presetForModel(file, { budget: budget.capacity, live: null, engineTag: ENGINE_TAG, windows }) : null
      const problem = preset?.refusal ?? (budget && !preset ? 'This file could not be read as a model.' : !this.agentReady(file) ? 'This model cannot use tools, so Agents cannot use it.' : undefined)
      return { id, name: displayName(id), description: entry?.description ?? (own ? 'Added by you' : 'Downloaded by Hermes'), installed: true, bytes: sizes.reduce((sum, bytes) => sum + bytes, 0),
        fit: !preset ? 'unknown' : preset.refusal ? 'too-big' : preset.spilled ? 'ram' : 'gpu', window: preset?.window || null, recommended: !!entry && entry.id === recommended, removable: own, ...(problem ? { problem } : {}) }
    }))
    const installedById = new Map(installed.map(row => [row.id, row]))
    const tested = testedModels.map(({ id, name, description, bytes }): LocalModelRow => {
      const existing = installedById.get(id)
      if (existing) {
        installedById.delete(id)
        return { ...existing, tested: true, description: existing.removable ? description : `${description} Downloaded by Hermes.` }
      }
      return { id, name, description, tested: true, installed: false, bytes, fit: roughFit(bytes, budget?.capacity ?? null),
        window: null, recommended: false, removable: false }
    })
    const ids = new Set([...installedById.keys(), ...tested.map(row => row.id)])
    const offered = catalogEntries().filter(entry => !ids.has(variantModelId(variantOf(entry)))).map((entry): LocalModelRow => {
      const plan = budget && catalogPlan(entry, budget.capacity)
      const fit: LocalModelFit = !budget || !plan ? 'unknown' : ({ 'best-large-window': 'gpu', 'best-fits': 'gpu', 'smallest-fits-spilled': 'ram' } as const)[catalogFit(entry, budget.capacity)!] ?? 'too-big'
      const problem = engineBuild(ENGINE_TAG) < engineBuild(entry.min_engine || 'b0') ? 'This model needs a newer runtime than this version of Budget Terminal has.' : plan && refused(plan.decision) ? plan.decision.refusal : undefined
      return { id: entry.id, name: entry.display_name, description: entry.description, installed: false, bytes: downloads(entry).reduce((sum, file) => sum + file.size_bytes, 0), fit,
        window: plan && !refused(plan.decision) ? plan.decision.window : null, recommended: entry.id === recommended, removable: false, ...(problem ? { problem } : {}) }
    })
    const order: LocalModelFit[] = ['gpu', 'ram', 'unknown', 'too-big']
    const otherInstalled = [...installedById.values()].sort((a, b) => a.name.localeCompare(b.name))
    offered.sort((a, b) => Number(b.recommended) - Number(a.recommended) || order.indexOf(a.fit) - order.indexOf(b.fit) || a.bytes - b.bytes)
    return [...tested, ...otherInstalled, ...offered]
  }

  async search(request: LocalModelSearch): Promise<LocalModelSearchResult> {
    if (await this.blocked()) return { repos: [], files: [] }
    if (request && 'repo' in request) {
      const budget = await this.hardware.budget(this.engine(await this.hardware.gpu()))
      const files = await hubFiles(String(request.repo), budget?.capacity ?? null, this.fetch)
      return { repos: [], files: files.map(file => ({ path: file.paths[0], label: file.label, bytes: file.bytes, fit: file.fit })) }
    }
    const query = String(request?.query ?? '').trim()
    return { repos: query ? await searchHub(query, this.fetch) : [], files: [] }
  }

  async configure(input: unknown): Promise<LocalAgentSetupStatus> {
    const command = (input ?? {}) as LocalAgentCommand
    const job = this.job
    if (command.type === 'pause' || command.type === 'cancel') {
      if (!job) return this.status()
      job.stopping = command.type
      if (job.paused) { if (command.type === 'cancel') { this.job = null; await this.discard(job) } }
      else job.abort.abort()
      return this.status()
    }
    if (command.type === 'resume') { if (job?.paused) this.launch(job); return this.status() }
    const blocked = await this.blocked()
    if (blocked && command.type !== 'check') throw new Error(blocked)
    if (this.job) return this.status()
    this.failure = ''
    try {
      if (command.type === 'check') this.changed()
      else if (command.type === 'unload') await this.unloadNow()
      else if (command.type === 'install') this.begin('engine', 'Local model runtime', running => this.ensureEngine(running))
      else if (command.type === 'download') await this.download(command.id)
      else if (command.type === 'downloadFile') await this.downloadFromHub(command.repo, command.path)
      else if (command.type === 'remove') await this.remove(command.id)
      else if (command.type === 'use') await this.use(command.id)
      else if (command.type === 'addFile') await this.addFile()
      else throw new Error('Choose an action for local models.')
    } catch (error) { this.failure = message(error) }
    return this.status()
  }

  private begin(kind: Job['kind'], label: string, run: Job['run'], urls: string[] = []): void {
    this.launch({ kind, label, done: 0, total: null, paused: false, abort: new AbortController(), stopping: null, run, urls })
  }

  private launch(job: Job): void {
    Object.assign(job, { paused: false, stopping: null, abort: new AbortController() })
    this.job = job
    void job.run(job).then(() => { this.failure = ''; this.finish(job) }, async (error: unknown) => {
      if (job.stopping === 'pause' && job.kind !== 'start') { job.paused = true; return }
      if (job.stopping === 'cancel') await this.discard(job)
      else if (!isAbort(error)) this.failure = message(error)
      this.finish(job)
    })
  }

  private finish(job: Job): void {
    if (this.job === job) this.job = null
    this.changed()
  }

  private async discard(job: Job): Promise<void> {
    for (const url of job.urls) await rm(partialPath(this.partials, url), { force: true }).catch(() => undefined)
  }

  private async ensureEngine(job: Job): Promise<void> {
    const gpu = await this.hardware.gpu()
    if (this.engine(gpu)) return
    if (!gpu.backend) throw new Error(localNeedsGpu)
    const label = job.label
    job.urls.push(...(engineArtifacts(gpu.backend) ?? []).map(artifact => artifact.url))
    await (this.options.install ?? installEngine)(this.root, gpu.backend, { signal: job.abort.signal, partials: this.partials, fetchImpl: this.fetch,
      onProgress: (done, text) => { job.done = done; job.total = null; job.label = text } })
    job.label = label
    job.done = 0
    this.changed()
  }

  private async transfer(job: Job, files: readonly (DownloadFile & { optional?: boolean; size: number })[]): Promise<void> {
    await this.ensureEngine(job)
    job.total = files.reduce((sum, file) => sum + file.size, 0)
    let finished = 0
    for (const file of files) {
      try {
        let received = 0
        await downloadFile(file, { signal: job.abort.signal, partials: this.partials, fetchImpl: this.fetch, onProgress: done => { received = done; job.done = finished + done } })
        finished += received
      } catch (error) { if (!file.optional || job.abort.signal.aborted) throw error }
    }
    await this.refresh()
  }

  private async download(id: string): Promise<void> {
    const tested = testedModels.find(model => model.id === id)
    if (tested) return this.downloadFromHub(tested.repo, `${tested.id}.gguf`)
    const entry = catalogEntries().find(candidate => candidate.id === id)
    if (!entry) throw new Error('That model is not in the catalog.')
    const row = (await this.rows()).find(candidate => candidate.id === id)
    if (row?.problem) throw new Error(row.problem)
    const url = (asset: CatalogAsset) => `https://huggingface.co/${asset.repo ?? entry.repo}/resolve/${asset.revision}/${asset.path}`
    const files = downloads(entry).map(asset => ({ url: url(asset), size: asset.size_bytes, optional: asset === entry.draft,
      dest: variantOf(entry).files.includes(asset) ? path.join(this.modelsDir, assetName(asset)) : path.join(this.modelsDir, 'assets', assetName(asset)) }))
    this.begin('model', `Downloading ${entry.display_name}`, job => this.transfer(job, files), files.map(file => file.url))
  }

  private async downloadFromHub(repo: string, file: string): Promise<void> {
    if (typeof repo !== 'string' || !REPO.test(repo)) throw new Error('Choose a model from the search results.')
    const budget = await this.hardware.budget(this.engine(await this.hardware.gpu()))
    // The file list is read again here, so only files Hugging Face lists for that model can be downloaded.
    const group = (await hubFiles(repo, budget?.capacity ?? null, this.fetch)).find(candidate => candidate.paths[0] === file)
    if (!group) throw new Error('Choose a model from the search results.')
    if (group.fit === 'too-big') throw new Error('That model does not fit this computer.')
    const files = group.paths.map((name, index) => ({ url: `https://huggingface.co/${repo}/resolve/main/${name.split('/').map(encodeURIComponent).join('/')}`,
      dest: path.join(this.modelsDir, path.posix.basename(name)), size: index ? 0 : group.bytes }))
    this.begin('model', `Downloading ${displayName(modelIdFromFile(file))}`, job => this.transfer(job, files), files.map(entry => entry.url))
  }

  private async addFile(): Promise<void> {
    const file = await this.options.chooseFile?.()
    if (!file) return
    if (!/\.gguf$/i.test(file)) throw new Error('Choose a .gguf model file.')
    readGgufHeader(file)
    await mkdir(this.modelsDir, { recursive: true })
    for (const part of splitParts(file)) {
      const dest = path.join(this.modelsDir, path.basename(part))
      if (existsSync(dest)) continue
      // A link keeps the original where it is. Windows may refuse symbolic links, so a hard link is the fallback.
      await symlink(part, dest).catch(() => link(part, dest)).catch(() => { throw new Error('The model file could not be linked. Move it to the same drive as Budget Terminal and try again.') })
    }
    await this.refresh()
    this.changed()
  }

  private async remove(id: string): Promise<void> {
    const file = (await this.files()).find(candidate => modelIdFromFile(candidate) === id && path.dirname(candidate) === this.modelsDir)
    if (!file) throw new Error('That model cannot be removed here.')
    if (this.active) throw new Error('Stop the agent before removing a model.')
    if (this.server?.running && (await this.server.loaded().catch(() => [] as string[])).includes(id)) await this.server.unload(id)
    for (const part of splitParts(file)) await rm(part, { force: true })
    const entry: CatalogEntry | null = entryForModel(id)
    for (const asset of [entry?.mmproj, entry?.draft, entry?.mtp_head]) if (asset) await rm(path.join(this.modelsDir, 'assets', assetName(asset)), { force: true })
    await this.refresh()
    this.changed()
  }

  /** Prove the model answers on this computer, then make it the Agents model. */
  private async use(id: string): Promise<void> {
    const row = (await this.rows()).find(candidate => candidate.id === id && candidate.installed)
    if (!row) throw new Error('That model is not on this computer.')
    if (row.problem) throw new Error(row.problem)
    this.begin('start', `Starting ${row.name}`, async job => {
      const release = await this.acquire(id)
      try {
        const response = await this.request('/v1/chat/completions', { signal: job.abort.signal, body: { model: id, max_tokens: 512, temperature: 0, messages: [{ role: 'user', content: 'Reply with exactly one word: the capital of France.' }] } })
        const body = await response.json() as { choices?: { message?: { content?: string; reasoning_content?: string } }[] }
        const answer = `${body.choices?.[0]?.message?.content ?? ''} ${body.choices?.[0]?.message?.reasoning_content ?? ''}`
        if (!response.ok || !/paris/i.test(answer)) throw new Error('The local model started but did not answer a test question. Try another model.')
      } finally { release() }
      await this.chosen(id)
    })
  }

  /** Tell a running server about added or removed files. */
  private async refresh(): Promise<void> {
    if (!this.server?.running || this.active) return
    const loaded = await this.server.loaded().catch(() => [] as string[])
    const plan = await this.plan()
    if (!plan) return
    const keep = new Map(this.presets.filter(preset => loaded.includes(preset.modelId)).map(preset => [preset.modelId, preset]))
    this.presets = plan.presets.map(preset => keep.get(preset.modelId) ?? preset)
    await this.server.reload(renderPresets(this.presets)).catch(() => undefined)
  }
}

/** Every file a catalog model downloads. The draft model comes last because it only adds speed. */
function downloads(entry: CatalogEntry): CatalogAsset[] {
  return [...variantOf(entry).files, ...[entry.mmproj, entry.mtp_head, entry.draft].flatMap(asset => asset ?? [])]
}

/** `Qwen3.5-9B-Q4_K_M` → `Qwen3.5 9B`. */
export function displayName(id: string): string {
  const tested = testedModels.find(model => model.id === id)
  if (tested) return tested.name
  const entry = entryForModel(id)
  if (entry) return entry.display_name
  return id.replace(/[-_.](?:UD[-_])?(?:IQ|Q)\d[_A-Z0-9]*$/i, '').replace(/[-_](?:B?F16|F32)$/i, '').replace(/[-_]+/g, ' ').trim() || id
}

function message(error: unknown): string {
  return error instanceof Error && error.message ? error.message.slice(0, 300) : 'The local model setup did not finish. Try again.'
}

export const localRuntime = new LocalRuntime()
