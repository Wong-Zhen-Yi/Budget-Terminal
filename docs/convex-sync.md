# Convex Auth v2 and optional cloud sync

Budget Terminal reads and writes its local stores first. Convex is an optional remote copy; no account or internet connection is required to use the application. Startup preloads every implemented page independently of cloud sign-in. Sync progress and failures appear only in Settings.

For the local JSON stores, write rules, snapshot shape, checklist when adding a persisted domain, and the published privacy/retention/support policy, see [database.md](database.md).

## Which setup do you need?

| Goal | What to do |
| --- | --- |
| **Use Budget Terminal with the shared cloud** | No database setup needed. Open **Settings > Data & storage > Cloud sync** and click **Sign in with Google** with the same Google account on each device. |
| **Use Budget Terminal offline only** | No setup needed. All financial records stay in local JSON files on your device. |
| **Let your own AI coding agent set it up** (Claude Code, Codex, Cursor, etc.) | Follow [Setup with your AI coding agent](#setup-with-your-ai-coding-agent) — includes a copy-paste prompt and an agent runbook. |
| **Set up your own Convex database from scratch** (fork / self-hosted / new project) | Follow [Quick setup: new Convex database](#quick-setup-new-convex-database) below (~5 minutes). |
| **Upgrade an existing Convex deployment** (operators) | Follow [Upgrade an existing deployment](#upgrade-an-existing-deployment). |
| **Run a local Convex backend for development** | Follow [Local Convex deployment](#local-convex-deployment). |
| **Deploy to a separate production deployment** | Follow [Production deployment](#production-deployment). |

GitHub sign-in was removed on 2026-11-25 (see [Retired GitHub sign-in](#retired-github-sign-in)). Accounts created with GitHub are not reachable from Google; a device that was signed in with GitHub keeps its local data and can import it into a Google account.

The desktop defaults to the shared Convex deployment that passed earlier two-device sign-in and sync acceptance. Public production-rollout acceptance items (live production sign-in, two-device production probe, cost alerts, and scheduled platform backups) remain tracked in [production-release.md](production-release.md). Packaged and source users can also enter their own `https://….convex.cloud` URL directly in **Settings → Data & storage → Cloud sync → Custom Convex deployment URL** without rebuilding from source.

## Setup with your AI coding agent

If you want your own AI coding agent (Claude Code, Codex, Cursor, etc.) to set up your Convex database for you, paste this prompt into your agent:

```text
Set up my own Convex database for Budget Terminal by following the "Agent runbook" in docs/convex-sync.md. Run the non-interactive steps for me, tell me the exact callback URL and steps when I need to sign in to Convex or configure Google OAuth, and never ask me to paste secrets into chat or commit them to Git.
```

### Agent runbook

Follow this sequence when a user asks you to set up their Convex database.

#### Guardrails (do not skip)

- **Never ask the user to paste `AUTH_GOOGLE_SECRET` or `CONVEX_DEPLOY_KEY` into chat**, and never write secrets into source files, renderer code, or logs. Have the user set them directly in the Convex Dashboard or their own terminal.
- **This repository uses Convex Auth v2 (Google-only).** Do **not** run `npx @convex-dev/auth` (v1 scaffolder), do **not** generate `JWT_PRIVATE_KEY` or `JWKS`, do **not** manually set `CONVEX_SITE_URL` or `CONVEX_CLOUD_URL`, and do **not** configure GitHub OAuth (retired).
- **Keep private files out of Git:** never commit `apps/desktop/.env.local`, `.convex/`, or recovery backup ZIPs under `BudgetTerminal/convex-backups`.
- **Ask before changing the app's endpoint:** `apps/desktop/electron/shared/cloudDeployment.ts` defaults to the shared deployment. Packaged and source users can override it in **Settings → Data & storage → Cloud sync → Custom Convex deployment URL** without editing source; only edit `CLOUD_DEPLOYMENT_URL` if you want to change the built-in default for a fork.

#### Step-by-step execution

1. **Preflight (agent):** Run `node -v` (confirm it satisfies `package.json` `engines`) and `npm install` if dependencies are missing. Check whether `apps/desktop/.env.local` already defines `CONVEX_DEPLOYMENT` (or `CONVEX_DEPLOY_KEY` is set in the environment).
2. **Link Convex project (user handoff if not linked):** If no deployment is selected yet, instruct the user to run `npm run convex:init` from the repository root (it opens a browser to sign in to Convex and creates/selects the project, writing `apps/desktop/.env.local`). Wait for the user to confirm completion.
3. **Compute the exact Google callback URI (agent):** Run:
   ```sh
   npm exec --workspace budget-terminal-desktop -- convex env get CONVEX_SITE_URL
   ```
   (If unset yet, read `VITE_CONVEX_URL` or `CONVEX_URL` from `apps/desktop/.env.local` and replace `.convex.cloud` with `.convex.site`, preserving any regional segment such as `.ap-southeast-2`.)
   Present the user with the exact **Authorized redirect URI** to copy:
   ```text
   https://<deployment>.convex.site/api/auth/callback/google/callback
   ```
4. **Google OAuth & Convex env vars (user handoff):** Give the user these exact actions to do in their browser/terminal:
   - In [Google Cloud Console](https://console.cloud.google.com/), configure **Google Auth Platform > Branding** (or **OAuth consent screen**) as **External**; if leaving it in **Testing**, add their Google email under **Test users**.
   - Create an OAuth client (**Clients > Create client**) of type **Web application** (not Desktop), paste the exact **Authorized redirect URI** from Step 3, and leave JavaScript origins empty.
   - Set `AUTH_GOOGLE_ID` (ends in `.apps.googleusercontent.com`) and `AUTH_GOOGLE_SECRET` in the [Convex Dashboard](https://dashboard.convex.dev/) (**Settings > Environment Variables**) or in their own terminal:
     ```sh
     npm exec --workspace budget-terminal-desktop -- convex env set AUTH_GOOGLE_ID "<client-id>.apps.googleusercontent.com"
     npm exec --workspace budget-terminal-desktop -- convex env set AUTH_GOOGLE_SECRET "<client-secret>"
     ```
     (Add `--prod` if setting up a separate production deployment.)
5. **Confirm env names and deploy (agent):** Run `npm exec --workspace budget-terminal-desktop -- convex env list --names-only` (check names only — never read or print secret values) to confirm both `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` exist. Then run `npm run convex:setup` (or `npm run convex:deploy` for production). It runs codegen, typecheck, a private recovery backup, schema/function deploy, and Auth v2 preflight, and prints the deployment URL.
6. **Point desktop app to the new deployment (agent, with user confirmation):** Confirm whether the user wants this checkout to use their new `.convex.cloud` URL. If yes, update `CLOUD_DEPLOYMENT_URL` in `apps/desktop/electron/shared/cloudDeployment.ts` and run `npm run typecheck`.
7. **Verify without touching personal data (agent):** Run:
   ```sh
   npm run probe:convex-auth-live -- https://<deployment>.convex.cloud
   ```
   A pass confirms Auth v2, retired GitHub removal, and that Google accepts the `client_id` and `redirect_uri` (catching HTTP 400 `redirect_uri_mismatch`). If `cloudDeployment.ts` changed, also run `npm run probe:cloud-oauth` and `npm run probe:cloud-sync`.
8. **Final sign-in check (user handoff):** Tell the user to start Budget Terminal (`npm run dev` or their launcher), open **Settings > Data & storage > Cloud sync**, click **Sign in with Google**, and confirm their Google address and sync status appear.

> If the user only wants a **local-only** Convex backend for development (no cloud account), run `npx convex deployment select local` inside `apps/desktop` and `npm run convex:dev:local` from the repository root (uses ports `3220` / `3221`).

## Quick setup: new Convex database

Follow these steps if you are creating a brand-new Convex backend for your own copy or fork of Budget Terminal. Run every command from the **repository root** unless noted otherwise.

### Prerequisites

- **Node.js** matching `package.json` (`22.23.4+`, `24.22.1+`, or `26.12.1+`) and dependencies installed (`npm install`).
- A free [Convex](https://dashboard.convex.dev/) account.
- A [Google Cloud Console](https://console.cloud.google.com/) account (used to create Google OAuth credentials for sign-in).

### Step 1: Link or create a Convex project

```sh
npm install
npm run convex:init
```

The interactive prompt signs you into Convex in your browser and lets you create a new project (or select an existing one). When it finishes, it writes the git-ignored `apps/desktop/.env.local` file containing your deployment name and URL.

Next, find your deployment's **Site URL** (needed in Step 2):

```sh
npm exec --workspace budget-terminal-desktop -- convex env get CONVEX_SITE_URL
```

Your exact Google OAuth callback URL is that Site URL plus `/api/auth/callback/google/callback`, for example:

```text
https://YOUR-DEPLOYMENT.convex.site/api/auth/callback/google/callback
```

> Keep any regional segment in the host (for example `.ap-southeast-2.convex.site`). If `CONVEX_SITE_URL` is not printed yet, take `VITE_CONVEX_URL` (or `CONVEX_URL`) from `apps/desktop/.env.local` and replace `.convex.cloud` with `.convex.site`.

### Step 2: Create a Google OAuth Web client

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select or create a project for Budget Terminal.
2. Open **Google Auth Platform > Branding** (or **APIs & Services > OAuth consent screen**) and configure the consent screen:
   - Choose the **External** audience.
   - Only `openid`, `email`, and `profile` scopes are requested, so Google app verification is **not** required.
   - While the app status is **Testing**, add your Google email under **Audience > Test users** so you can sign in. Publish to **In production** when you want any Google account to sign in.
3. Open **Clients > Create client** (or **Credentials > Create credentials > OAuth client ID**) and choose **Web application**.
   - Use **Web application**, not Desktop: Google redirects to your Convex deployment, which then redirects to the desktop app's loopback listener.
4. Under **Authorized redirect URIs**, add the exact callback URL from Step 1 (leave **Authorized JavaScript origins** empty):

   ```text
   https://YOUR-DEPLOYMENT.convex.site/api/auth/callback/google/callback
   ```

5. Click **Create** and copy the **Client ID** (ends in `.apps.googleusercontent.com`) and **Client Secret**.

### Step 3: Save the Google credentials in Convex

Store both values on your Convex deployment (never commit them to Git or put them in renderer code):

```sh
npm exec --workspace budget-terminal-desktop -- convex env set AUTH_GOOGLE_ID "<client-id>.apps.googleusercontent.com"
npm exec --workspace budget-terminal-desktop -- convex env set AUTH_GOOGLE_SECRET "<client-secret>"
```

You can also set them in the [Convex Dashboard](https://dashboard.convex.dev/) under **Settings > Environment Variables**.

| Variable | Backend-only value |
| --- | --- |
| `AUTH_GOOGLE_ID` | Google OAuth web client ID (ends in `.apps.googleusercontent.com`) |
| `AUTH_GOOGLE_SECRET` | Google OAuth web client secret |

> **Do not set** `JWT_PRIVATE_KEY`, `JWKS`, `CONVEX_SITE_URL`, or `CONVEX_CLOUD_URL`. Convex Auth v2 uses the deployment's built-in signing keys, and Convex manages the URL variables automatically. Do not run a v1 auth scaffolder or put admin/deploy keys in the renderer.

### Step 4: Deploy the schema and functions

Run the single setup command from the repository root:

```sh
npm run convex:setup
```

`convex:setup` handles everything safely in one pass:

1. Checks that a deployment is selected and both `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` exist (if either is missing, it prints the exact `convex env set` command and callback URI).
2. Generates typed bindings (`convex codegen`).
3. Runs `tsc --noEmit` through the workspace's resolved TypeScript installation (Convex's built-in compiler lookup does not resolve hoisted npm dependencies).
4. Exports a private recovery backup ZIP outside the repository (`%LOCALAPPDATA%\BudgetTerminal\convex-backups` on Windows, `~/BudgetTerminal/convex-backups` on macOS/Linux) before touching the backend.
5. Pushes the schema (`users`, `authAccounts`, `syncSnapshots`, OAuth and write-limit tables) and Convex Auth v2 components/functions.
6. Verifies `sync:authConfiguration` (`authVersion: 2`, `accountControlsVersion: 2`, `googleConfigured: true`, and no retired GitHub config), then prints your **Deployment URL** and **Authorized redirect URI**.

`convex:setup` stops before deploying if the credentials check, typecheck, or recovery export fails. `googleConfigured` rejects a client ID that does not end in `.apps.googleusercontent.com` or that matches the secret, and the desktop checks both capability versions before opening the browser (showing "Google sign-in is not available" if unconfigured).

### Step 5: Point the desktop app to your deployment (self-hosted only)

By default, Budget Terminal connects to the shared deployment in `apps/desktop/electron/shared/cloudDeployment.ts`. If you created your own deployment, update `CLOUD_DEPLOYMENT_URL` in that file to the `.convex.cloud` URL printed by Step 4:

```ts
export const CLOUD_DEPLOYMENT_URL = 'https://YOUR-DEPLOYMENT.convex.cloud'
```

Then start or rebuild the desktop app (`npm run dev` or `npm run build`).

### Step 6: Verify the setup

1. Run the live endpoint check (no browser required; Google validates `client_id` and `redirect_uri` here, catching HTTP 400 `redirect_uri_mismatch` immediately):

   ```sh
   npm run probe:convex-auth-live
   # Or test a specific deployment URL without editing cloudDeployment.ts first:
   npm run probe:convex-auth-live -- https://YOUR-DEPLOYMENT.convex.cloud
   ```

2. Launch Budget Terminal, open **Settings > Data & storage > Cloud sync**, and click **Sign in with Google**.
3. Approve sign-in in your system browser and return to Budget Terminal. Settings should show your connected Google address and sync status.

## Common Convex commands

Run from the repository root:

```sh
npm run convex:init              # Interactive login and project/deployment selection
npm run convex:codegen           # Refresh generated bindings without deploying
npm run convex:dev               # Watch and push development changes automatically
npm run convex:dev:local         # Run a local Convex deployment (ports 3220 / 3221)
npm run convex:setup             # Back up, typecheck, deploy and verify development
npm run convex:deploy            # Back up, typecheck, deploy and verify production
npm run probe:convex-auth-live   # Validate deployed auth endpoints and Google OAuth redirect
```

## Upgrade an existing deployment

If the repository is already linked to a Convex project (via the ignored `apps/desktop/.env.local` or a deployment-scoped `CONVEX_DEPLOY_KEY` environment variable):

```sh
npm install
npm run convex:setup
```

Existing deployment environment variables are left untouched. Before pushing functions, `convex:setup` saves a private recovery export ZIP (including file storage) under `BudgetTerminal/convex-backups` in `LOCALAPPDATA` on Windows or your home directory on macOS/Linux. That ZIP contains sensitive account and saved data — never commit it to Git or share it publicly.

## Local Convex deployment

To run Convex locally without touching a cloud deployment:

1. Select the local deployment from `apps/desktop`:

   ```sh
   npx convex deployment select local
   ```

2. Start the local backend from the repository root:

   ```sh
   npm run convex:dev:local
   ```

The local command uses TCP ports **3220** (cloud) and **3221** (site) so other local tools (such as LearnHarness on port 3211) do not conflict. Local database files under `.convex/` are ignored by Git.

To export local data while `convex:dev:local` is running, run from `apps/desktop`:

```sh
npx convex export --include-file-storage --path <private-backup.zip>
```

## Production deployment

Production is separate from development; upgrading development never modifies production.

1. Create a separate Google OAuth Web client for production (or add the production redirect URI `https://YOUR-PROD-DEPLOYMENT.convex.site/api/auth/callback/google/callback` to an existing client).
2. Set the production environment variables with `--prod`:

   ```sh
   npm exec --workspace budget-terminal-desktop -- convex env set --prod AUTH_GOOGLE_ID "<prod-client-id>.apps.googleusercontent.com"
   npm exec --workspace budget-terminal-desktop -- convex env set --prod AUTH_GOOGLE_SECRET "<prod-client-secret>"
   ```

3. Back up, check, and deploy production explicitly:

   ```sh
   npm run convex:deploy
   ```

4. Verify the production endpoint:

   ```sh
   npm run probe:convex-auth-live -- https://YOUR-PROD-DEPLOYMENT.convex.cloud
   ```

## Troubleshooting

| Symptom | Cause & fix |
| --- | --- |
| `No Convex deployment is selected yet` | Run `npm run convex:init` from the repository root to sign in and create/link a deployment. |
| `Missing Convex deployment environment variable(s)` | Set `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` with `convex env set` (add `--prod` for `convex:deploy`) or in the Convex Dashboard. |
| **Error 400: `redirect_uri_mismatch`** in Google | The Authorized redirect URI in Google Cloud Console does not byte-match `https://YOUR-DEPLOYMENT.convex.site/api/auth/callback/google/callback`. Check regional host labels (e.g. `.ap-southeast-2`) and the trailing `/callback`. Wait a few minutes after saving changes in Google Cloud Console. |
| **Access blocked** / unverified app warning in Google | The OAuth consent screen is in **Testing** mode and your Google account is not listed. Add your email under **Google Auth Platform > Audience > Test users**, or publish the app. |
| **Google sign-in is not available** in Settings | `AUTH_GOOGLE_ID` is missing or malformed (must end in `.apps.googleusercontent.com` and differ from `AUTH_GOOGLE_SECRET`), or the backend has not been deployed yet. Run `npm run convex:setup`. |
| `Typecheck failed; the backend has not been deployed` | Run `npm run typecheck` to inspect the TypeScript errors, fix them, and re-run `npm run convex:setup`. |
| Sign-in fails with port error | The desktop binds loopback `127.0.0.1` ports `43871`–`43875`. Close any process occupying all five ports and retry. |

## Migration notes

### Retired GitHub sign-in

GitHub sign-in was removed on 2026-11-25. The backend no longer exports `startSignInWithGithub`, `completeSignInWithGithub`, the GitHub SDK adapter or the GitHub user hooks, so no client can start or redeem a GitHub flow. Pending OAuth requests without a provider, or tagged `github`, never match a Google completion.

Deploying the current backend unmounts `authGithub` and removes its callback route. After the backed-up deployment succeeds, the obsolete `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET` variables can be removed from that deployment. Existing user and snapshot rows still validate, including rows from retired GitHub accounts.

On the desktop, a saved session with provider `github` (or no provider, from before Google sign-in) is never restored. Startup erases it, writes the sign-out marker, and revokes the session on the server in the background without delaying startup; the marker records whether that revocation was confirmed. Settings → Cloud sync offers Google sign-in; the startup popup stays off unless the user opts in. Local data is untouched and syncs with the Google account as soon as the user signs in (see [Local saves, sync and recovery](#local-saves-sync-and-recovery)).

### Archived tables

The current schema omits five v1 auth tables (`authSessions`, `authRefreshTokens`, `authVerificationCodes`, `authVerifiers` and `authRateLimits`) and four record-sync tables (`syncAccounts`, `syncRecords`, `syncHistory` and `syncAuthLimits`). Convex removes their index definitions on deploy. Existing documents persist until the tables are explicitly deleted. If permanent deletion is intended, use the deployment's Data page after keeping the private recovery export.

Keep the root `users`, `authAccounts` and `syncSnapshots` tables. Google sign-in still checks `authAccounts` for older Google links, and the snapshot belongs to the original user ID.

## Reconnect after a v1 upgrade

1. Relaunch Budget Terminal with `Launch Budget Terminal.cmd` or `btd`.
2. Open **Settings > Data & storage > Cloud sync**.
3. Choose **Sign in with Google**.
4. Approve in your system browser and return to the application. Repeat on each device with the same Google account.

V1 sessions and sessions issued by a different deployment require a fresh Google sign-in. The encrypted session is preserved until successful replacement or explicit disconnect. Local data and sync checkpoints remain available. If this device previously synced with another deployment, its cloud copy stays there. After signing in, this device syncs with the shared cloud automatically under the first-sync rules below.

Google accounts are keyed by Google's stable `sub` claim. `createGoogleUser` reuses a retained v1 `authAccounts` row for the same Google `sub` if one exists. Otherwise it creates a new empty user. Email addresses and display names never link accounts, so a Google sign-in never joins an account created by the retired GitHub sign-in. Account settings show the Google address only when Google marks it verified (`googleEmail` on the user row). Session-management verification ("Sign out other devices") uses Google, and its request state is bound to the Google provider on the server.

Convex Auth v2 currently lacks the old standalone email-code sign-in method, so the desktop offers Google only. An email-only legacy account without a linked Google identity needs a separately reviewed account migration; an email match does not prove ownership. Do not create a new cloud copy over that account's saved data. Local saves and recovery exports remain available.

The Convex developer CLI login is separate from Budget Terminal user sign-in. Other devices only need the application and the Google account.

## Desktop authentication and privacy

Signed-out users are not interrupted by an account popup at launch. Sign-in stays in **Settings → Cloud sync**. Opt in with **Show sign-in popup at startup** if you want the front-screen prompt. When shown, **Continue with Google** opens Google for the shared Budget Terminal deployment, in both sign-in and sign-up modes. The first successful sign-in creates the account. Sign-in persists by default: encrypted credentials are restored before the first renderer account check, so a signed-in user skips the popup. Browser approval closes it automatically. **Continue locally**, the close button or Escape dismisses it for this app session. **Don’t show again** saves a device-only preference across restarts. All implemented pages continue preloading whether or not the popup is enabled. Account status is checked live and excluded from the persisted renderer market cache.

Authentication runs in Electron's main process behind `window.api`. OAuth state, one-time codes, access tokens and refresh tokens never enter the renderer, local MCP tools or browser response text. Sessions are encrypted with Electron safeStorage in `sync-session.bin`; a working OS keyring is required and plaintext storage is refused.

V2 requires an explicit redirect-origin allowlist. The desktop binds only `127.0.0.1`, trying ports 43871 through 43875, and uses a fresh random 256-bit callback path for each attempt. Only those five loopback origins are allowed by the backend. If all ports are occupied, sign-in fails safely. The listener validates the Host, path, method, parameter names and duplicate parameters, and closes after success, cancellation or five minutes. Provider cancellation and expiry return to Settings immediately.

Before opening the system browser, the app validates Google's HTTPS authorization host and path (`accounts.google.com/o/oauth2/v2/auth`), the deployment-specific Google callback, state and PKCE parameters; any other authorization URL, including GitHub's, is refused. Completion presents the one-time code with the initiating state to `completeSignInWithGoogle`, under the quota, purpose and grant policy below. The saved session records its provider; GitHub sessions are retired on restore as described above. V2 `refreshSession` rotates credentials serially and the replacement is encrypted before use. `noSession` clears the in-memory session, erases expired credentials and asks for sign-in. Disconnect stops local sync even if credential deletion fails, and independently attempts server revocation. Backend data reads resolve a live v2 session through the auth component, so a revoked session cannot access snapshots even if its access token has not expired.

Anonymous sign-in allows 30 starts per minute and at most 120 active requests. Authenticated session-management verification has separate reserved capacity (30 starts per minute, 40 active requests deployment-wide), with a further limit of three starts per minute and two active requests per authenticated user. Its account key comes from the live server session; caller-supplied IDs cannot create fresh buckets. Anonymous exhaustion therefore cannot consume the security-action allocation. These are aggregate/account resource limits, not per-IP fairness guarantees; trusted network-level abuse protection would require a gateway that cannot be bypassed through public mutations. Requests expire after five minutes. Request and grant hashes are stored instead of raw state or grant secrets. Expired rows and inactive quota records are removed in bounded batches by the five-minute cron. SDK initiation/redemption adapters are internal-only, so callers cannot bypass the public policy layer. Their typed handler adapter is checked at module initialization and by probes when upgrading the Convex SDK.

## Local saves, sync and recovery

Synced: portfolios and options, personal finance, custom cards, articles, charts watchlists and shared preferences. Browser profiles, cookies, provider keys, agent histories, market caches and device paths stay on the device.

Signing in with Google is the only consent sync needs. There is no separate workspace-ownership step: on 2026-11-27 it was removed because it left devices paused indefinitely after the move from GitHub to Google sign-in. The retired `sync-workspace-owner.json` record is deleted on the next sign-in.

The first sync between a device and an account (no checkpoint for that account yet) follows the new-device rules automatically:

- **Cloud copy holds saved records:** the device restores it. A complete local recovery backup is saved first, and Settings says so until the next upload or download.
- **Cloud copy holds no saved records, or there is none:** the device uploads its own data. A cloud copy counts as having no records when it has no positions, cash, options, finance entries, watchlists, articles or custom cards beyond the shipped starters. Preferences are ignored, so defaults written by another build, or with a changed preference, never replace saved local data.
- **This device holds only factory defaults:** it restores any cloud copy and never uploads its defaults to an empty cloud. Settings reports that the account has no cloud copy yet, and sync starts once you save data on this device or another signed-in device uploads.

Signing in to a different account, or changing the deployment, follows the same rules. Every restore keeps a local recovery backup.

After the first sync, devices compare against their last acknowledged checkpoint. Only edits made on two devices since they last synced need **Keep this device's copy** or **Use cloud copy**, followed by explicit confirmation. A selection must be confirmed again if either copy changes. Records from competing snapshots are not merged.

Clearing every saved record on a device that has already synced does not upload that empty library over a cloud copy that still has records. Settings reports the conflict and waits for the same explicit choice. A damaged articles file is left unchanged, with a recovery copy beside it, and sync does not upload until it is repaired.

Recovery copies live under the private application-data `sync-backups` directory. The newest 20 copies from cloud restores and clears are kept.

## Authentication state and sessions

Settings distinguishes restored offline credentials, authenticated connections, pending browser approval, expired/revoked sessions and an unavailable credential keyring. It displays the connected deployment and the verified Google address after a new sign-in. The address is refreshed on sign-in; unverified addresses and provider credentials are not added to the account response. Older sessions can show a generic account label until their next sign-in.

Credentials use Electron’s asynchronous safeStorage APIs. Existing synchronous encrypted files remain readable; key rotation re-encrypts the file atomically. Temporary keyring unavailability preserves credentials and offers **Retry saved sign-in** after unlocking. Tokens remain in the main process and are persisted before use. Malformed JWT expiry data triggers a refresh, never a local authentication verdict. HTTP and WebSocket refreshes are serialized and a queued force-refresh reuses a token another operation already refreshed. Lost responses and credential-write failures retain the previous refresh token for retry under Convex Auth v2’s rotation contract.

Access tokens last five minutes. Session maximum lifetime and refresh inactivity timeout are both explicitly 30 days. **Sign out other devices** starts an OAuth request bound to that purpose and the current live user/session. Only completion of that matching one-time flow issues a random action grant bound to the newly verified session. The grant expires in two minutes and is consumed atomically by revocation. Ordinary login and a recently issued access token cannot mint or replace the grant. The new session is encrypted before the grant is used, and only that user’s other sessions are revoked. A wrong-account verification revokes the newly created wrong-account session and leaves the existing account unchanged. Raw grants are kept only in main-process memory.

Disconnect clears the in-memory session first and writes a non-secret `sync-signout.json` marker. If deletion fails, the marker prevents credentials restoring after restart and Settings offers **Retry credential cleanup**. Server revocation is attempted even after a deletion failure. If both marker persistence and deletion fail, the UI explicitly warns that saved credentials may restore on restart. The marker retains server-revocation uncertainty across restarts; it contains no tokens. A new successful sign-in clears it. Offline failures are shown as unconfirmed server sign-out; no plaintext revocation queue is retained. Reconnect and verify **Sign out other devices** when online to revoke remaining sessions.

Cancellation and shutdown track in-flight OAuth redemption. Tokens returned after cancellation, or rejected because session persistence failed, are revoked instead of being silently discarded. Shutdown drains these cleanup tasks; failed server cleanup is reported as unconfirmed. Keyring failures, credential corruption, filesystem/permission failures and network outages have separate recovery states and messages. Signed-in devices can **Retry saving sign-in** without losing the previous encrypted session. A false WebSocket auth update is confirmed over authenticated HTTP before removing a saved session, so an offline socket cannot discard valid credentials.

Deploy the updated Convex functions and schema using `npm run convex:setup` for the selected development deployment, or `npm run convex:deploy` for production, before using the new account query and session controls. Desktop builds do not deploy the backend. The scripts retain the existing private recovery export requirement.

Local edits save without waiting for network requests. Durable edit timestamps and the last acknowledged checkpoint preserve pending work across restarts. Server revisions order changes independently of device clocks; accepted updates have strictly increasing server timestamps. An authenticated subscription and a 15-second background check detect changes and retry failures.

Downloads validate all stores, save a recovery backup, check for intervening local edits and journal the replacement. An interrupted replacement rolls back before the next window opens. Recovery copies live under the private application-data `sync-backups` directory; the newest 20 are kept. Disconnect keeps local data and the cloud copy. Complete snapshots have a 750 KB UTF-8 payload limit; larger libraries continue working locally and show a sync error.

## Snapshot validation and write allowances

`electron/shared/cloudSnapshot.ts` defines the network schema used by both Convex writes and desktop downloads. Validation rejects malformed JSON, unsupported versions, unknown fields, incorrect nested types, non-finite numbers, duplicate finance/card/article IDs, inconsistent portfolio IDs/references and oversized collections. It does not coerce values or apply local recovery defaults. The outer snapshot remains version 1; holdings-store versions 1/2 and card-store versions 1/2 remain supported, including older optional fields. Collection ceilings match the stores for portfolios (5) and each finance category (40), with 1,000 custom cards and 10,000 entries per other collection; general text is limited to 4,096 characters, IDs to 256, card names to 80, and article fields keep the store's existing limits. Local backup import and crash recovery bypass the cloud byte cap so larger libraries remain usable locally. Validation errors contain fixed codes/messages without payload values or schema diagnostics.

Each authenticated account may commit 60 changed snapshots per 60-second window and 100,000,000 UTF-8 payload bytes per 24-hour window, both starting at the account's first write in that window. `syncWriteLimits` tracks usage. Allowance updates and snapshot replacement share one Convex mutation transaction. Unchanged-payload retries, stale-revision conflicts and invalid snapshots do not consume allowance. Limits return `SYNC_RATE_LIMITED` with a bounded retry duration. The desktop preserves pending work and defers further uploads until reset while continuing to inspect remote changes, download and resolve conflicts. Invalid/oversized snapshot errors remain separate and private in Settings.

The sync API uses generated schema-aware query/mutation builders, explicit return validators and generated API references in the Electron host. No new renderer commands, MCP tools or permissions are introduced. Deploy the current schema and functions with `npm run convex:setup` (selected development) or `npm run convex:deploy` (production) to activate server validation, reserved OAuth capacity and account write allowances. A desktop build or code generation alone does not deploy these policies.

## Verification

```sh
npm run typecheck
npm run probe:cloud-oauth
npm run probe:auth-ui
npm run probe:cloud-sync
npm run probe:convex-auth-live
# Interactive: approve two Google sign-ins in the system browser.
npm run probe:auth-acceptance
npm run probe:settings-ui --workspace budget-terminal-desktop
npm run build
npm run probe:mcp
npm run probe:launcher
```

Offline probes exercise the real callback listener, state-bound redemption, hostile requests, allowed-port fallback, cancellation, account linking, revoked-session isolation, snapshot conflicts and recovery. The host lifecycle probe covers automatic first sync after sign-in, switched accounts, retired ownership records, cloud restores, concurrent/lost refreshes, filesystem and keyring failures, deletion failure across restart, late-redemption cancellation/shutdown cleanup, malformed JWT recovery and key rotation. Backend policy probes check quotas, internal-only adapters, purpose/account/session binding, grant hashing/expiry/replay and bounded cleanup. The real Electron session probe verifies asynchronous encryption and legacy file restoration.

The live probe checks deployed capability versions, that the GitHub sign-in functions and callback are gone, the Google authorization entry and callback, and rejection of unauthorized account/session/data access. It creates only an expiring OAuth request and does not modify saved user data. A completed live browser login, successful live token rotation and authenticated cross-device sync require a signed-in browser.

The opt-in `probe:auth-acceptance` opens two human-approved Google flows using the same account and separate temporary device credential files. Each stage runs in a new Electron process, verifies restoration and persisted rotation, reads the same live snapshot from both devices, and revokes only a temporary test session to prove immediate denial while the other stays authenticated. Finally it revokes both test sessions and removes its private temporary directory. It never writes cloud snapshots or signs out existing application sessions. It does not exercise the live bulk-revocation action against a personal account; grant enforcement is covered by policy probes and live unauthorized-access checks. If server cleanup cannot be confirmed, the encrypted temporary credentials are retained outside the repository for recovery. Do not share them.

Use `npm run probe:auth-acceptance -- --offline` to check the isolated runner and real encryption across process restarts without opening Google. To retry cleanup of an interrupted live run, pass its reported OS temporary directory to `npm run probe:auth-acceptance -- --cleanup-only "RECOVERY-DIRECTORY"`; both completed and temporary encrypted files are handled. Recovery paths are restricted to this probe’s OS temporary directories.

Deployment on 2026-11-14: the locally configured development backend was exported privately and upgraded to the `auth` and `authGithub` components. Existing GitHub variables and legacy records were retained. Production was not changed.

Account security update on 2026-11-14: the selected development deployment was exported privately before deploying account capability metadata, public-login projection, explicit session lifetimes and fresh-sign-in authorization for other-device revocation. Existing account ownership and cloud snapshots were retained. Production was not changed.

Lifecycle hardening on 2026-11-14: a second private development export preceded deployment of capability version 2, internal SDK adapters, purpose-bound single-use grants, OAuth initiation budgets and expiry cleanup. The updated live probe passed unauthorized-access and internal-adapter rejection checks. Offline probes passed the new lifecycle failures and the isolated acceptance runner’s real encryption/process-restart checks. Human-approved two-device acceptance is separate and is not claimed by these results. Production was not changed.

Live two-device acceptance on 2026-11-14: both system-browser GitHub sign-ins completed successfully against the development deployment. Separate Electron processes restored encrypted credentials, both temporary devices read the same cloud snapshot, token rotation was persisted, and revoking one temporary session immediately denied its snapshot access while the other remained authenticated. Cleanup confirmed revocation of both temporary test sessions and removed the private temporary directory. No cloud snapshots were written and existing application sessions were not revoked. This check does not claim live bulk revocation of existing devices.

Callback repair on 2026-11-14: the development GitHub OAuth App still registered only the exact v1 URI. The exact v2 URI was added alongside it with wildcard matching left disabled. A signed-in browser completed the real v2 flow; authenticated access found the existing cloud snapshot, token rotation preserved the user identity, and revoking the temporary test session immediately blocked snapshot access. No saved user data was changed and no credentials were saved by this check.

GitHub sign-in removal on 2026-11-25: the desktop, backend functions, setup script and probes became Google-only. That release left the `authGithub` component mounted. See [Retired GitHub sign-in](#retired-github-sign-in) for the current deployment behavior.

References: [Convex Auth v2 setup](https://docs.convex.dev/auth/convex-auth/getting-started), [OAuth providers](https://docs.convex.dev/auth/convex-auth/methods/oauth), [v1 migration status](https://docs.convex.dev/auth/convex-auth/migrating/from-convex-auth-v1).
