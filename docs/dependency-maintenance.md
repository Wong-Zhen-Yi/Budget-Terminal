# Dependency maintenance — 10 December 2026

Regenerated the npm lockfile with root `overrides` so transitive Dependabot and
`npm audit` findings resolve to patched releases without `npm audit fix --force`
(which would downgrade electron-builder). Electron remains on the `^45.3.1`
range and resolved to 45.7.0. Double-click launchers still install dependencies
and rebuild through the shared launcher.

## Security fixes

`npm audit` reports zero known vulnerabilities after this pass.

Root `package.json` overrides (remove when upstream dependents adopt patched
releases):

- `cross-spawn`: `^7.1.2` (MCP SDK and electron-builder trees)
- `ws@8`: `^8.23.1` (convex WebSocket client)
- `minimatch` / `minimatch@11`: `^11.0.12` (electron-builder and glob trees)
- `tar`: `^8.1.6` (app-builder-lib / node-gyp; packaging-only)
- `glob`: `^14.0.9` (including `ts-json-schema-generator`, previously pinned at
  `^14.0.6`)

Earlier November 2026 notes still apply for MCP SDK hono pins and keeping
`@convex-dev/auth` / `@tanstack/react-virtual` on their current ranges until a
planned migration.

## Validation

Used the managed Node runtime that satisfies the repository security floor.

Passed targets for this change: `npm audit` (0), `npm run typecheck`,
`npm run build`, `npm run probe:mcp`, `npm run probe:launcher`. Packaging and
live provider probes are unchanged in intent; re-run `npm run package:linux`
after a tar major override if packaging fails in CI.

No application security claim extends beyond the audit database and checks
listed above.
