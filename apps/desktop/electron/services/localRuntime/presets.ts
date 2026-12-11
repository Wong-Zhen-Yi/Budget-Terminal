import { existsSync } from 'node:fs'
import path from 'node:path'
import { asMeasured, assetName, engineBuild, entryForModel, type CatalogAsset, type CatalogEntry } from './catalog.js'
import { modelIdFromFile, readGgufHeader, samplingDefaults } from './gguf.js'
import { RUNTIME_OVERHEAD_BYTES, ctxBytes, fitToFreeMemory, footprintBytes, launchKeys, logitsBytes, planLaunch, profileFromGguf, refused, type HardwareBudget, type LaunchPlan, type ModelProfile } from './planner.js'

/** The llama-server preset for each model on disk. Ported from Hermes Agent (presets.py; see NOTICE). */

export interface PresetEntry {
  modelId: string
  file: string
  window: number
  spilled: boolean
  refusal: string | null
  keys: Record<string, string> | null
  /** Estimated GPU memory while loaded. */
  footprint: number
  vision: boolean
}
export interface PresetContext {
  budget: HardwareBudget
  /** Capacity less what other programs hold on the GPU now. */
  live: HardwareBudget | null
  engineTag: string
  /** How many models may stay loaded at once. */
  residents?: number
  windows?: Readonly<Record<string, number>>
}

const DRAFT_CONTEXT_BYTES = 512 * 2 ** 20
const PROMPT_CACHE_MAX = 8 * 2 ** 30
const PROMPT_CACHE_MIN = 512 * 2 ** 20
const UMA_HEADROOM = 0.2

/** The companion file beside a model, when it is downloaded. */
export function companionPath(file: string, asset: CatalogAsset | undefined): string | null {
  if (!asset) return null
  const candidate = path.join(path.dirname(file), 'assets', assetName(asset))
  return existsSync(candidate) ? candidate : null
}

function runsMtp(entry: CatalogEntry | null, mtpHead: string | null): boolean {
  return !!entry && (entry.mtp || mtpHead !== null)
}

/** Use the catalog's one-slot draft model in place of MTP when the GPU holds both. */
function dflashPlan(entry: CatalogEntry | null, file: string, profile: ModelProfile, context: PresetContext, fixedOverhead: number, requestedWindow: number | undefined, windowWithout: number): LaunchPlan | null {
  if (!entry?.draft || entry.draft_spec_type !== 'draft-dflash' || !companionPath(file, entry.draft)) return null
  if (engineBuild(context.engineTag) < engineBuild(entry.draft_min_engine || 'b0')) return null
  const lean = { ...profile, kvScale: 1 }
  const overhead = fixedOverhead + entry.draft.size_bytes + lean.recurrentStateBytes * (entry.draft_depth + 1) + DRAFT_CONTEXT_BYTES
  let plan = planLaunch(lean, context.budget, { fixedOverhead: overhead, requestedWindow })
  if (context.live) {
    const now = planLaunch(lean, context.live, { fixedOverhead: overhead })
    if (refused(now.decision) || now.decision.spillBytes > 0) return null
    plan = fitToFreeMemory(plan, lean, context.live, { fixedOverhead: overhead })
  }
  if (refused(plan.decision) || plan.decision.spillBytes > 0) return null
  const native = profile.nCtxTrain || plan.decision.window
  if (requestedWindow && plan.decision.window < Math.min(requestedWindow, native)) return null
  return plan.decision.window < Math.min(windowWithout, Math.floor(native / 2)) ? null : plan
}

function dsparkFits(draft: string, plan: LaunchPlan, window: number, budget: HardwareBudget): boolean {
  try {
    const profile = profileFromGguf(readGgufHeader(draft))
    const need = footprintBytes(profile, window, RUNTIME_OVERHEAD_BYTES + logitsBytes(profile.nVocab, false), false)
    return footprintBytes(plan.profile, window, plan.overheadBytes) + need <= budget.usableVramBytes + budget.ramAvailableBytes
      && ctxBytes(plan.profile, window) + plan.overheadBytes + need <= budget.usableVramBytes
  } catch { return false }
}

/** Windows unified memory: the prompt cache shares free commit with the model. */
function usableBesidePromptCache(live: HardwareBudget, residents: number): number {
  if (live.commitRoomBytes === null) return live.usableVramBytes
  const share = Math.floor(live.commitRoomBytes / Math.max(1, residents)) - PROMPT_CACHE_MIN
  return Math.min(live.usableVramBytes, Math.max(0, Math.trunc(share * (1 - UMA_HEADROOM))))
}
function promptCacheBytes(live: HardwareBudget | null, modelBytes: number, residents: number): number | null {
  if (!live || live.commitRoomBytes === null || modelBytes <= 0) return null
  const count = Math.max(1, residents)
  const cache = Math.min(PROMPT_CACHE_MAX, Math.floor(Math.max(0, live.commitRoomBytes - count * Math.trunc(modelBytes / (1 - UMA_HEADROOM))) / count))
  return cache >= PROMPT_CACHE_MIN ? cache : 0
}

