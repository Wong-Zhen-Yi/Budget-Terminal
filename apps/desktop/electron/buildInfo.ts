// electron.vite.config.ts replaces __BUILD_COMMIT__ and __BUILD_CHANNEL__ when building the main bundle.
// Under tsx (probes) they are undefined, so commit is null and channel defaults to 'latest'.
declare const __BUILD_COMMIT__: string | undefined
declare const __BUILD_CHANNEL__: string | undefined

export const BUILD_COMMIT: string | null =
  typeof __BUILD_COMMIT__ === 'string' && /^[a-f0-9]{40}$/.test(__BUILD_COMMIT__) ? __BUILD_COMMIT__ : null

export const BUILD_CHANNEL: 'stable' | 'latest' =
  typeof __BUILD_CHANNEL__ === 'string' && __BUILD_CHANNEL__ === 'stable' ? 'stable' : 'latest'
