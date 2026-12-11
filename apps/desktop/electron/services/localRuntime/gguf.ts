import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import path from 'node:path'

/** GGUF metadata and tensor-table reader. It reads the header only, so it is quick on multi-gigabyte files. Ported from Hermes Agent; see NOTICE. */

const SPLIT_PART = /-(\d{5})-of-(\d{5})\.gguf$/
const FFN_WEIGHT = /^blk\.(\d+)\.ffn_.*\.weight/
const SSM_CONV = /^blk\.(\d+)\.ssm_conv1d\.weight/
const LAZY_READ_TENSORS: Record<string, readonly string[]> = { qwen4exp: ['per_layer_token_embd.weight'], gemma4: ['per_layer_token_embd.weight'] }
const LAZY_READ_MIN_BYTES = 4 * 2 ** 30
/** ggml tensor type id → [block bytes, block elements]. */
const TYPE_SIZES: Record<number, readonly [number, number]> = {
  0: [4, 1], 1: [2, 1], 2: [18, 32], 3: [20, 32], 6: [22, 32], 7: [24, 32], 8: [34, 32], 9: [36, 32], 10: [84, 256], 11: [110, 256],
  12: [144, 256], 13: [176, 256], 14: [210, 256], 15: [292, 256], 16: [66, 256], 17: [74, 256], 18: [98, 256], 19: [50, 256], 20: [18, 32],
  21: [110, 256], 22: [82, 256], 23: [136, 256], 24: [1, 1], 25: [2, 1], 26: [4, 1], 27: [8, 1], 28: [8, 1], 29: [56, 256], 30: [2, 1],
  39: [17, 32], 40: [36, 64], 41: [18, 128], 42: [18, 64],
}
const SAMPLING_KEYS: Record<string, string> = { temp: 'temp', temperature: 'temp', top_p: 'top-p', top_k: 'top-k', min_p: 'min-p', repeat_penalty: 'repeat-penalty', presence_penalty: 'presence-penalty' }
/** Arrays longer than this (token lists) keep only their length. */
const KEEP_ARRAY = 4096
type Scalar = number | string | boolean
type Value = Scalar | Scalar[] | { length: number }

export interface GgufHeader {
  path: string
  metadata: Map<string, Value>
  tensorBytes: number
  embdTableBytes: number
  ffnBlockBytes: Map<number, number>
  lazyCandidates: Map<string, number>
  recurrentBlocks: Set<number>
}

/** Model id from a GGUF file name: the split-part suffix is not part of it. */
export function modelIdFromFile(file: string): string {
  return path.basename(file).replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/, '')
}

class Reader {
  private buffer = Buffer.alloc(0)
  private offset = 0
  private position = 0
  constructor(private fd: number, private file: string) {}
  take(count: number): Buffer {
    if (this.buffer.length - this.offset < count) {
      const rest = this.buffer.subarray(this.offset)
      const next = Buffer.alloc(Math.max(count - rest.length, 1 << 20))
      const read = readSync(this.fd, next, 0, next.length, this.position)
      this.position += read
      this.buffer = Buffer.concat([rest, next.subarray(0, read)])
      this.offset = 0
      if (this.buffer.length < count) throw new Error(`truncated GGUF header: ${this.file}`)
    }
    const slice = this.buffer.subarray(this.offset, this.offset + count)
    this.offset += count
    return slice
  }
  u32() { return this.take(4).readUInt32LE() }
  u64() {
    const value = this.take(8).readBigUInt64LE()
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`unreadable GGUF header: ${this.file}`)
    return Number(value)
  }
  text() {
    const length = this.u64()
    if (length > 64 * 2 ** 20) throw new Error(`unreadable GGUF header: ${this.file}`)
    return this.take(length).toString('utf8')
  }
  value(type: number): Value {
    switch (type) {
      case 0: return this.take(1).readUInt8()
      case 1: return this.take(1).readInt8()
      case 2: return this.take(2).readUInt16LE()
      case 3: return this.take(2).readInt16LE()
      case 4: return this.u32()
      case 5: return this.take(4).readInt32LE()
      case 6: return this.take(4).readFloatLE()
      case 7: return this.take(1).readUInt8() !== 0
      case 8: return this.text()
      case 9: {
        const inner = this.u32()
        const length = this.u64()
        if (length > KEEP_ARRAY || inner === 9) {
          for (let index = 0; index < length; index++) this.value(inner)
          return { length }
        }
        return Array.from({ length }, () => this.value(inner) as Scalar)
      }
      case 10: return Number(this.take(8).readBigUInt64LE())
      case 11: return Number(this.take(8).readBigInt64LE())
      case 12: return this.take(8).readDoubleLE()
      default: throw new Error(`unreadable GGUF header: ${this.file}`)
    }
  }
}

