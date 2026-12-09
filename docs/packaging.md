# Installer packaging

Budget Terminal ships two packaged downloads for GitHub Releases, matching the
contract in [updates.md](updates.md):

| Platform | Artifact | Kind |
| --- | --- | --- |
| Windows x64 | `Budget-Terminal-Setup.exe` | electron-builder NSIS (accepts `/S --updated --force-run`) |
| Linux x64 | `Budget-Terminal.AppImage` | AppImage |

Packaged builds embed `BUDGET_TERMINAL_BUILD_COMMIT` (or `git rev-parse HEAD`) as
`__BUILD_COMMIT__` via `apps/desktop/electron.vite.config.ts`. The rolling
`latest-build` release also carries `budget-terminal-update.json` (uploaded last).

Windows and Linux stay 1:1: the same `npm run package` entry point, the same
artifact names, and the same CI matrix job for both platforms.

## Local package

From the repository root (after `npm install`):

```bash
# Current OS only (Linux → AppImage, Windows → NSIS)
npm run package

# Explicit target
npm run package:linux
npm run package:win
```

`npm run package` always runs `npm run build` first with
`BUDGET_TERMINAL_BUILD_COMMIT` set, then electron-builder
(`apps/desktop/electron-builder.yml`). Artifacts land in
`apps/desktop/release/` (gitignored).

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
  --out apps/desktop/release/budget-terminal-update.json
```

Code signing is off by default (`CSC_IDENTITY_AUTO_DISCOVERY=false`). Unsigned
installers are enough for the update channel; add signing later without renaming
artifacts.

## Cut v0.1.0 (and later version tags)

1. Confirm `apps/desktop/package.json` / root `package.json` version is `0.1.0`
   (or the version you are shipping).
2. Merge the packaging changes to `main`.
3. Tag and push from `main` (do this only when you are ready for CI to publish):

   ```bash
   git checkout main
   git pull
   git tag v0.1.0
   git push origin v0.1.0
   ```

4. GitHub Actions workflow [Package release](../.github/workflows/package-release.yml)
   builds on `windows-latest` and `ubuntu-latest`, uploads artifacts, then:
   - creates/updates the **versioned** GitHub Release for the tag with both
     packages (and a copy of the manifest for humans);
   - replaces the rolling **`latest-build`** prerelease with both packages, then
     uploads `budget-terminal-update.json` last.

You can also run the workflow manually (**Actions → Package release → Run
workflow**). Leave the tag input empty to refresh `latest-build` only, or set it
to `v0.1.0` to publish that versioned release from the current `main` SHA.

Do not publish a manifest that names packages that failed their build. Prefer
letting the tag push create the first real `v0.1.0` assets in CI rather than
attaching empty placeholders.

## Checks

- `npm run typecheck`
- `npm run probe:app-updates -- --offline` (or `npm run probe:app-updates`)
- On Linux: `npm run package:linux` and confirm
  `apps/desktop/release/Budget-Terminal.AppImage` exists
- Windows NSIS is produced in CI (`windows-latest`); local Windows hosts can run
  `npm run package:win`
