# Dependency maintenance

## 2 January 2027

The lockfile audit went from 10 findings (five high, five moderate) to zero.

- `ws` 8.23.2 → 8.23.4 patches the WebSocket dependency used by Convex. [GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w), [GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525)
- `glob` 14.0.9 → 15.0.21, `minimatch` 11.0.12 → 11.0.33 and `@isaacs/nonrecursive-glob-match` 1.1.0 → 1.1.15 patch the file matching dependencies used by the packaging and MCP schema tools. [GHSA-w4g8-mp59-hhc3](https://github.com/advisories/GHSA-w4g8-mp59-hhc3), [GHSA-ph72-6qx5-m2gq](https://github.com/advisories/GHSA-ph72-6qx5-m2gq), [GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr), [GHSA-69rp-mmxg-f33g](https://github.com/advisories/GHSA-69rp-mmxg-f33g), [GHSA-x3pc-7mcg-p4r2](https://github.com/advisories/GHSA-x3pc-7mcg-p4r2)
- `tar` 8.1.6 → 8.2.4 patches the archive dependency used during packaging. [GHSA-4fq2-59rh-c7cw](https://github.com/advisories/GHSA-4fq2-59rh-c7cw), [GHSA-q375-c72j-q2hj](https://github.com/advisories/GHSA-q375-c72j-q2hj)

Windows validation covered a clean install, typecheck, build, MCP schema and integration checks, the offline suite, and startup readiness. The IPC security probe passed after its maintenance-action assertion was updated for current validation. `npm run package:win` built the installer, and its app archive contained `ws` 8.23.4. Seven sampled public-feed checks passed.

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