function readPart(file: string): GgufHeader {
  const fd = openSync(file, 'r')
  try {
    const reader = new Reader(fd, file)
    if (reader.take(4).toString('latin1') !== 'GGUF') throw new Error(`not a GGUF file: ${file}`)
    reader.u32()
    const tensors = reader.u64()
    const keys = reader.u64()
    const header: GgufHeader = { path: file, metadata: new Map(), tensorBytes: 0, embdTableBytes: 0, ffnBlockBytes: new Map(), lazyCandidates: new Map(), recurrentBlocks: new Set() }
    for (let index = 0; index < keys; index++) {
      const key = reader.text()
      header.metadata.set(key, reader.value(reader.u32()))
    }
    for (let index = 0; index < tensors; index++) {
      const name = reader.text()
      const dims = reader.u32()
      let elements = 1
      for (let dim = 0; dim < dims; dim++) elements *= reader.u64()
      const type = reader.u32()
      reader.take(8)
      const size = TYPE_SIZES[type]
      if (!size) throw new Error(`unknown ggml tensor type ${type} in ${file}`)
      const bytes = Math.floor(elements / size[1]) * size[0]
      header.tensorBytes += bytes
      const ffn = FFN_WEIGHT.exec(name)
      const ssm = SSM_CONV.exec(name)
      if (name === 'token_embd.weight') header.embdTableBytes = bytes
      else if (ffn) header.ffnBlockBytes.set(Number(ffn[1]), (header.ffnBlockBytes.get(Number(ffn[1])) ?? 0) + bytes)
      else if (name === 'per_layer_token_embd.weight') header.lazyCandidates.set(name, bytes)
      else if (ssm) header.recurrentBlocks.add(Number(ssm[1]))
    }
    return header
  } finally { closeSync(fd) }
}

/** Every on-disk part of the split a file belongs to, or just that file. */
export function splitParts(file: string): string[] {
  const match = SPLIT_PART.exec(file)
  if (!match) return [file]
  const stem = file.slice(0, match.index)
  return Array.from({ length: Number(match[2]) }, (_, index) => `${stem}-${String(index + 1).padStart(5, '0')}-of-${match[2]}.gguf`).filter(part => existsSync(part))
}

/** A model file that can be served: a single file, or the first part of a split whose every part is present. */
export function isServable(file: string): boolean {
  const match = SPLIT_PART.exec(file)
  if (!match) return true
  return match[1] === '00001' && splitParts(file).length === Number(match[2])
}

const cache = new Map<string, { stamp: string; header: GgufHeader }>()

/** The header for a model. A split is priced as the sum of its parts. */
export function readGgufHeader(file: string): GgufHeader {
  const parts = splitParts(file)
  const stamp = parts.map(part => { const stat = statSync(part); return `${stat.size}:${stat.mtimeMs}` }).join(',')
  const hit = cache.get(file)
  if (hit?.stamp === stamp) return hit.header
  const headers = [readPart(parts[0] ?? file)]
  for (const part of parts.slice(1)) {
    try { headers.push(readPart(part)) } catch { /* An unreadable part is skipped, as Hermes does. */ }
  }
  const header = { ...headers[0], path: file }
  if (headers.length > 1) {
    header.tensorBytes = headers.reduce((sum, part) => sum + part.tensorBytes, 0)
    header.embdTableBytes = headers.reduce((sum, part) => sum + part.embdTableBytes, 0)
    header.ffnBlockBytes = new Map()
    for (const part of headers) for (const [block, bytes] of part.ffnBlockBytes) header.ffnBlockBytes.set(block, (header.ffnBlockBytes.get(block) ?? 0) + bytes)
    header.lazyCandidates = new Map(headers.flatMap(part => [...part.lazyCandidates]))
    header.recurrentBlocks = new Set(headers.flatMap(part => [...part.recurrentBlocks]))
  }
  cache.set(file, { stamp, header })
  return header
}

