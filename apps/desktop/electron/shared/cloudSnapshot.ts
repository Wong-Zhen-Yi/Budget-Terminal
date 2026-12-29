import { z } from 'zod'
import {
  articlesStrictSchema,
  cardsStrictSchema,
  settingsStrictSchema,
  userDataStrictSchema,
} from './savedSchemas.js'

// Network validation never coerces values or applies the local stores' recovery defaults.
// These ceilings also bound validation work for many small entries within the byte cap.
export const MAX_CLOUD_SNAPSHOT_BYTES = 750_000

export const cloudSnapshotSchema = z.object({
  version: z.literal(1),
  userData: userDataStrictSchema,
  settings: settingsStrictSchema,
  cards: cardsStrictSchema,
  articles: articlesStrictSchema,
}).strict()

export class CloudSnapshotError extends Error {
  constructor(readonly code: 'SNAPSHOT_TOO_LARGE' | 'SNAPSHOT_INVALID') {
    super(code === 'SNAPSHOT_TOO_LARGE' ? 'Saved data exceeds the 750 KB sync limit.' : 'Saved data does not match the supported sync schema.')
  }
}

/** Errors deliberately omit payload values, paths, and schema diagnostics. */
export function parseCloudSnapshot(payload: string, enforceByteLimit = true) {
  if (enforceByteLimit && new TextEncoder().encode(payload).length > MAX_CLOUD_SNAPSHOT_BYTES) throw new CloudSnapshotError('SNAPSHOT_TOO_LARGE')
  try { return cloudSnapshotSchema.parse(JSON.parse(payload)) }
  catch { throw new CloudSnapshotError('SNAPSHOT_INVALID') }
}
