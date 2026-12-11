import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isDiscreteGpu, listDisplayGpus, type GpuCheck } from '../discreteGpu.js'
import { engineArtifacts, type EngineBackend } from './engine.js'
import type { HardwareBudget } from './planner.js'

/** What this computer can give a local model. The memory rules are Hermes Agent's (hardware.py; see NOTICE). */

const MARGIN_FLOOR = 2 * 2 ** 30
const MARGIN_FRACTION = 0.09
const LAUNCH_HEADROOM = 2 ** 30
const UMA_HEADROOM = 0.2
const N1X = 'NVIDIA RTX Spark N1X'

export interface GpuSupport {
  state: 'ready' | 'missing' | 'unreadable'
  name: string
  backend: EngineBackend | null
}
interface NvidiaGpu { total: number; free: number; name: string; pciId: number | null }
interface EngineDevice { name: string; total: number; free: number }

export interface HardwareProbes {
  platform: NodeJS.Platform
  arch: string
  gpus: () => Promise<GpuCheck>
  run: (command: string, args: string[]) => Promise<string>
  ram: () => Promise<{ total: number; available: number }>
  glibc: () => [number, number] | null
}

function defaultRun(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true, timeout: 15_000, maxBuffer: 4 * 2 ** 20, cwd: path.isAbsolute(command) ? path.dirname(command) : undefined }, (error, stdout, stderr) => error ? reject(error) : resolve(`${stdout}${stderr}`))
  })
}

/** Total and available memory from /proc/meminfo, or null when it cannot be read. */
export function linuxRam(text: string): { total: number; available: number } | null {
  const field = (name: string) => { const match = new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(text); return match ? Number(match[1]) * 1024 : null }
  const total = field('MemTotal')
  const available = field('MemAvailable') ?? field('MemFree')
  return total && available !== null && available <= total ? { total, available } : null
}

async function defaultRam(): Promise<{ total: number; available: number }> {
  if (process.platform === 'linux') {
    const read = linuxRam(await readFile('/proc/meminfo', 'utf8').catch(() => ''))
    if (read) return read
  }
  if (process.platform === 'darwin') {
    const text = await defaultRun('/usr/bin/vm_stat', []).catch(() => '')
    const page = Number(/page size of (\d+)/.exec(text)?.[1] ?? 16384)
    const pages = ['free', 'inactive', 'purgeable', 'speculative'].reduce((sum, name) => sum + Number(new RegExp(`Pages ${name}:\\s+(\\d+)\\.`).exec(text)?.[1] ?? 0), 0)
    return { total: os.totalmem(), available: pages ? pages * page : Math.floor(os.totalmem() / 2) }
  }
  return { total: os.totalmem(), available: os.freemem() }
}

function defaultGlibc(): [number, number] | null {
  const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined
  const match = /^(\d+)\.(\d+)/.exec(report?.header?.glibcVersionRuntime ?? '')
  return match ? [Number(match[1]), Number(match[2])] : null
}

export function parseNvidiaSmi(text: string): NvidiaGpu[] {
  return text.split(/\r?\n/).flatMap(line => {
    const [total, free, name, pci] = line.split(',').map(part => part.trim())
    if (!name) return []
    const id = Number.parseInt(pci ?? '', 16)
    return [{ total: (Number(total) || 0) * 2 ** 20, free: (Number(free) || 0) * 2 ** 20, name, pciId: Number.isFinite(id) ? id : null }]
  })
}

/** Devices the installed engine reports: `  Vulkan0: AMD Radeon RX 7900 XTX (24560 MiB, 24000 MiB free)`. */
export function parseEngineDevices(text: string): EngineDevice[] {
  return text.split(/\r?\n/).flatMap(line => {
    const match = /^\s*[A-Za-z]+\d+:\s*(.*)\s\((\d+)\s*MiB,\s*(\d+)\s*MiB free\)\s*$/.exec(line)
    return match ? [{ name: match[1].trim(), total: Number(match[2]) * 2 ** 20, free: Number(match[3]) * 2 ** 20 }] : []
  })
}

/** Whether the pinned CUDA 13.5 build loads on this driver and card. Otherwise the Vulkan build runs instead. */
export function cudaLoads(driver: [number, number] | null, capabilities: readonly string[]): boolean {
  if (!driver) return false
  if (driver[0] > 13 || (driver[0] === 13 && driver[1] >= 5)) return true
  return driver[0] === 13 && capabilities.length > 0 && capabilities.every(capability => ['8.6', '8.9', '10.3', '12.0', '12.1'].includes(capability))
}

export class Hardware {
  private readonly probes: HardwareProbes
  private support: Promise<GpuSupport> | null = null
  constructor(probes: Partial<HardwareProbes> = {}) {
    this.probes = { platform: process.platform, arch: process.arch, gpus: () => listDisplayGpus(), run: defaultRun, ram: defaultRam, glibc: defaultGlibc, ...probes }
  }

  /** Cards do not change while the app runs. A list that could not be read is tried again. */
  gpu(): Promise<GpuSupport> {
    return this.support ??= this.readGpu().then(result => { if (result.state !== 'ready') this.support = null; return result })
  }

