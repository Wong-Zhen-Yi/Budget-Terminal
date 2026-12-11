import { z } from 'zod'
import packaged from './catalog.json'
import { modelIdFromFile } from './gguf.js'
import { FLOOR, RUNTIME_OVERHEAD_BYTES, TARGET_WINDOW, planLaunch, refused, type HardwareBudget, type LaunchPlan, type ModelProfile } from './planner.js'

/**
 * Hermes Agent's local model catalog (see NOTICE). The packaged copy works offline; a newer copy is read from
 * Hermes' repository at most every six hours and kept in memory, so Budget Terminal offers the models Hermes offers.
 */

const safePath = z.string().min(1).max(300).refine(value => !value.startsWith('/') && !value.includes('\\') && !value.split('/').some(part => !part || part === '.' || part === '..'))
const repo = z.string().regex(/^[\w.-]+\/[\w.-]+$/)
const asset = z.object({
  path: safePath, size_bytes: z.number().int().positive(), local: z.string().regex(/^[\w.-]+$/).optional(), repo: repo.optional(),
  revision: z.string().regex(/^[\w.-]+$/).default('main'),
})
const entrySchema = z.object({
  id: z.string().regex(/^[\w.-]+$/), display_name: z.string().min(1).max(100), description: z.string().max(300), repo,
  variants: z.array(z.object({ quant: z.string().max(40), files: z.array(asset).min(1), lazy_bytes: z.number().int().nonnegative().default(0) })).min(1),
  n_ctx_train: z.number().int().positive(), full_layers: z.number().int(), recurrent_layers: z.number().int(), per_layer_f16: z.number().int(),
  swa_layers: z.number().int().default(0), swa_window: z.number().int().default(0), moe: z.boolean().default(false), mtp: z.boolean().default(false),
  mtp_draft_depth: z.number().int().default(3), n_vocab: z.number().int().default(0), architecture: z.string().default(''),
  window_compute_bytes: z.number().int().default(0), mmproj: asset.optional(), draft: asset.optional(), mtp_head: asset.optional(),
  draft_spec_type: z.string().default('draft-dspark'), draft_depth: z.number().int().default(3), draft_min_engine: z.string().default(''),
  sampling: z.record(z.string().regex(/^[\w-]+$/), z.string().regex(/^[^\r\n]*$/)).default({}), min_engine: z.string().default(''), quality: z.number().default(0),
  decode_fraction: z.number().positive().default(1), recommend: z.boolean().default(true),
  reasoning_efforts: z.array(z.string()).default([]), reasoning_effort_overrides: z.record(z.string(), z.string()).default({}),
})
const catalogSchema = z.object({ schema_version: z.literal(3), models: z.array(entrySchema).max(100) })

export type CatalogAsset = z.infer<typeof asset>
export type CatalogEntry = z.infer<typeof entrySchema>
export type CatalogVariant = CatalogEntry['variants'][number]

const CATALOG_URL = 'https://raw.githubusercontent.com/NousResearch/hermes-agent/main/hermes_cli/local_runtime/catalog.json'
const REFRESH_MS = 6 * 60 * 60_000
let entries: CatalogEntry[] = catalogSchema.parse(packaged).models
let attempted = 0

export function catalogEntries(): readonly CatalogEntry[] { return entries }

/** Read the current catalog in the background. Any failure keeps the copy already in use. */
export async function refreshCatalog(fetchImpl: typeof fetch = globalThis.fetch): Promise<boolean> {
  if (attempted && Date.now() - attempted < REFRESH_MS) return false
  attempted = Date.now()
  try {
    const response = await fetchImpl(CATALOG_URL, { signal: AbortSignal.timeout(10_000) })
    if (!response.ok) return false
    entries = catalogSchema.parse(await response.json()).models
    return true
  } catch { return false }
}

export const assetName = (file: CatalogAsset): string => file.local ?? file.path.split('/').at(-1)!
export const variantOf = (entry: CatalogEntry): CatalogVariant => entry.variants.at(-1)!
export const variantModelId = (variant: CatalogVariant): string => modelIdFromFile(variant.files[0].path)
export const variantBytes = (variant: CatalogVariant): number => variant.files.reduce((sum, file) => sum + file.size_bytes, 0)
export function entryForModel(modelId: string): CatalogEntry | null {
  return entries.find(entry => entry.variants.some(variant => variantModelId(variant) === modelId)) ?? null
}
export function engineBuild(tag: string): number {
  const build = Number(tag.replace(/^b/, ''))
  return Number.isFinite(build) ? build : 0
}

