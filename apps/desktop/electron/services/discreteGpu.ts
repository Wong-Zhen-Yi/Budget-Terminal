import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * A discrete GPU is a separate graphics card. The CPU's integrated graphics and virtual
 * displays do not qualify. NVIDIA counts from its PCI vendor even when the product name
 * is missing. AMD and Intel count only when the product name is a separate card (Radeon RX,
 * Radeon Pro, Intel Arc), because those vendors also ship integrated graphics.
 */

export interface GpuDevice { name: string; vendorId?: string }
export interface GpuCheck { devices: GpuDevice[]; failed: boolean }

const DISPLAY_CLASS = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'
const PCI_IDS = ['/usr/share/hwdata/pci.ids', '/usr/share/misc/pci.ids', '/usr/share/pci.ids']

export function hasDiscreteGpu(devices: readonly GpuDevice[]): boolean {
  return devices.some(isDiscreteGpu)
}

export function isDiscreteGpu(device: GpuDevice): boolean {
  const name = device.name.toLowerCase().replace(/\s+/g, ' ').trim()
  const vendor = (device.vendorId ?? '').toLowerCase().replace(/^0x/, '')
  if (isVirtual(name)) return false
  if (isIntegrated(name)) return false
  if (isDiscreteName(name)) return true
  return vendor === '10de' && !name
}

function isVirtual(name: string): boolean {
  return /virtual|vmware|virtualbox|hyper-v|remote desktop|indirect display|basic display|standard vga|\bqxl\b|virtio|cirrus|bochs|llvmpipe/.test(name)
}

function isIntegrated(name: string): boolean {
  return /\buhd graphics\b|\bhd graphics\b|\biris\b|radeon\(tm\) graphics|\bradeon graphics\b|\bvega graphics\b/.test(name)
}

function isDiscreteName(name: string): boolean {
  return /\bnvidia\b|\bgeforce\b|\bquadro\b|\brtx\b|\bgtx\b|\bradeon rx\b|\bradeon pro\b|\bradeon vii\b|\binstinct\b|\bfirepro\b|\barc\b/.test(name)
}

/** Product names from `reg query` of the Windows display class. One adapter per subkey. */
export function parseWindowsDisplayDrivers(text: string): GpuDevice[] {
  const devices: GpuDevice[] = []
  let name = ''
  let vendorId = ''
  const flush = () => {
    if (name || vendorId) devices.push({ name: name.trim(), ...(vendorId ? { vendorId } : {}) })
    name = ''
    vendorId = ''
  }
  for (const line of text.split(/\r?\n/)) {
    if (/^HKEY_/.test(line)) { flush(); continue }
    const desc = /^\s+DriverDesc\s+REG_\w+\s+(.*)$/.exec(line)
    if (desc) { name = desc[1]; continue }
    const id = /^\s+MatchingDeviceId\s+REG_\w+\s+.*VEN_([0-9A-Fa-f]{4})/i.exec(line)
    if (id) vendorId = id[1].toLowerCase()
  }
  flush()
  return devices.filter(device => device.name || device.vendorId)
}

/** The device line's product name from a pci.ids file, or an empty string. */
export function pciDeviceName(ids: string, vendorId: string, deviceId: string): string {
  const vendor = vendorId.toLowerCase().replace(/^0x/, '')
  const device = deviceId.toLowerCase().replace(/^0x/, '')
  let inVendor = false
  for (const line of ids.split('\n')) {
    if (!line || line.startsWith('#')) continue
    if (!line.startsWith('\t')) {
      inVendor = line.toLowerCase().startsWith(`${vendor} `) || line.toLowerCase().startsWith(`${vendor}\t`)
      continue
    }
    if (!inVendor || line.startsWith('\t\t')) continue
    const rest = line.slice(1)
    if (rest.toLowerCase().startsWith(`${device} `) || rest.toLowerCase().startsWith(`${device}\t`)) return rest.slice(device.length).trim()
  }
  return ''
}

export function gpusFromPci(devices: readonly { vendorId: string; deviceId: string }[], pciIds: string): GpuDevice[] {
  return devices.map(device => ({ vendorId: device.vendorId.replace(/^0x/i, '').toLowerCase(), name: pciDeviceName(pciIds, device.vendorId, device.deviceId) }))
}

function displayClass(value: string): boolean {
  const code = value.trim().toLowerCase().replace(/^0x/, '')
  return code.startsWith('0300') || code.startsWith('0302') || code.startsWith('0380')
}

/** VGA, 3D and display controllers under a PCI sysfs tree, named from pci.ids when it is provided. */
export async function readLinuxGpus(root: string, pciIds = ''): Promise<GpuDevice[]> {
  const directories = await readdir(root)
  const found: { vendorId: string; deviceId: string }[] = []
  for (const directory of directories) {
    const base = join(root, directory)
    const [classId, vendor, device] = await Promise.all([
      readFile(join(base, 'class'), 'utf8').catch(() => ''),
      readFile(join(base, 'vendor'), 'utf8').catch(() => ''),
      readFile(join(base, 'device'), 'utf8').catch(() => ''),
    ])
    if (!displayClass(classId) || !vendor.trim() || !device.trim()) continue
    found.push({ vendorId: vendor.trim(), deviceId: device.trim() })
  }
  return gpusFromPci(found, pciIds)
}

async function windowsGpus(): Promise<GpuDevice[]> {
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile('reg', ['query', DISPLAY_CLASS, '/s'], { windowsHide: true, timeout: 8_000, maxBuffer: 2 * 1024 * 1024 }, (error, output) => {
      if (output) resolve(output)
      else reject(error ?? new Error('The Windows display adapters could not be read.'))
    })
  })
  return parseWindowsDisplayDrivers(stdout)
}

async function linuxIds(): Promise<string> {
  for (const file of PCI_IDS) {
    const text = await readFile(file, 'utf8').catch(() => '')
    if (text) return text
  }
  return ''
}

/** Display adapters on this computer. `failed` means the list could not be read, which is not the same as an empty list. */
export async function listDisplayGpus(platform = process.platform): Promise<GpuCheck> {
  try {
    if (platform === 'win32') return { devices: await windowsGpus(), failed: false }
    return { devices: await readLinuxGpus('/sys/bus/pci/devices', await linuxIds()), failed: false }
  } catch {
    return { devices: [], failed: true }
  }
}
