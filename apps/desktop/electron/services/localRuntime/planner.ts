import { archInt, archValue, architecture, headCountsKv, headDims, lazyBytes, recurrentStateBytes, vocabSize, type GgufHeader } from './gguf.js'

/**
 * Memory estimate, context window and launch flags for one local model.
 * Ported from Hermes Agent (estimator.py and context_policy.py; see NOTICE), so both apps load a model the same way.
 * Pure: no files, processes or React. `npm run probe:local-runtime` checks it against Hermes' own output.
 */

const GIB = 2 ** 30
const SWA_LAYER_FRACTION: Record<string, number> = { gemma3: 5 / 6, gemma2: 1 / 2 }
const SWA_DENSE_FIRST = new Set(['cohere2moe', 'modern-bert', 'smallthinker', 'laguna'])
const RECURRENT_STATE_PER_LAYER = 4 * 2 ** 20
const WINDOW_COMPUTE_BYTES: Record<string, number> = { qwen4exp: 46 }

/** Every local model starts with at least this context window. */
export const FLOOR = 64 * 1024
export const TARGET_WINDOW = 144 * 1024
export const RUNTIME_OVERHEAD_BYTES = Math.trunc(1.5 * GIB)
export const GROW_AT_OCCUPANCY = 0.85
const SPEED_FLOOR_TOK_S = 6
const EARLY_COST_FRACTION = 0.15
const DEFAULT_UBATCH = 512
const PREFILL_UBATCH = 2048

export type LayerKind = 'full' | 'swa' | 'recurrent'
export interface ModelProfile {
  name: string
  weightsBytes: number
  nCtxTrain: number
  layers: { kind: LayerKind; bytes: number }[]
  swaWindow: number
  moe: boolean
  architecture: string
  nVocab: number
  kvScale: number
  ffnBlockBytes: Map<number, number>
  lazyBytes: number
  windowComputePerToken: number
  measuredWindowCompute: number
  recurrentStateBytes: number
  kvQ8Ok: boolean
}
export interface HardwareBudget {
  usableVramBytes: number
  totalDeviceBytes: number
  ramAvailableBytes: number
  uma: boolean
  gpuName: string
  platform: string
  gpuPciId: number | null
  /** Windows unified memory only: commit left for the models and their prompt caches. */
  commitRoomBytes: number | null
}
export interface WindowDecision { window: number; spillBytes: number }
export interface Refusal { refusal: string }
export interface LaunchPlan { decision: WindowDecision | Refusal; mtpPrefill: boolean; overheadBytes: number; profile: ModelProfile }

export const refused = (decision: WindowDecision | Refusal): decision is Refusal => 'refusal' in decision
const spilled = (decision: WindowDecision) => decision.spillBytes > 0

/** Python's round(): halves go to the even neighbour. */
function roundHalfEven(value: number): number {
  const floor = Math.floor(value)
  const rest = value - floor
  return rest < 0.5 ? floor : rest > 0.5 ? floor + 1 : floor % 2 === 0 ? floor : floor + 1
}

export function profileFromGguf(header: GgufHeader): ModelProfile {
  const heads = headCountsKv(header)
  const dims = headDims(header)
  const swa = { k: archInt(header, 'attention.key_length_swa') || dims.k, v: archInt(header, 'attention.value_length_swa') || dims.v }
  const window = archInt(header, 'attention.sliding_window')
  const arch = architecture(header)
  const declared = archValue(header, 'attention.sliding_window_pattern')
  let pattern: number[] | null = null
  if (Array.isArray(declared)) pattern = declared.map(Number)
  else if (typeof declared === 'number' && declared > 0) {
    const layers = archInt(header, 'block_count')
    pattern = Array.from({ length: layers }, (_, index) => SWA_DENSE_FIRST.has(arch) ? (index % declared === 0 ? 0 : 1) : (index % declared < declared - 1 ? 1 : 0))
  }
  const hasPattern = pattern !== null && window > 0 && pattern.length === heads.length
  const fraction = !hasPattern && window > 0 ? SWA_LAYER_FRACTION[arch] ?? 0 : 0
  const swaLayers = roundHalfEven(heads.filter(count => count > 0).length * fraction)
  let seen = 0
  const layers = heads.map((count, index): { kind: LayerKind; bytes: number } => {
    if (count === 0) return { kind: 'recurrent', bytes: 0 }
    const isSwa = hasPattern ? !!pattern![index] : seen < swaLayers
    seen++
    const size = isSwa ? swa : dims
    return { kind: isSwa ? 'swa' : 'full', bytes: roundHalfEven(count * (size.k + size.v) * 2) }
  })
  const kvDims = [dims.k, dims.v, swa.k, swa.v]
  const lazy = lazyBytes(header)
  return {
    name: header.path, weightsBytes: header.tensorBytes - lazy, nCtxTrain: archInt(header, 'context_length'), layers, swaWindow: window,
    moe: archInt(header, 'expert_count') > 0, architecture: arch, nVocab: vocabSize(header), kvScale: 1, ffnBlockBytes: header.ffnBlockBytes,
    lazyBytes: lazy, windowComputePerToken: 0, measuredWindowCompute: 0, recurrentStateBytes: recurrentStateBytes(header),
    kvQ8Ok: kvDims.every(dim => dim > 0 && dim % 32 === 0),
  }
}

