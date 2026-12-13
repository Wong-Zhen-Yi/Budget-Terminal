import type { HardwareBudget } from './planner.js'
import type { LocalModelFit } from '../../shared/contract.js'

/** Find GGUF models on Hugging Face. Public search only: no account, and nothing about the user is sent but the search words. */

const HUB = 'https://huggingface.co'
const ROUGH_OVERHEAD = 4 * 2 ** 30
const SPLIT = /-(\d{5})-of-(\d{5})\.gguf$/i
export const REPO = /^[\w.-]+\/[\w.-]+$/

export interface HubFile { label: string; paths: string[]; bytes: number; fit: LocalModelFit }

async function json(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(response.status === 404 ? 'That model was not found on Hugging Face.' : 'Hugging Face could not be reached. Try again.')
  return response.json()
}

export async function searchHub(query: string, fetchImpl: typeof fetch = globalThis.fetch): Promise<{ repo: string; downloads: number }[]> {
  const rows = await json(`${HUB}/api/models?search=${encodeURIComponent(query.trim().slice(0, 100))}&filter=gguf&sort=downloads&direction=-1&limit=20`, fetchImpl)
  return (Array.isArray(rows) ? rows : []).flatMap(row => {
    const { id, downloads, gated } = row as { id?: unknown; downloads?: unknown; gated?: unknown }
    return typeof id === 'string' && REPO.test(id) && !gated ? [{ repo: id, downloads: Number(downloads) || 0 }] : []
  })
}

export function roughFit(bytes: number, budget: HardwareBudget | null): LocalModelFit {
  if (!budget) return 'unknown'
  const need = bytes + ROUGH_OVERHEAD
  return need <= budget.usableVramBytes ? 'gpu' : need <= budget.usableVramBytes + budget.ramAvailableBytes ? 'ram' : 'too-big'
}

/** The models in one repository. Split files are one entry; projector and draft files are left out. */
export async function hubFiles(repo: string, budget: HardwareBudget | null, fetchImpl: typeof fetch = globalThis.fetch): Promise<HubFile[]> {
  if (!REPO.test(repo)) throw new Error('Choose a model from the search results.')
  const rows = await json(`${HUB}/api/models/${repo}/tree/main?recursive=true`, fetchImpl)
  const groups = new Map<string, { path: string; bytes: number }[]>()
  for (const row of Array.isArray(rows) ? rows : []) {
    const { path, size } = row as { path?: unknown; size?: unknown }
    if (typeof path !== 'string' || !/\.gguf$/i.test(path) || path.split('/').some(part => !part || part === '..' || part === '.')) continue
    const name = path.split('/').at(-1)!.toLowerCase()
    if (/^(?:mmproj|dspark|mtp-)/.test(name) || /(?:^|[-_.])mmproj(?:[-_.]|$)/.test(name) || name.includes('draft') || name.includes('dflash')) continue
    const key = path.replace(SPLIT, '')
    groups.set(key, [...groups.get(key) ?? [], { path, bytes: Number(size) || 0 }])
  }
  return [...groups.values()].map(parts => {
    parts.sort((a, b) => a.path.localeCompare(b.path))
    const bytes = parts.reduce((sum, part) => sum + part.bytes, 0)
    const label = /(?:IQ|Q)\d[_A-Z0-9]*|B?F16|F32/i.exec(parts[0].path.split('/').at(-1)!)?.[0].toUpperCase() ?? parts[0].path
    return { label, paths: parts.map(part => part.path), bytes, fit: roughFit(bytes, budget) }
  }).sort((a, b) => b.bytes - a.bytes)
}
