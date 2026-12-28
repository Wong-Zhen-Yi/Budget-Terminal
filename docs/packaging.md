# Installer packaging

Budget Terminal ships two packaged downloads for GitHub Releases, matching the
contract in [updates.md](updates.md):

| Platform | Artifact | Kind |
| --- | --- | --- |
| Windows x64 | `Budget-Terminal-Setup.exe` | electron-builder NSIS (accepts `/S --updated --force-run`) |
| Linux x64 | `Budget-Terminal.AppImage` | AppImage |
| macOS arm64 (local) | `Budget-Terminal.dmg` | electron-builder DMG — build on a Mac with `npm run package:mac`; not published by CI yet |

Packaged builds embed `BUDGET_TERMINAL_BUILD_COMMIT` (or `git rev-parse HEAD`) as
`__BUILD_COMMIT__` via `apps/desktop/electron.vite.config.ts`. The rolling
`latest-build` release also carries `budget-terminal-update.json` (uploaded last).

Windows and Linux stay 1:1: the same `npm run package` entry point, the same
artifact names, and the same CI matrix job for both platforms. Additional arches
or OSes land as extra matrix jobs plus `--asset` entries on the manifest writer;
clients skip unknown package kinds until they learn them. macOS DMG packaging uses
the same entry point but must run on a Mac host.

## Local package

From the repository root (after `npm install`):

```bash
# Current OS only (Linux → AppImage, Windows → NSIS, macOS → DMG)
npm run package

# Explicit target
npm run package:linux
npm run package:win
npm run package:mac   # requires macOS
```

`npm run package` always runs `npm run build` first with
`BUDGET_TERMINAL_BUILD_COMMIT` set, then electron-builder
(`apps/desktop/electron-builder.yml`). Artifacts land in
`apps/desktop/release/` (gitignored). The script passes the installed Electron version, so do not
set `electronVersion` in `electron-builder.yml`.

Optional: pin the embedded commit yourself:

```bash
BUDGET_TERMINAL_BUILD_COMMIT="$(git rev-parse HEAD)" npm run package:linux
```

Write a local update manifest after both packages exist:

```bash
npm run write-update-manifest -- \
  --commit "$(git rev-parse HEAD)" \
  --win apps/desktop/release/Budget-Terminal-Setup.exe \
  --linux apps/desktop/release/Budget-Terminal.AppImage \
  --channel latest \
  --previous-commit "<prior latest-build sha>" \
  --out apps/desktop/release/budget-terminal-update.json
```

Extra platform assets (when you have them):

```bash
npm run write-update-manifest -- \
  --commit "$(git rev-parse HEAD)" \
  --win apps/desktop/release/Budget-Terminal-Setup.exe \
  --linux apps/desktop/release/Budget-Terminal.AppImage \
  --asset linux-arm64 appimage apps/desktop/release/Budget-Terminal-arm64.AppImage \
  --out apps/desktop/release/budget-terminal-update.json
```

## Code signing

Unsigned local and CI packages are the default and keep update artifact names
stable. To sign Windows installers in CI, add repository secrets:

| Secret | Purpose |
| --- | --- |
| `WIN_CSC_LINK` | Base64-encoded `.pfx` (or a file URL electron-builder accepts as `CSC_LINK`) |
| `WIN_CSC_KEY_PASSWORD` | Certificate password |

The Package release workflow passes them through when present. Leave them unset
for unsigned builds. Do not describe an unsigned package as a signed installer.

## Publish cadence

GitHub Actions workflow [Package release](../.github/workflows/package-release.yml)
runs on:

- every push to `main` (refreshes rolling `latest-build` only),
- every `v*` tag (versioned release + `latest-build`),
- manual **Actions → Package release → Run workflow**.

Each run first calls [Verify](../.github/workflows/verify.yml) (typecheck, every offline
probe and a build); a failure there stops the run before anything is packaged or
published. It then builds on `windows-latest` and `ubuntu-latest`, uploads artifacts, and:

- for a version tag: creates/updates that GitHub Release with both packages, the
  install scripts, and a **stable**-channel manifest copy;
- always replaces the rolling **`latest-build`** prerelease with both packages,
  then uploads the **latest**-channel `budget-terminal-update.json` last, including
  `previousCommit` from the prior rolling manifest when available.

Do not publish a manifest that names packages that failed their build.

### User channel preference

Point end users at **tagged** releases. Keep `latest-build` labeled as a
prerelease in GitHub so it does not become the repository’s “Latest” release.
Release notes for tags should say what changed for users; `latest-build` notes
can stay short (“rolling build of `<sha>`”).

## Cut a version tag

1. Confirm `apps/desktop/package.json` / root `package.json` version matches the tag.
2. Merge the packaging changes to `main` (that push already refreshes `latest-build`).
3. Tag and push from `main` when you want a versioned GitHub Release:

   ```bash
   git checkout main
   git pull
   git tag v0.1.0
   git push origin v0.1.0
   ```

## Checks

- `npm run typecheck`
- `npm run probe:app-updates -- --offline` (or `npm run probe:app-updates`)
- `npm run probe:launcher` (asserts main-push publish + signing hooks)
- On Linux: `npm run package:linux` and confirm
  `apps/desktop/release/Budget-Terminal.AppImage` exists
- Windows NSIS is produced in CI (`windows-latest`); local Windows hosts can run
  `npm run package:win`
- On macOS: `npm run package:mac` and confirm
  `apps/desktop/release/Budget-Terminal.dmg` exists (unsigned; Gatekeeper may
  require right-click → Open until notarization is added)