/** Memory that grows with the context window. */
export function ctxBytes(profile: ModelProfile, window: number, flashAttention = true): number {
  const factor = flashAttention && profile.kvQ8Ok ? (34 / 32) / 2 : 1
  let total = 0
  for (const layer of profile.layers) {
    if (layer.kind === 'recurrent') total += RECURRENT_STATE_PER_LAYER
    else total += layer.bytes * factor * (layer.kind === 'swa' ? Math.min(window, profile.swaWindow) : window)
  }
  return Math.trunc(total * profile.kvScale) + profile.windowComputePerToken * window
}

export function footprintBytes(profile: ModelProfile, window: number, overheadBytes = 0, flashAttention = true): number {
  return profile.weightsBytes + ctxBytes(profile, window, flashAttention) + Math.max(0, overheadBytes)
}

function physicsRefusal(profile: ModelProfile, budget: HardwareBudget, floor: number, overheadBytes: number): Refusal | null {
  const needed = footprintBytes(profile, Math.min(floor, profile.nCtxTrain || floor), overheadBytes)
  const available = budget.usableVramBytes + budget.ramAvailableBytes
  if (needed <= available) return null
  return { refusal: `Needs about ${(needed / GIB).toFixed(1)} GB of memory. This computer has about ${(available / GIB).toFixed(1)} GB available.` }
}

/** 64K → 96K → 144K → … → the model's own maximum. */
export function ladder(native: number): number[] {
  const rungs: number[] = []
  for (let step = FLOOR; step < native; step *= 1.5) rungs.push(Math.trunc(step))
  return [...rungs, native]
}

function initialWindow(profile: ModelProfile, budget: HardwareBudget, overheadBytes: number): WindowDecision | Refusal {
  const refusal = physicsRefusal(profile, budget, FLOOR, overheadBytes)
  if (refusal) return refusal
  const native = profile.nCtxTrain || FLOOR
  const rungs = ladder(native)
  const need = (rung: number) => footprintBytes(profile, rung, overheadBytes)
  let resident: number | null = null
  for (const rung of rungs) {
    if (need(rung) > budget.usableVramBytes) break
    resident = rung
  }
  let window: number
  if (resident !== null && resident >= Math.min(FLOOR, native)) window = resident
  else {
    const cap = Math.trunc(budget.usableVramBytes * EARLY_COST_FRACTION)
    window = Math.min(FLOOR, native)
    for (const rung of rungs) {
      if (rung < window) continue
      if (ctxBytes(profile, rung) > cap || need(rung) > budget.usableVramBytes + budget.ramAvailableBytes) break
      window = rung
    }
  }
  return { window, spillBytes: Math.max(0, need(window) - budget.usableVramBytes) }
}

/** GPU memory for the output buffers of the batch size launchKeys picks. */
export function logitsBytes(nVocab: number, mtp: boolean, mtpPrefill = false): number {
  const vocab = Math.max(0, Math.trunc(nVocab))
  if (mtp && mtpPrefill) return Math.trunc(2048 * vocab * 4 * 1.5)
  return mtp ? 512 * vocab * 4 * 2 : 2048 * vocab * 4
}

export interface PlanOptions { mtp?: boolean; fixedOverhead?: number; requestedWindow?: number }

