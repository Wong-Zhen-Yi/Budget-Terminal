/**
 * Stable serialization shared by cloud snapshots and MCP record revisions.
 *
 * Key order and omitted `undefined` values must not create false conflicts or
 * revision mismatches. Do not change the algorithm without a migration: stored
 * snapshots and in-flight MCP journals are compared against this exact text.
 */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b, 'en')).map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(',')}}`
  return JSON.stringify(value)
}
