import { z } from 'zod'

const optionalPath = z.string().trim().min(1).optional().catch(undefined)

const flagEnabled = (fallback = false) => z.string().optional().transform((raw) => {
  if (raw === undefined) return fallback
  const normalized = raw.trim().toLowerCase()
  if (!normalized || normalized === '0' || normalized === 'false' || normalized === 'no') return false
  return true
})

const strictOneFlag = z.string().optional().transform(raw => raw?.trim() === '1')

const optionalPort = z.string().optional().transform((raw) => {
  if (!raw?.trim()) return undefined
  const value = Number(raw.trim())
  return Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : undefined
})

const desktopEnvSchema = z.object({
  BUDGET_TERMINAL_DEMO_DIR: optionalPath,
  BUDGET_TERMINAL_DATA_DIR: optionalPath,
  BUDGET_TERMINAL_MOBILE_PREVIEW: strictOneFlag,
  BUDGET_TERMINAL_OPEN_DIAGNOSTICS: strictOneFlag,
  BUDGET_TERMINAL_OPEN_MOBILE: strictOneFlag,
  BUDGET_TERMINAL_SKIP_UPDATES: flagEnabled(false),
  BUDGET_TERMINAL_MOBILE_PORT: optionalPort,
  BUDGET_TERMINAL_MOBILE_DIRECT_PORT: optionalPort,
  BUDGET_TERMINAL_SEC_USER_AGENT: optionalPath,
  ELECTRON_RENDERER_URL: optionalPath,
})

export interface DesktopEnv {
  demoDir?: string
  dataDir?: string
  mobilePreview: boolean
  openDiagnostics: boolean
  openMobile: boolean
  skipUpdates: boolean
  mobilePort?: number
  mobileDirectPort?: number
  secUserAgent?: string
  electronRendererUrl?: string
}

/**
 * Parse local desktop environment flags on demand through Zod.
 * Reading on demand preserves probe overrides that mutate `process.env` at runtime.
 */
export function readDesktopEnv(source: NodeJS.ProcessEnv = process.env): DesktopEnv {
  const parsed = desktopEnvSchema.parse(source)
  return {
    demoDir: parsed.BUDGET_TERMINAL_DEMO_DIR,
    dataDir: parsed.BUDGET_TERMINAL_DATA_DIR,
    mobilePreview: parsed.BUDGET_TERMINAL_MOBILE_PREVIEW,
    openDiagnostics: parsed.BUDGET_TERMINAL_OPEN_DIAGNOSTICS,
    openMobile: parsed.BUDGET_TERMINAL_OPEN_MOBILE,
    skipUpdates: parsed.BUDGET_TERMINAL_SKIP_UPDATES,
    mobilePort: parsed.BUDGET_TERMINAL_MOBILE_PORT,
    mobileDirectPort: parsed.BUDGET_TERMINAL_MOBILE_DIRECT_PORT,
    secUserAgent: parsed.BUDGET_TERMINAL_SEC_USER_AGENT,
    electronRendererUrl: parsed.ELECTRON_RENDERER_URL,
  }
}

export function isDemoProfile(source: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(readDesktopEnv(source).demoDir)
}
