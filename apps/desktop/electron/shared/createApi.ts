import type { DesktopApi } from './contract.js'
import { CHANNELS } from './contract.js'
import { EVENT_SUBSCRIPTIONS, SERVICE_OPERATIONS, SHELL_INVOKE_CHANNELS } from './operationCatalog.js'

export type Invoke = <T>(channel: string, ...args: unknown[]) => Promise<T>
export type Subscribe = <Payload>(channel: string, listener: (payload?: Payload) => void) => () => void

/**
 * Build the renderer DesktopApi bridge from the declarative operation catalog and
 * shell/event tables so preload and the mobile browser client share one exact surface.
 */
export function createApi(invoke: Invoke, subscribe: Subscribe, platform: NodeJS.Platform): DesktopApi {
  const api: Record<string, unknown> = {
    platform,
    reportFirstRender: () => { void invoke('shell:first-render').catch(() => undefined) },
    reportDiagnostics: (report: unknown) => { void invoke('diagnostics:report', report).catch(() => undefined) },
    onCacheFlush: (listener: () => Promise<void>) => subscribe(CHANNELS.flushRendererCache, () => {
      void Promise.resolve().then(listener)
        .catch(error => console.warn('Renderer cache flush failed:', error))
        .then(() => invoke(CHANNELS.rendererCacheFlushed))
        .catch(error => console.warn('Renderer cache flush acknowledgement failed:', error))
    }),
  }

  for (const [name, spec] of Object.entries(SERVICE_OPERATIONS)) {
    api[name] = spec.request === 'none'
      ? () => invoke(spec.channel)
      : (request: unknown) => invoke(spec.channel, request)
  }

  for (const [name, entry] of Object.entries(SHELL_INVOKE_CHANNELS)) {
    api[name] = entry.arity === 0
      ? () => invoke(entry.channel)
      : entry.arity === 1
        ? (arg: unknown) => invoke(entry.channel, arg)
        : (first: unknown, second: unknown) => invoke(entry.channel, first, second)
  }

  for (const [name, entry] of Object.entries(EVENT_SUBSCRIPTIONS)) {
    api[name] = entry.withPayload
      ? (listener: (payload: unknown) => void) => subscribe(entry.channel, payload => {
          if (payload) listener(payload)
        })
      : (listener: () => void) => subscribe(entry.channel, listener)
  }

  return api as unknown as DesktopApi
}