/** The profile a model is priced with before it is downloaded. */
function catalogProfile(entry: CatalogEntry, variant: CatalogVariant): ModelProfile {
  const repeat = (kind: ModelProfile['layers'][number]['kind'], count: number, bytes: number) => Array.from({ length: count }, () => ({ kind, bytes }))
  return {
    name: entry.display_name, weightsBytes: variantBytes(variant) - variant.lazy_bytes, nCtxTrain: entry.n_ctx_train,
    layers: [...repeat('full', entry.full_layers, entry.per_layer_f16), ...repeat('swa', entry.swa_layers, entry.per_layer_f16), ...repeat('recurrent', entry.recurrent_layers, 0)],
    swaWindow: entry.swa_window, moe: entry.moe, architecture: entry.architecture, nVocab: entry.n_vocab,
    kvScale: entry.mtp || entry.mtp_head ? 1.2 : 1, ffnBlockBytes: new Map(), lazyBytes: variant.lazy_bytes, windowComputePerToken: 0,
    measuredWindowCompute: entry.window_compute_bytes, recurrentStateBytes: 0, kvQ8Ok: true,
  }
}

/** A downloaded file's profile with what Hermes measured for this catalog model. */
export function asMeasured(entry: CatalogEntry, profile: ModelProfile): ModelProfile {
  if (!entry.window_compute_bytes) return profile
  return { ...profile, measuredWindowCompute: entry.window_compute_bytes, layers: profile.layers.map(layer => layer.kind === 'full' ? { ...layer, bytes: entry.per_layer_f16 } : layer) }
}

export function catalogPlan(entry: CatalogEntry, budget: HardwareBudget): LaunchPlan {
  const companions = [entry.mmproj, entry.mtp_head].reduce((sum, file) => sum + (file?.size_bytes ?? 0), 0)
  return planLaunch(catalogProfile(entry, variantOf(entry)), budget, { mtp: entry.mtp || !!entry.mtp_head, fixedOverhead: RUNTIME_OVERHEAD_BYTES + companions })
}

export type CatalogFit = 'best-large-window' | 'best-fits' | 'smallest-fits-spilled' | null
export function catalogFit(entry: CatalogEntry, budget: HardwareBudget): CatalogFit {
  const { decision } = catalogPlan(entry, budget)
  if (refused(decision)) return null
  if (decision.spillBytes > 0) return 'smallest-fits-spilled'
  return decision.window >= Math.min(TARGET_WINDOW, entry.n_ctx_train || FLOOR) ? 'best-large-window' : 'best-fits'
}

/** Hermes' estimate of reply speed. It orders models and is never shown as a measurement. */
export function predictedSpeed(entry: CatalogEntry, budget: HardwareBudget, spilledModel = false): number {
  const bandwidth = spilledModel ? 80 : budget.uma ? 210 : 1000
  return bandwidth * 1e9 / Math.max(1, variantBytes(variantOf(entry)) * entry.decode_fraction)
}

/** The best model that runs entirely on the GPU at a comfortable speed, or null. */
export function recommendedEntry(budget: HardwareBudget, engineTag: string): CatalogEntry | null {
  const resident = entries.filter(entry => {
    if (!entry.recommend || (entry.min_engine && engineBuild(engineTag) < engineBuild(entry.min_engine))) return false
    const fit = catalogFit(entry, budget)
    return fit === 'best-large-window' || fit === 'best-fits'
  })
  const spark = budget.platform === 'win32' && budget.gpuName === 'NVIDIA RTX Spark N1X' ? ['qwen4-35b-a3b', 'qwen3.8-27b'] : []
  for (const id of spark) { const hit = resident.find(entry => entry.id === id); if (hit) return hit }
  const pleasant = resident.filter(entry => predictedSpeed(entry, budget) >= 20)
  return pleasant.sort((a, b) => b.quality - a.quality || variantBytes(variantOf(a)) - variantBytes(variantOf(b)))[0] ?? null
}
