import { serviceEventsFor, type ServiceEvent } from '../shared/contracts/index.js'
import { subscribeSavedDataChanged } from './savedDataEvents.js'

let sequence = 0
const listeners = new Set<(event: ServiceEvent) => void>()
let stopSavedData: (() => void) | undefined

/** Hear every state change as a contract event. Returns a function that stops listening. */
export function subscribeServiceEvents(listener: (event: ServiceEvent) => void): () => void {
  listeners.add(listener)
  stopSavedData ??= subscribeSavedDataChanged((change, mutation) => {
    for (const entry of serviceEventsFor(change, mutation)) {
      const event: ServiceEvent = { ...entry, sequence: ++sequence, at: Date.now() }
      for (const listen of listeners) {
        try { listen(event) } catch { console.warn('A service event subscriber could not refresh.') }
      }
    }
  })
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    stopSavedData?.()
    stopSavedData = undefined
  }
}