/** The window and batch size one model launches with on this hardware. */
export function planLaunch(source: ModelProfile, budget: HardwareBudget, { mtp = false, fixedOverhead = RUNTIME_OVERHEAD_BYTES, requestedWindow }: PlanOptions = {}): LaunchPlan {
  const profile = mtp && source.kvScale === 1 ? { ...source, kvScale: 1.2 } : source
  const initial = new Map<boolean, WindowDecision | Refusal>()
  const candidate = (stacked: boolean): LaunchPlan => {
    const perToken = (profile.measuredWindowCompute || WINDOW_COMPUTE_BYTES[profile.architecture] || 0) * (stacked || !mtp ? PREFILL_UBATCH : DEFAULT_UBATCH) * (mtp ? 2 : 1)
    const posture = { ...profile, windowComputePerToken: perToken }
    const overheadBytes = fixedOverhead + logitsBytes(profile.nVocab, mtp, stacked)
    let decision = initialWindow(posture, budget, overheadBytes)
    initial.set(stacked, decision)
    if (!refused(decision) && requestedWindow) {
      const target = Math.min(requestedWindow, profile.nCtxTrain || requestedWindow)
      if (target > decision.window && !physicsRefusal(posture, budget, target, overheadBytes)) {
        decision = { window: target, spillBytes: Math.max(0, footprintBytes(posture, target, overheadBytes) - budget.usableVramBytes) }
      }
    }
    return { decision, mtpPrefill: stacked, overheadBytes, profile: posture }
  }
  const lean = candidate(false)
  if (!mtp) return lean
  const stacked = candidate(true)
  if (refused(stacked.decision)) return lean
  if (refused(lean.decision)) return stacked
  if (stacked.decision.window < lean.decision.window) return lean
  if (!spilled(stacked.decision)) return stacked
  const stackedInitial = initial.get(true)!
  const leanInitial = initial.get(false)!
  if (requestedWindow && !refused(stackedInitial) && !refused(leanInitial) && !spilled(stackedInitial) && stackedInitial.window >= leanInitial.window
    && stacked.decision.window > stackedInitial.window && spilled(lean.decision)) return stacked
  return lean
}

/** Narrow a plan that fits on the GPU to what the GPU has free now. Never moves weights off the GPU. */
export function fitToFreeMemory(plan: LaunchPlan, profile: ModelProfile, live: HardwareBudget, options: Omit<PlanOptions, 'requestedWindow'> = {}): LaunchPlan {
  const { decision } = plan
  if (refused(decision) || spilled(decision)) return plan
  const now = planLaunch(profile, live, options)
  if (!refused(now.decision) && !spilled(now.decision)) return now.decision.window >= decision.window ? plan : now
  const floor = Math.min(FLOOR, profile.nCtxTrain || FLOOR)
  return decision.window <= floor ? plan : { ...plan, decision: { window: floor, spillBytes: 0 } }
}

/** The next context window when a conversation fills the current one, or null when older messages should be summarized instead. */
export function nextWindow(profile: ModelProfile, budget: HardwareBudget, { currentWindow, tokensPerSecond, idle }: { currentWindow: number; tokensPerSecond: number | null; idle: boolean }): number | null {
  const native = profile.nCtxTrain || currentWindow
  if (currentWindow >= native || !idle) return null
  if (tokensPerSecond !== null && tokensPerSecond < SPEED_FLOOR_TOK_S) return null
  const rung = ladder(native).find(step => step > currentWindow) ?? native
  return profile.weightsBytes + ctxBytes(profile, rung) > budget.usableVramBytes + budget.ramAvailableBytes ? null : rung
}

function recurrentSpillBlocks(profile: ModelProfile, spillBytes: number): number[] {
  const recurrent = profile.layers.flatMap((layer, index) => layer.kind === 'recurrent' ? [index] : [])
  if (recurrent.some(index => !profile.ffnBlockBytes.has(index))) return recurrent
  const chosen: number[] = []
  let covered = 0
  for (const index of recurrent) {
    if (covered >= spillBytes) break
    chosen.push(index)
    covered += profile.ffnBlockBytes.get(index)!
  }
  return chosen
}

/** llama-server preset keys for a plan. */
export function launchKeys(profile: ModelProfile, decision: WindowDecision, { mtp = false, mtpPrefill = false, mtpDepth = 3, uma = false }: { mtp?: boolean; mtpPrefill?: boolean; mtpDepth?: number; uma?: boolean } = {}): Record<string, string> {
  const keys: Record<string, string> = { 'ctx-size': String(decision.window) }
  if (mtp) {
    keys['spec-type'] = 'draft-mtp'
    keys['spec-draft-n-max'] = String(mtpDepth)
    if (mtpPrefill) { keys['batch-size'] = '4096'; keys['ubatch-size'] = String(PREFILL_UBATCH) }
  } else {
    keys['batch-size'] = String(PREFILL_UBATCH)
    keys['ubatch-size'] = String(PREFILL_UBATCH)
  }
  const kv = profile.kvQ8Ok ? 'q8_0' : 'f16'
  keys['cache-type-k'] = kv
  keys['cache-type-v'] = kv
  keys['flash-attn'] = 'on'
  if (spilled(decision) && !uma) {
    const blocks = profile.moe ? [] : recurrentSpillBlocks(profile, decision.spillBytes)
    if (profile.moe) keys['override-tensor'] = String.raw`blk\.\d+\.ffn_.*_exps\.weight=CPU`
    else if (blocks.length) keys['override-tensor'] = String.raw`blk\.(${blocks.join('|')})\.ffn_.*\.weight=CPU`
  }
  return keys
}
