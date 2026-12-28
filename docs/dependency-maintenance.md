# Dependency maintenance

## 28 December 2026

`npm audit` reports zero known vulnerabilities, down from six (one low, five moderate).

- `hono` 4.13.24 → 4.13.28 fixes the AWS Lambda `Host` header advisory (GHSA-fchq-xxfc-3c5m). Budget Terminal does not use that adapter.
- `app-builder-lib` pins `semver` `~7.7.3`, which has a range-parsing ReDoS (GHSA-rfgr-cjwv-66j6). A root override moves its tree to `^7.8.6`. electron-builder 26.18.1 keeps the old pin. Remove the override when a release adopts 7.8.6 or later. This tree is only used for packaging.
- Updated within existing ranges: Electron 45.7.0 → 45.8.2, Vite 8.4.6, TypeScript 7.1.2, Convex 1.52.0, yahoo-finance2 4.1.0, MCP SDK 1.32.3, Zustand 5.1.1, hyparquet 1.35.3, tsx 4.23.16, the React Vite plugin 6.4.0 and Node/React types.
- Held back: React Query 5.109.0 and ajv 8.21.0 were one and two days old and fix no advisory. `@tanstack/react-virtual` 3.15 and `ts-json-schema-generator` 3 still need a planned migration.

## 10 December 2026

Regenerated the npm lockfile with root `overrides` so transitive Dependabot and
`npm audit` findings resolve to patched releases without `npm audit fix --force`
(which would downgrade electron-builder). Electron remains on the `^45.3.1`
range and resolved to 45.7.0. Double-click launchers still install dependencies
and rebuild through the shared launcher.

### Security fixes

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

### Validation

Used the managed Node runtime that satisfies the repository security floor.

Passed targets for this change: `npm audit` (0), `npm run typecheck`,
`npm run build`, `npm run probe:mcp`, `npm run probe:launcher`. Packaging and
live provider probes are unchanged in intent; re-run `npm run package:linux`
after a tar major override if packaging fails in CI.

No application security claim extends beyond the audit database and checks
listed above.
