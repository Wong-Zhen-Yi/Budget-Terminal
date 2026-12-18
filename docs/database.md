# Database integration

How Budget Terminal stores saved records, how optional cloud sync wraps them, and what to do when you add or change a persisted domain.

Step-by-step Convex database setup (new deployment, Google OAuth, local dev, upgrades and troubleshooting) lives in [convex-sync.md](convex-sync.md#quick-setup-new-convex-database). This guide is the application-side contract: local files first, then the snapshot that may be copied to the cloud.

## Mental model

```
Renderer / MCP / Mobile
        │
        ▼
  window.api / IPC  ──►  store modules (*Store.ts)
                                │
                                ▼
                   JSON files under the app data folder
                                │
                    (optional, after Google sign-in)
                                ▼
              cloud snapshot  ──►  Convex syncSnapshots
```

- **Local JSON files are the source of truth.** Every ordinary read and save goes through the store modules. The app works fully offline with no account.
- **Convex holds one complete snapshot per signed-in account**, not a relational copy of each row. The desktop uploads and downloads whole packages with a server revision. See ADR [0004](adr/0004-cloud-sync-is-automatic.md).
- **SQLite is only the exclusive session lock** (`.session-lock.sqlite`). It contains no user data. Do not put application records in SQLite.

## Data directory

Stores resolve paths from `APPDATA` (and caches from `LOCALAPPDATA`), not from Electron's `app.getPath`, so probes can open the same files without booting Electron. `configureDataPaths()` in `electron/services/dataSession.ts` fills defaults when those variables are unset:

| Platform | Default `APPDATA` | Default `LOCALAPPDATA` |
| --- | --- | --- |
| Windows | `%APPDATA%` | `%LOCALAPPDATA%` |
| Linux / macOS | `~/.budget-terminal/data` | `~/.budget-terminal/cache` |

Saved documents live in `$APPDATA/BudgetTerminalElectron/`. On launch, `acquireDataSession()` creates that folder (owner-only on POSIX), takes the exclusive SQLite lock, and optionally recovers a legacy portfolio once.

For isolated runs (probes, demo, render), set:

- `APPDATA` and `LOCALAPPDATA` to temporary directories **before** importing any store module
- `BUDGET_TERMINAL_DATA_DIR` when starting a real Electron process, so the instance lock and Chromium profile stay out of the user's session

Never write probes or agent scripts against the developer's real app-data folder.

## Saved domains (local stores)

These four JSON documents are the synced user library. Each has its own module, write queue and atomic persist (temp file + rename, mode `0o600` where the platform allows).

| Document | File | Module | Contents |
| --- | --- | --- | --- |
| Holdings / finance | `portfolio.json` | `portfolioStore.ts` | Portfolios, holdings, options, personal finance, charts watchlists |
| Preferences | `settings.json` | `settingsStore.ts` | Clock, tab order, favorites, page UI prefs (Labs stay device-local) |
| Cards | `strategies.json` | `cardsStore.ts` | Custom strategy cards and card order |
| Articles | `articles.json` | `articlesStore.ts` | Saved research articles with per-row `revision`. Included in backup export/import and cleared by **Clear all saved data**. |

Related helpers:

- `cloudSyncData.ts` — builds the canonical snapshot from the four stores, applies cloud restores, tracks local sync metadata
- `electron/shared/cloudSnapshot.ts` — strict network schema shared by desktop validation and Convex writes
- `mcpContext.ts` — MCP compare-and-swap via `meta.revision` / `expectedRevision`
- `savedDataEvents.ts` — notifies listeners after a successful local mutate so sync can wake

### What stays on the device

Do **not** put these in a cloud snapshot or in a store that `captureSavedData()` exports:

- Browser profiles, cookies and login sessions
- Provider API keys and OAuth tokens (encrypted separately via safeStorage)
- Agents conversation history and checkpoints
- Market / provider caches (Yahoo, YouTube, IPO, politics, signals, quant, …)
- Sync credentials, checkpoints, sign-out markers and recovery backups under the same folder
- Absolute paths such as `sourcePath`

## Write rules

1. **Mutate through the store module.** UI, MCP and Mobile all call the same handlers. Do not write the JSON files from the renderer.
2. **Atomic persist.** Write a unique temp file next to the target, then `rename`. A crash mid-write must never leave a truncated document.
3. **Serialize writes** with the store's existing queue so two mutations cannot interleave.
4. **Keep missing values distinct from zero.** Schema `.catch` / defaults repair damaged local files; cloud validation must not coerce (see `cloudSnapshot.ts`).
5. **MCP edits are compare-and-swap.** Call `checkRecordRevision(current)` inside the write queue before applying the mutation. Clients send the `revision` they read; a mismatch throws `RecordRevisionError` and the agent must re-read. Articles also keep a per-row integer `revision` for UI edits.
6. **Local save never waits on the network.** Cloud upload runs afterward from the sync host. Pending edits survive restart through local files and sync metadata.
7. **An emptied library does not replace cloud records.** After this device has a sync checkpoint, clearing every saved record (or deleting them until none remain) while the cloud copy is unchanged raises a conflict. Settings asks for **Keep this device’s copy** or **Use cloud copy**. The first sync with an account still follows the new-device rules.

## Cloud snapshot shape

The synced payload is version `1` and looks like:

```ts
{
  version: 1,
  userData,   // portfolio store export
  settings,   // portable settings (no Labs, no lastBackupAt)
  cards,      // strategies export
  articles,   // { articles: [...] }
}
```

Serialization uses a **canonical key order** (`canonical()` in `electron/shared/canonical.ts`, shared with MCP record revisions) so unchanged data does not create false conflicts. Complete snapshots are capped at **750 KB UTF-8**. Larger libraries keep working locally and surface a sync error in Settings; local backup import and crash recovery bypass the byte cap.

**Clear all saved data** journals the whole library first, then empties portfolios, cards and articles together. Settings stay. If the process stops midway, the next launch restores that journal. A complete recovery copy is also written under `sync-backups/` (`before-clear-*.json`), and the holdings file still gets its `.before-clear` rollback. The newest 20 `before-sync` and `before-clear` copies are kept.

A holdings file that cannot be parsed is copied aside (`portfolio.json.damaged-<hash>`) and replaced with an empty book. A damaged `articles.json` is copied aside the same way and **left in place**. Snapshot capture, cloud upload and automatic backup stop until that file is repaired, so an empty article library is not uploaded in its place. Other pages keep reading their own stores.

Server rows live in Convex table `syncSnapshots` (`userId`, `revision`, `payload`, `updatedAt`). Ownership comes from the authenticated user; never trust a client-supplied owner id. Write allowances and validation details are in [convex-sync.md](convex-sync.md#snapshot-validation-and-write-allowances).

First sync after Google sign-in follows the automatic new-device rules in [Local saves, sync and recovery](convex-sync.md#local-saves-sync-and-recovery) (ADR 0004). Competing edits after the first sync require an explicit **Keep this device's copy** or **Use cloud copy** choice; records are not merged field-by-field.

## Adding or changing a persisted domain

Use this checklist when a feature needs durable user data.

### 1. Decide where it belongs

| Need | Put it in |
| --- | --- |
| Part of the user's portable library (should follow them across devices) | One of the four synced stores, or a new store **and** the cloud snapshot |
| Device-only preference or experiment | `settingsStore` with an export strip (like Labs), or a separate local file that `captureSavedData` never reads |
| Provider cache / derived market data | A cache directory under app data, with its own TTL; never sync |
| Secrets | Main-process safeStorage (or the existing credential helpers); never JSON next to portfolio data |

Prefer extending an existing synced document when the data is clearly the same domain (for example another personal-finance collection beside cash/debt). Add a new file only when the write rate or failure domain should stay independent (settings vs holdings is the model).

### 2. Local store

1. Define a Zod schema in the store module. Local reads may repair with `.catch` / defaults; document which fields are required for a healthy file.
2. Implement `read` / `mutate` (or `replace` for whole-document restore) with an exclusive write queue and atomic persist.
3. Expose IPC through `contract.ts` → `operationCatalog.ts` → `dispatcher.ts`. Return `Envelope<T>`.
4. If MCP should edit it, give the operation MCP transports in `operationCatalog.ts`, add catalog/permissions entries, call `checkRecordRevision` before mutate, and run `npm run build:mcp` / `probe:mcp`.
5. Publish `savedDataChanged` (or the store's existing notify path) after a successful write so sync and UI stay coherent.
6. Add an offline probe under `apps/desktop/scripts/probe-<area>.ts` that points `APPDATA` / `LOCALAPPDATA` / `BUDGET_TERMINAL_DATA_DIR` at temp dirs **before** imports.

### 3. Cloud sync (only for portable data)

1. Extend `cloudSnapshotSchema` in `electron/shared/cloudSnapshot.ts` with strict types, size ceilings and unique-ID checks. Do not coerce.
2. Include the new fields in `captureSavedData()`, restore/replace paths and factory-default detection (`isFactoryDefaultPayload`) in `cloudSyncData.ts`.
3. Keep desktop and Convex on the same schema: regenerating types or deploying functions without updating both sides will reject valid user libraries.
4. Decide whether Labs-like fields must be stripped from the portable export.
5. Extend `probe:cloud-sync` (and related auth/sync probes) for the new shape, including oversized and invalid payloads.
6. Update [convex-sync.md](convex-sync.md) if the operator-visible sync contract or limits change, and this file if the domain table or checklist changes.

### 4. Product rules that still apply

- No in-page diagnostics banners or Refresh buttons; sync and store failures belong in Settings ([ADR 0002](adr/0002-no-in-page-diagnostics-or-refresh-buttons.md)).
- Startup still preloads every implemented page without waiting for cloud sign-in ([ADR 0005](adr/0005-every-page-preloads-at-startup.md)).
- Signing in is enough consent to sync; do not reintroduce a workspace-ownership gate ([ADR 0004](adr/0004-cloud-sync-is-automatic.md)).
- Public repository: no real portfolios, credentials, emails or browser profiles in fixtures, docs or screenshots. Use `fixtures/demo-user-data.json` / demo profiles.

## Verification

From the repository root, after store or sync changes:

```sh
npm run typecheck
npm run verify
npm run probe:backup --workspace budget-terminal-desktop
npm run probe:cloud-sync
# When Convex schema or auth functions changed:
npm run convex:setup   # or convex:deploy for production — see convex-sync.md
npm run probe:mcp
```

Persistence and sync probes must never touch the interactive user profile. Live Google sign-in and two-device acceptance remain documented in [convex-sync.md](convex-sync.md#verification).

## Privacy, retention and support

This is the published policy for local saves and optional cloud sync. It matches the
shipped snapshot design; do not describe the service as end-to-end encrypted.

### What is stored

| Location | Contents |
| --- | --- |
| Device JSON stores | Portfolios, options, personal finance, charts watchlists, Cards, articles, portable settings |
| Device only (never synced) | Browser profiles/cookies, provider API keys, Agents history and images, market caches, Labs and other device prefs, sync credentials/checkpoints, recovery backups, absolute paths |
| Optional Convex cloud | One complete UTF-8 snapshot per signed-in Google account (`syncSnapshots`), plus auth/account metadata Convex Auth needs for Google sign-in |

Cloud payloads are validated by `cloudSnapshot.ts` and capped at 750 KB. Larger libraries keep working locally and show a sync error in Settings.

### Encryption and access

- Local sync credentials use Electron `safeStorage` (OS keyring). Saved JSON libraries on disk are **not** end-to-end encrypted; protect the OS account.
- Tokens never enter the renderer, MCP tools or demo profiles.
- Snapshot ownership comes from the live authenticated Convex user. Disconnect keeps local data and the cloud copy. **Sign out other devices** revokes other sessions after a fresh Google verification.
- Account deletion of cloud data is not a one-click end-user control yet; disconnect stops syncing this device. Operators use Convex deployment tools and private recovery exports for backend retention changes. Until a productized delete-account flow ships, treat cloud retention as “kept while the account and deployment exist.”

### Retention

- Local automatic backup: one `budget-terminal-backup.json` in Downloads, rewritten after saved changes; keep an off-machine copy yourself.
- Local version history: `backup-history/` stores full JSON packages after automatic saves. The newest eight saves and the last save per active UTC day (7), ISO week (4) and month (6) share files. Only matching regular files in this directory are eligible for selection. Older versions are pruned after a successful archive write. These files are local and clearing saved data retains them.
- Local sync recovery copies: under the private app-data `sync-backups` directory after cloud restores and **Clear all saved data**. The newest 20 copies are kept.
- Cloud snapshots: latest accepted revision per account (whole-package replace). Write allowances: 60 changed snapshots / 60 seconds and 100,000,000 UTF-8 payload bytes / 24 hours per account ([convex-sync.md](convex-sync.md#snapshot-validation-and-write-allowances)).
- OAuth request and grant rows expire and are cleaned by the five-minute cron.
- Market/page caches follow Settings → Cache retention (7–90 days for page snapshots); they are not part of the cloud package.

### Abuse controls (shipped)

Signed-in sync already enforces server-side snapshot validation, byte caps and per-account write allowances. Sign-in and session-management flows use separate OAuth initiation budgets and purpose-bound grants ([convex-sync.md](convex-sync.md#desktop-authentication-and-privacy)). These are account/aggregate limits, not a network edge gateway: a true IP gateway would sit in front of Convex and is deferred infrastructure, not part of the desktop app.

### Support

Report sync or backup problems with OS, whether you use demo or a normal profile, and the Settings → Cloud sync status text (no tokens or portfolio values). Operator setup and live probes: [convex-sync.md](convex-sync.md#verification). Production rollout checklist: [production-release.md](production-release.md).

## Public rollout and deferred designs

Snapshot sync is the current production design. Live production acceptance that still needs an operator (controlled production Google sign-in, two-account/two-device isolation on the production deployment, load/cost measurement, platform backups/budget alerts) is listed in [production-release.md](production-release.md).

Explicitly deferred — not bugs in the current snapshot design:

- **Per-record cloud sync** (mergeable row sync instead of whole-package replace) would be a new design and migration.
- **End-to-end encryption** of cloud snapshots is not implemented; do not advertise it.
- **Network edge abuse gateway** in front of Convex is infrastructure outside this repository.

## Key paths

| Area | Path |
| --- | --- |
| Session lock / data dir | `apps/desktop/electron/services/dataSession.ts` |
| Portfolio / finance | `apps/desktop/electron/services/portfolioStore.ts` |
| Settings | `apps/desktop/electron/services/settingsStore.ts` |
| Cards | `apps/desktop/electron/services/cardsStore.ts` |
| Articles | `apps/desktop/electron/services/articlesStore.ts` |
| Snapshot capture / restore | `apps/desktop/electron/services/cloudSyncData.ts` |
| Canonical JSON | `apps/desktop/electron/shared/canonical.ts` |
| Network schema | `apps/desktop/electron/shared/cloudSnapshot.ts` |
| Sync engine / host | `apps/desktop/electron/services/cloudSyncEngine.ts`, `cloudSyncHost.ts` |
| Convex schema / sync | `apps/desktop/convex/schema.ts`, `sync.ts` |
| MCP revision helper | `apps/desktop/electron/services/mcpContext.ts` |
