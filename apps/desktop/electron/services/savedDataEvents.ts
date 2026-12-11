import type { SavedDataChanged, SavedDataDomain } from '../shared/contract.js'

/** `mutation` names the edit when one is known; imports, clears and file edits have none. */
type SavedDataListener = (event: SavedDataChanged, mutation?: string) => void

const listeners = new Set<SavedDataListener>()

export function publishSavedDataChanged(domains: SavedDataDomain[], portfolioMetadataOnly?: boolean, mutation?: string): void {
  const event = { domains: [...new Set(domains)], ...(portfolioMetadataOnly ? { portfolioMetadataOnly } : {}) }
  for (const listener of listeners) {
    try { listener(event, mutation) } catch { console.warn('A saved-data subscriber could not refresh.') }
  }
}

export function subscribeSavedDataChanged(listener: SavedDataListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