export function modelProfile(file: string): ModelProfile {
  const profile = profileFromGguf(readGgufHeader(file))
  const entry = entryForModel(modelIdFromFile(file))
  return entry ? asMeasured(entry, profile) : profile
}

/** The launch decision for one model file, or null when its header cannot be read. */
export function presetForModel(file: string, context: PresetContext): PresetEntry | null {
  const modelId = modelIdFromFile(file)
  const residents = context.residents ?? 1
  let profile: ModelProfile
  let sampling: Record<string, string>
  try {
    profile = modelProfile(file)
    sampling = samplingDefaults(readGgufHeader(file))
  } catch { return null }
  const entry = entryForModel(modelId)
  const mmproj = companionPath(file, entry?.mmproj)
  const mtpHead = companionPath(file, entry?.mtp_head)
  const mtp = runsMtp(entry, mtpHead)
  const fixedOverhead = RUNTIME_OVERHEAD_BYTES + (mmproj ? entry!.mmproj!.size_bytes : 0) + (mtpHead ? entry!.mtp_head!.size_bytes : 0)
  const requestedWindow = context.windows?.[modelId]
  let plan = planLaunch(profile, context.budget, { mtp, fixedOverhead, requestedWindow })
  const live = context.live && context.live.commitRoomBytes !== null ? { ...context.live, usableVramBytes: usableBesidePromptCache(context.live, residents) } : context.live
  if (live) plan = fitToFreeMemory(plan, profile, live, { mtp, fixedOverhead })
  if (refused(plan.decision)) return { modelId, file, window: 0, spilled: false, refusal: plan.decision.refusal, keys: null, footprint: 0, vision: !!mmproj }
  const dflash = plan.decision.spillBytes > 0 ? null : dflashPlan(entry, file, profile, { ...context, live }, fixedOverhead, requestedWindow, plan.decision.window)
  if (dflash) plan = dflash
  const decision = plan.decision
  if (refused(decision)) return null
  const keys = launchKeys(profile, decision, { mtp: mtp && !dflash, mtpPrefill: plan.mtpPrefill, mtpDepth: entry?.mtp_draft_depth ?? 3, uma: context.budget.uma })
  const footprint = footprintBytes(plan.profile, decision.window, plan.overheadBytes)
  keys.model = file
  const cache = promptCacheBytes(live, footprint, residents)
  if (cache !== null) keys['cache-ram'] = String(Math.floor(cache / 2 ** 20))
  if (profile.lazyBytes) keys['lazy-mode'] = 'on'
  if (entry && mtp) { keys['backend-sampling'] = 'on'; keys['spec-draft-backend-sampling'] = 'on' }
  for (const [key, value] of Object.entries({ ...entry?.sampling, ...sampling })) keys[key] ??= value
  if (mmproj) keys.mmproj = mmproj
  if (mtpHead) keys['model-draft'] = mtpHead
  if (dflash) {
    keys['model-draft'] = companionPath(file, entry!.draft)!
    keys['spec-type'] = 'draft-dflash'
    keys['spec-draft-n-max'] = String(entry!.draft_depth)
    keys.parallel = '1'
  }
  const draft = decision.spillBytes > 0 && entry?.draft_spec_type === 'draft-dspark' ? companionPath(file, entry.draft) : null
  if (draft && dsparkFits(draft, plan, decision.window, context.budget)) {
    keys['model-draft'] = draft
    keys['spec-type'] = 'draft-dspark'
    keys['spec-draft-n-max'] = '3'
  }
  return { modelId, file, window: decision.window, spilled: decision.spillBytes > 0, refusal: null, keys, footprint, vision: !!mmproj }
}

export function planPresets(files: readonly string[], context: PresetContext): PresetEntry[] {
  return files.flatMap(file => presetForModel(file, context) ?? [])
}

/** How many models may stay loaded together: more than one only while the largest fits twice. */
export function residentLimit(presets: readonly PresetEntry[], budget: HardwareBudget, configured = 4): number {
  const largest = Math.max(0, ...presets.map(preset => preset.footprint))
  return largest > 0 && budget.usableVramBytes > 0 ? Math.max(1, Math.min(configured, Math.floor(budget.usableVramBytes / largest))) : configured
}

export function renderPresets(presets: readonly PresetEntry[]): string {
  return presets.flatMap(preset => preset.keys && !/[\r\n\]]/.test(preset.modelId) && !/[\r\n]/.test(preset.file)
    ? [`[${preset.modelId}]\n${Object.entries(preset.keys).map(([key, value]) => `${key} = ${value}`).join('\n')}\n`] : []).join('\n')
}