  /** A model only runs on a discrete graphics card or Apple silicon. Integrated graphics, virtual displays and CPU-only computers are refused. */
  private async readGpu(): Promise<GpuSupport> {
    const { platform, arch } = this.probes
    const missing: GpuSupport = { state: 'missing', name: '', backend: null }
    if (platform === 'darwin') return arch === 'arm64' ? { state: 'ready', name: 'Apple silicon', backend: 'metal' } : missing
    const check = await this.probes.gpus()
    if (check.failed) return { state: 'unreadable', name: '', backend: null }
    const cards = check.devices.filter(isDiscreteGpu)
    if (!cards.length) return missing
    const available = (backend: EngineBackend) => engineArtifacts(backend, platform, arch) !== null
    const nvidia = cards.some(card => card.vendorId === '10de' || /nvidia|geforce|quadro|rtx|gtx/i.test(card.name)) ? await this.nvidia() : null
    if (nvidia) {
      const glibc = platform === 'linux' && arch === 'x64' ? this.probes.glibc() : null
      const libc = !glibc || glibc[0] > 2 || glibc[1] >= 38
      if (available('cuda') && libc && await this.cudaReady()) return { state: 'ready', name: nvidia.name, backend: 'cuda' }
    }
    const name = nvidia?.name || cards[0].name || 'Graphics card'
    return available('vulkan') ? { state: 'ready', name, backend: 'vulkan' } : missing
  }

  private async smi(args: string[]): Promise<string> {
    const { platform, run } = this.probes
    const system = process.env.SystemRoot ?? 'C:\\Windows'
    const candidates = ['nvidia-smi', ...(platform === 'win32'
      ? [path.win32.join(system, 'System32', 'nvidia-smi.exe'), path.win32.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')]
      : ['/usr/lib/wsl/lib/nvidia-smi']).filter(file => existsSync(file))]
    for (const command of candidates) {
      try { return await run(command, args) } catch { /* Try the next known location. */ }
    }
    return ''
  }

  private async nvidia(): Promise<NvidiaGpu | null> {
    return parseNvidiaSmi(await this.smi(['--query-gpu=memory.total,memory.free,name,pci.device_id', '--format=csv,noheader,nounits']))[0] ?? null
  }

  private async cudaReady(): Promise<boolean> {
    const [header, capabilities] = await Promise.all([this.smi([]), this.smi(['--query-gpu=compute_cap', '--format=csv,noheader'])])
    const version = /CUDA (?:UMD )?Version\s*:\s*(\d+)\.(\d+)/.exec(header)
    return cudaLoads(version ? [Number(version[1]), Number(version[2])] : null, capabilities.split(/\s+/).filter(Boolean))
  }

  private async devices(engine: string | null): Promise<EngineDevice[]> {
    return engine ? parseEngineDevices(await this.probes.run(engine, ['--list-devices']).catch(() => '')) : []
  }

  /**
   * `capacity` prices models against the whole GPU. `live` subtracts what other programs hold now; `ownBytes` is what
   * this app's own model holds and frees before it reloads. Null when the graphics memory is not known yet.
   */
  async budget(engine: string | null, ownBytes = 0): Promise<{ capacity: HardwareBudget; live: HardwareBudget | null } | null> {
    const gpu = await this.gpu()
    if (gpu.state !== 'ready') return null
    const { platform } = this.probes
    const ram = await this.probes.ram()
    const make = (usable: number, total: number, extra: Partial<HardwareBudget>): HardwareBudget => ({
      usableVramBytes: Math.max(0, Math.trunc(usable)), totalDeviceBytes: total, ramAvailableBytes: 0, uma: false, gpuName: gpu.name, platform, gpuPciId: null, commitRoomBytes: null, ...extra })
    if (gpu.backend === 'metal') return { capacity: make(ram.total * (1 - UMA_HEADROOM), ram.total, { uma: true }), live: null }
    const nvidia = gpu.backend === 'cuda' ? await this.nvidia() : null
    const reported = nvidia ?? (await this.devices(engine)).filter(device => isDiscreteGpu({ name: device.name })).sort((a, b) => b.total - a.total)[0] ?? (gpu.backend === 'vulkan' ? await this.nvidia() : null)
    if (nvidia) {
      // NVIDIA unified memory: the driver's carve-out is far smaller than the pool the engine can use.
      const pool = nvidia.total > 0 && ram.total > 0 && !/N1X|GB10|Spark|Tegra|Orin|Thor/i.test(nvidia.name) ? 0 : (await this.devices(engine))[0]?.total ?? 0
      if (pool > nvidia.total * 1.5 && pool >= ram.total * 0.75) {
        const capacity = make(pool * (1 - UMA_HEADROOM), pool, { uma: true, gpuName: /N1X/i.test(nvidia.name) ? N1X : nvidia.name, gpuPciId: nvidia.pciId })
        const room = await this.commitRoom(ram.total, ownBytes)
        return { capacity, live: room === null ? null : { ...capacity, commitRoomBytes: room, usableVramBytes: Math.min(capacity.usableVramBytes, Math.trunc(room * (1 - UMA_HEADROOM))) } }
      }
    }
    if (!reported?.total) return null
    const margin = Math.max(MARGIN_FLOOR, Math.trunc(reported.total * MARGIN_FRACTION))
    const capacity = make(reported.total - margin, reported.total, { ramAvailableBytes: ram.total, gpuPciId: nvidia?.pciId ?? null })
    const others = Math.max(0, reported.total - reported.free - Math.max(0, ownBytes))
    return { capacity, live: { ...capacity, usableVramBytes: Math.min(capacity.usableVramBytes, Math.max(0, reported.total - others - LAUNCH_HEADROOM)) } }
  }

  /** Windows charges unified GPU memory to commit, so free commit is the real ceiling there. */
  private async commitRoom(ramTotal: number, ownBytes: number): Promise<number | null> {
    if (this.probes.platform !== 'win32') return null
    const text = await this.probes.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory']).catch(() => '')
    const free = Number(text.trim()) * 1024
    if (!free) return null
    return Math.max(0, Math.trunc(free + ownBytes / (1 - UMA_HEADROOM) - Math.max(MARGIN_FLOOR, Math.trunc(ramTotal * MARGIN_FRACTION))))
  }
}
