# 0004 Cloud sync starts automatically after Google sign-in

- Status: Accepted (2026-11-26)
- Where: `electron/services/cloudSyncHost.ts`, `apps/desktop/convex/`, `docs/convex-sync.md`, the sync and auth probes

## Decision
Signing in with Google is the only consent sync needs. There is no "Choose a workspace" step or
import/restore prompt. A device's first sync with an account follows the new-device rules: if the
cloud copy has saved records, restore it (after saving the local data as a recovery backup);
if the cloud is empty or holds only defaults, upload this device's data. The "only defaults"
test looks at saved records only.

## Why
The ownership pause left Windows data stranded under a retired account while Linux synced an
empty copy; the user wants sync to just work once signed in.