export function architecture(header: GgufHeader): string {
  return String(header.metadata.get('general.architecture') ?? '')
}
export function archValue(header: GgufHeader, suffix: string): Value | undefined {
  return header.metadata.get(`${architecture(header)}.${suffix}`)
}
export function archInt(header: GgufHeader, suffix: string): number {
  const value = archValue(header, suffix)
  return typeof value === 'number' ? Math.trunc(value) : 0
}
export function lazyBytes(header: GgufHeader): number {
  const marked = LAZY_READ_TENSORS[architecture(header)] ?? []
  let total = 0
  for (const [name, bytes] of header.lazyCandidates) if (marked.includes(name) && bytes > LAZY_READ_MIN_BYTES) total += bytes
  return total
}
export function recurrentStateBytes(header: GgufHeader): number {
  const inner = archInt(header, 'ssm.inner_size')
  const state = archInt(header, 'ssm.state_size')
  if (!header.recurrentBlocks.size || !inner || !state) return 0
  const conv = inner + 2 * archInt(header, 'ssm.group_count') * state
  return header.recurrentBlocks.size * 4 * (inner * state + Math.max(0, archInt(header, 'ssm.conv_kernel') - 1) * conv)
}
export function vocabSize(header: GgufHeader): number {
  const size = archInt(header, 'vocab_size')
  if (size) return size
  const tokens = header.metadata.get('tokenizer.ggml.tokens')
  return tokens && typeof tokens === 'object' ? tokens.length : 0
}
export function headCountsKv(header: GgufHeader): number[] {
  const value = archValue(header, 'attention.head_count_kv')
  if (Array.isArray(value)) return value.map(item => Math.trunc(Number(item)))
  const scalar = typeof value === 'number' ? Math.trunc(value) : 0
  const layers = archInt(header, 'block_count')
  const interval = archInt(header, 'full_attention_interval')
  return Array.from({ length: layers }, (_, index) => interval > 1 ? ((index + 1) % interval === 0 ? scalar : 0) : scalar)
}
function headCount(header: GgufHeader): number {
  const value = archValue(header, 'attention.head_count')
  return Array.isArray(value) ? Math.max(...value.map(Number)) : typeof value === 'number' ? value : 0
}
export function headDims(header: GgufHeader): { k: number; v: number } {
  const heads = headCount(header)
  const k = archInt(header, 'attention.key_length') || (heads ? Math.floor(archInt(header, 'embedding_length') / heads) : 0)
  return { k, v: archInt(header, 'attention.value_length') || k }
}
/** The publisher's recommended sampling, as preset keys. */
export function samplingDefaults(header: GgufHeader): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of header.metadata) {
    if (!key.startsWith('general.sampling.') || typeof value !== 'number') continue
    const name = SAMPLING_KEYS[key.slice(key.lastIndexOf('.') + 1)]
    if (name) out[name] = String(Number(value.toFixed(4)))
  }
  return out
}
/** Whether the chat template mentions tools. A model without tool support cannot use Budget Terminal data. */
export function supportsTools(header: GgufHeader): boolean {
  const template = header.metadata.get('tokenizer.chat_template')
  return typeof template === 'string' && /tools|tool_call/.test(template)
}
/** Whether the chat template has a thinking block. */
export function supportsThinking(header: GgufHeader): boolean {
  const template = header.metadata.get('tokenizer.chat_template')
  return typeof template === 'string' && /<think>|enable_thinking|reasoning_effort|reasoning_content/.test(template)
}
