// electron.vite.config.ts replaces __BUILD_COMMIT__ with the commit the main bundle was built from.
// Under tsx (probes) it is undefined, and the commit is unknown.
declare const __BUILD_COMMIT__: string | undefined

export const BUILD_COMMIT: string | null =
  typeof __BUILD_COMMIT__ === 'string' && /^[a-f0-9]{40}$/.test(__BUILD_COMMIT__) ? __BUILD_COMMIT__ : null
