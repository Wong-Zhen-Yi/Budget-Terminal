import { safeStorage, shell } from 'electron'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { ConvexClient, ConvexHttpClient } from 'convex/browser'
import { api } from '../../convex/_generated/api.js'
import { z } from 'zod'
import { ConvexError } from 'convex/values'
import type { CloudSyncCommand, CloudSyncStatus } from '../shared/cloudSync.js'
import { failed, ok } from '../shared/envelope.js'
import { CloudSyncEngine, type SyncCheckpoint } from './cloudSyncEngine.js'
import { applySyncData, atomicSyncFile, cloudDataPath, isFactoryDefaultPayload, readLocalSyncData, readSyncData, recoverSyncData } from './cloudSyncData.js'
import { withSavedDataLock } from './automaticBackup.js'
import { subscribeSavedDataChanged } from './savedDataEvents.js'
import { beginOAuthSignIn, OAuthSetupError, type OAuthProvider, type OAuthSignIn, type OAuthTokens } from './cloudSyncOAuth.js'
import { convexDeploymentUrl, OAUTH_PROVIDER_LABELS } from '../shared/cloudOAuth.js'
import { CLOUD_DEPLOYMENT_URL } from '../shared/cloudDeployment.js'
import { idleAwareInterval } from './idleMode.js'

const readRef = api.sync.read
const userRef = api.sync.identity
const accountRef = api.sync.account
const authenticatedRef = api.auth.isAuthenticated
const revokeOthersRef = api.auth.revokeOtherSessions
const authConfigRef = api.sync.authConfiguration
const writeRef = api.sync.write
const signInRefs = {
  google: { start: api.auth.startSignInWithGoogle, complete: api.auth.completeSignInWithGoogle },
} as const
const refreshRef = api.auth.refreshSession
const signOutRef = api.auth.signOut
const tokensSchema = z.object({ accessToken: z.string().min(1), refreshToken: z.string().min(1), refreshTokenExpiresAt: z.number().finite(), userId: z.string().min(1) })
// Sessions without a provider, or with 'github', came from the retired GitHub sign-in and are retired on restore.
const sessionSchema = z.object({ authVersion: z.literal(2), url: z.string(), userId: z.string(), provider: z.enum(['github', 'google']).optional(),
  githubLogin: z.string().optional(), googleEmail: z.string().optional(), tokens: tokensSchema })
type Session = z.infer<typeof sessionSchema>
const checkpointSchema = z.object({ account: z.string(), baseline: z.string().optional(), revision: z.number().int().nonnegative(), lastSyncedAt: z.number().optional(), cloudUpdatedAt: z.number().optional() })
const urlSchema = z.string().trim().url().transform(convexDeploymentUrl)
const commandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('signInGoogle') }),
  z.object({ type: z.literal('cancelSignIn') }),
  z.object({ type: z.literal('sync') }), z.object({ type: z.literal('disconnect') }),
  z.object({ type: z.literal('resolve'), use: z.enum(['local', 'cloud']) }),
  z.object({ type: z.literal('revokeOtherSessions') }),
  z.object({ type: z.literal('retrySession') }),
  z.object({ type: z.literal('retryCredentialCleanup') }),
  z.object({ type: z.literal('setDeploymentUrl'), url: z.string() }),
])

let customDeploymentUrl: string | null = null
const deploymentUrlPath = () => cloudDataPath('sync-deployment.json')
const activeDeploymentUrl = () => customDeploymentUrl ?? CLOUD_DEPLOYMENT_URL

async function loadCustomDeploymentUrl(): Promise<void> {
  try {
    const parsed = z.object({ url: urlSchema }).parse(JSON.parse(await readFile(deploymentUrlPath(), 'utf8')))
    customDeploymentUrl = parsed.url === CLOUD_DEPLOYMENT_URL ? null : parsed.url
  } catch {
    customDeploymentUrl = null
  }
}

async function saveCustomDeploymentUrl(raw: string): Promise<void> {
  const trimmed = raw.trim()
  if (!trimmed) {
    customDeploymentUrl = null
    await rm(deploymentUrlPath(), { force: true }).catch(() => {})
    return
  }
  const normalized = urlSchema.parse(trimmed)
  if (normalized === CLOUD_DEPLOYMENT_URL) {
    customDeploymentUrl = null
    await rm(deploymentUrlPath(), { force: true }).catch(() => {})
    return
  }
  customDeploymentUrl = normalized
  await atomicSyncFile(deploymentUrlPath(), JSON.stringify({ url: normalized }, null, 2))
}

let encryptionAvailable = false
async function checkEncryption() {
  encryptionAvailable = await safeStorage.isAsyncEncryptionAvailable() &&
    !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  return encryptionAvailable
}
const sessionPath = () => cloudDataPath('sync-session.bin')
const checkpointPath = () => cloudDataPath('sync-checkpoint.json')
// Retired: signing in with Google is the only consent sync needs. Removed on the next sign-in.
const legacyOwnerPath = () => cloudDataPath('sync-workspace-owner.json')
const signOutPath = () => cloudDataPath('sync-signout.json')
const signOutSchema = z.object({ signedOut: z.literal(true), cleanupRequired: z.boolean(), revocation: z.enum(['complete', 'unconfirmed']) })
const http = (url: string) => new ConvexHttpClient(url, { logger: false,
  fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(12_000) }) })

let session: Session | undefined
let engine: CloudSyncEngine | undefined
let client: ConvexHttpClient | undefined
let subscription: ConvexClient | undefined
let stopTimer: (() => void) | undefined
let stopEvents: (() => void) | undefined
let busy: Promise<unknown> = Promise.resolve()
let scheduled = false
let closed = false
let message: string | undefined
let authError = false
let pendingSignIn: OAuthSignIn | undefined
let pendingProvider: OAuthProvider | undefined
let authState: CloudSyncStatus['authState'] = 'restoring'
let revocation: CloudSyncStatus['revocation']
let credentialCleanupRequired = false
const activeSignIns = new Set<Promise<unknown>>()
function cancelPendingSignIn() {
  pendingSignIn?.cancel()
  pendingSignIn = undefined
  pendingProvider = undefined
}

class CredentialError extends Error {
  constructor(readonly kind: 'keyringUnavailable' | 'storageError' | 'reauthRequired', message: string) { super(message) }
}
function credentialFailure(error: CredentialError) {
  authState = error.kind
  authError = true
  message = error.message
}
const isTemporaryKeyringError = (error: unknown) => Boolean(error && typeof error === 'object' && 'isTemporarilyUnavailable' in error && error.isTemporarilyUnavailable)
const isNetworkError = (error: unknown) => error instanceof TypeError || error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)

function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const result = busy.then(run)
  busy = result.catch(() => {})
  return result
}

async function saveSession(value: Session) {
  let encrypted: Buffer
  try {
    if (!await checkEncryption()) throw new Error('Encryption unavailable')
    encrypted = await safeStorage.encryptStringAsync(JSON.stringify(value))
  } catch {
    encryptionAvailable = false
    const error = new CredentialError('keyringUnavailable', 'Your credential keyring is unavailable. Unlock it and retry. Your existing credentials are preserved.')
    credentialFailure(error)
    throw error
  }
  const target = sessionPath()
  const temporary = `${target}.tmp`
  try {
    await mkdir(dirname(target), { recursive: true })
    await writeFile(temporary, encrypted, { mode: 0o600 })
    await rename(temporary, target)
  } catch {
    const error = new CredentialError('storageError', 'Saved sign-in could not be written. Check free disk space and app-data folder permissions, then retry. Your existing credentials are preserved.')
    credentialFailure(error)
    throw error
  } finally { await rm(temporary, { force: true }).catch(() => {}) }
}

async function connectTokens(url: string, value: OAuthTokens, provider: OAuthProvider) {
  const tokens = tokensSchema.parse(value)
  const login = http(url)
  login.setAuth(tokens.accessToken)
  const userId = await login.query(userRef, {})
  if (userId !== tokens.userId) throw new Error('Sign-in identity mismatch.')
  const profile = await login.query(accountRef, {})
  if (profile.userId !== userId) throw new Error('Sign-in identity mismatch.')
  const next: Session = { authVersion: 2, url, userId, tokens, provider, googleEmail: profile.googleEmail }
  await saveSession(next)
  await rm(signOutPath(), { force: true }).catch(() => { throw new CredentialError('storageError', 'The saved sign-out marker could not be cleared. Check app-data folder permissions, then retry.') })
  credentialCleanupRequired = false
  message = undefined
  revocation = undefined
  await attach(next)
  authState = 'authenticated'
  authError = false
}

/** JWT contents are only a refresh hint; the backend verifies identity and session liveness. */
function needsRefresh(token: string) {
  try {
    const expires: unknown = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp
    return typeof expires !== 'number' || !Number.isFinite(expires) || expires * 1000 < Date.now() + 30_000
  } catch { return true }
}

async function expireSession() {
  session = undefined
  client?.clearAuth()
  client = undefined
  engine = undefined
  void subscription?.close()
  subscription = undefined
  authState = 'reauthRequired'
  authError = true
  message = `Your cloud session expired or was revoked. Sign in with Google again. Local data is available.`
  try { await rm(sessionPath(), { force: true }) }
  catch { credentialCleanupRequired = true; message += ' Saved credentials could not be erased. Retry credential cleanup in Settings.' }
  await atomicSyncFile(signOutPath(), { signedOut: true, cleanupRequired: credentialCleanupRequired, revocation: 'complete' }).catch(() => {})
}

async function authenticatedClient(forceRefresh = false) {
  if (!session || !client) throw new Error('Sign in first.')
  // Refresh tokens are serialized with every other sync operation and persisted before use.
  if (forceRefresh || needsRefresh(session.tokens.accessToken)) {
    const result = await http(session.url).mutation(refreshRef, { refreshToken: session.tokens.refreshToken })
    if (result.kind === 'noSession') {
      await expireSession()
      throw new Error('Session expired.')
    }
    if (result.tokens.userId !== session.userId) throw new Error('Refreshed identity mismatch.')
    const next = { ...session, tokens: tokensSchema.parse(result.tokens) }
    await saveSession(next)
    session = next
    if (['keyringUnavailable', 'storageError'].includes(authState ?? '')) { authError = false; message = undefined }
    authState = 'authenticated'
  }
  client.setAuth(session.tokens.accessToken)
  return client
}

async function remote<T>(run: (connection: ConvexHttpClient) => Promise<T>): Promise<T> {
  try {
    const result = await run(await authenticatedClient())
    if (session && !['keyringUnavailable', 'storageError'].includes(authState ?? '')) authState = 'authenticated'
    return result
  } catch (error) {
    if (error instanceof CredentialError) credentialFailure(error)
    else if (session) {
      try {
        client!.setAuth(session.tokens.accessToken)
        if (!await client!.query(authenticatedRef, {})) await expireSession()
        else if (isNetworkError(error)) authState = 'offline'
      } catch (checkError) { if (session && isNetworkError(checkError)) authState = 'offline' }
    }
    throw error
  }
}

async function cleanupIssuedSession(url: string, tokens: OAuthTokens) {
  try { await http(url).mutation(signOutRef, { refreshToken: tokens.refreshToken }); return true }
  catch { return false }
}

async function eraseDisconnectedCredentials() {
  try {
    await rm(sessionPath(), { force: true })
    credentialCleanupRequired = false
  } catch {
    credentialCleanupRequired = true
    authState = 'storageError'
    authError = true
    message = 'Cloud sync stopped on this device, but saved credentials could not be erased. Check app-data folder permissions and retry credential cleanup.'
  }
  try {
    await atomicSyncFile(signOutPath(), { signedOut: true, cleanupRequired: credentialCleanupRequired, revocation: revocation ?? 'unconfirmed' })
  } catch {
    if (credentialCleanupRequired) message += ' Sign-out could not be recorded on disk; saved credentials may restore after restart.'
  }
}

async function disconnectSession() {
  const previous = session
  cancelPendingSignIn()
  session = undefined
  client?.clearAuth()
  client = undefined
  engine = undefined
  const previousSubscription = subscription
  subscription = undefined
  authState = 'signedOut'
  revocation = previous ? 'unconfirmed' : revocation
  // A non-secret marker prevents credentials surviving a deletion failure from restoring.
  await atomicSyncFile(signOutPath(), { signedOut: true, cleanupRequired: true, revocation: revocation ?? 'unconfirmed' }).catch(() => {})
  await eraseDisconnectedCredentials()
  await previousSubscription?.close().catch(() => {})
  if (previous) revocation = await cleanupIssuedSession(previous.url, previous.tokens) ? 'complete' : 'unconfirmed'
  await atomicSyncFile(signOutPath(), { signedOut: true, cleanupRequired: credentialCleanupRequired, revocation: revocation ?? 'unconfirmed' }).catch(() => {})
  if (!credentialCleanupRequired) message = revocation === 'unconfirmed'
    ? 'Disconnected on this device. Server sign-out could not be confirmed. Reconnect and sign out other devices when online.'
    : 'Disconnected on this device. Local data and the cloud copy are preserved.'
}

/** GitHub sign-in was removed. A saved GitHub session is erased locally now and revoked on the server without delaying startup. */
async function retireGitHubSession(stored: Session) {
  revocation = 'unconfirmed'
  await atomicSyncFile(signOutPath(), { signedOut: true, cleanupRequired: true, revocation }).catch(() => {})
  await eraseDisconnectedCredentials()
  if (credentialCleanupRequired) return
  authState = 'reauthRequired'
  authError = true
  message = 'GitHub sign-in is no longer available. Sign in with Google to resume cloud sync. Local data is preserved and syncs with the Google account after sign-in.'
  void enqueue(async () => {
    if (closed || session || !await cleanupIssuedSession(stored.url, stored.tokens) || session) return
    revocation = 'complete'
    await atomicSyncFile(signOutPath(), { signedOut: true, cleanupRequired: credentialCleanupRequired, revocation }).catch(() => {})
  })
}

const accountKey = (value: Session) => `${value.url}|${value.userId}`

function schedule() {
  if (scheduled || closed || !engine) return
  scheduled = true
  void enqueue(async () => {
    scheduled = false
    if (!closed) await engine?.sync()
  })
}

async function attach(value: Session) {
  await subscription?.close()
  subscription = undefined
  session = value
  client = http(value.url)
  const account = accountKey(value)
  let checkpoint: SyncCheckpoint = { account, revision: 0 }
  try {
    const parsed = checkpointSchema.parse(JSON.parse(await readFile(checkpointPath(), 'utf8')))
    if (parsed.account === account) checkpoint = parsed
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') message = 'The sync checkpoint could not be read. Copies will be compared before replacing data.'
  }
  // The first sync with this account follows the new-device rules in syncDecision.
  await rm(legacyOwnerPath(), { force: true }).catch(() => {})
  engine = new CloudSyncEngine(checkpoint, {
    readLocal: () => withSavedDataLock(readLocalSyncData),
    applyIfUnchanged: (expected, payload, updatedAt) => withSavedDataLock(async () => {
      if (await readSyncData() !== expected) return false
      await applySyncData(payload, updatedAt)
      return true
    }),
    readRemote: () => remote(connection => connection.query(readRef, {})),
    writeRemote: (expectedRevision, payload) => remote(connection => connection.mutation(writeRef, { expectedRevision, payload })),
    saveCheckpoint: checkpoint => atomicSyncFile(checkpointPath(), checkpoint),
    isFactoryDefault: isFactoryDefaultPayload,
  })
  // The subscription is only a wake-up signal. Network work never blocks local startup or writes.
  const liveSubscription = new ConvexClient(value.url, { logger: false })
  subscription = liveSubscription
  subscription.setAuth(async ({ forceRefreshToken }) => {
    const observedToken = session?.tokens.accessToken
    // Convex can request this independently; serialize token rotation with HTTP sync.
    return enqueue(async () => {
      try {
        if (closed || subscription !== liveSubscription) return null
        await authenticatedClient(forceRefreshToken && observedToken === session?.tokens.accessToken)
        return session?.tokens.accessToken ?? null
      } catch (error) {
        if (error instanceof CredentialError) credentialFailure(error)
        else if (session && isNetworkError(error)) authState = 'offline'
        return null
      }
    })
  })
  subscription.onUpdate(authenticatedRef, {}, valid => {
    if (valid && subscription === liveSubscription && session && !['keyringUnavailable', 'storageError'].includes(authState ?? '')) authState = 'authenticated'
    if (!valid) void enqueue(async () => {
      if (subscription !== liveSubscription || !session) return
      // A socket temporarily using no token must not discard an offline saved session.
      try { await remote(async connection => { if (!await connection.query(authenticatedRef, {})) await expireSession() }) }
      catch { /* The HTTP check preserves credentials while offline. */ }
    }).catch(() => {})
  }, () => { /* HTTP retry distinguishes a revoked session from an offline connection. */ })
  subscription.onUpdate(readRef, {}, () => schedule(), () => { /* HTTP retry reports failures in Settings. */ })
  schedule()
}

const DEMO_SYNC_MESSAGE = 'Cloud sync is disabled while using demo data. Local saves and backups still work in this temporary profile; sign in from a normal launch to sync across devices.'

export function cloudSyncStatus(): CloudSyncStatus {
  if (process.env.BUDGET_TERMINAL_DEMO_DIR) {
    return { url: '', signedIn: false, encryptionAvailable: false, state: 'disconnected', pending: false, demo: true, message: DEMO_SYNC_MESSAGE }
  }
  return {
    url: activeDeploymentUrl(),
    customUrl: Boolean(customDeploymentUrl),
    defaultUrl: CLOUD_DEPLOYMENT_URL,
    signedIn: Boolean(session), encryptionAvailable,
    credentialCleanupRequired,
    authState: pendingSignIn ? 'signingIn' : authState, googleEmail: session?.googleEmail,
    accountProvider: session ? 'google' : undefined, signInProvider: pendingSignIn ? pendingProvider : undefined,
    revocation,
    state: authError ? 'error' : engine?.state ?? 'disconnected', pending: engine?.pending ?? false,
    signInPending: Boolean(pendingSignIn),
    localUpdatedAt: engine?.localUpdatedAt,
    cloudUpdatedAt: engine?.cloudUpdatedAt ?? engine?.checkpoint.cloudUpdatedAt,
    revision: engine?.cloudRevision ?? engine?.checkpoint.revision,
    lastSyncedAt: engine?.checkpoint.lastSyncedAt, message: message ?? engine?.message }
}

async function restoreSession() {
  authState = 'restoring'
  await checkEncryption().catch(() => { encryptionAvailable = false })
  try {
    try {
      const marker = signOutSchema.parse(JSON.parse(await readFile(signOutPath(), 'utf8')))
      revocation = marker.revocation
      credentialCleanupRequired = marker.cleanupRequired
      authState = credentialCleanupRequired ? 'storageError' : 'signedOut'
      authError = credentialCleanupRequired
      message = credentialCleanupRequired ? 'Saved credentials still need to be erased. Retry credential cleanup in Settings.' :
        revocation === 'unconfirmed' ? 'This device is signed out. Server revocation is unconfirmed.' : undefined
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new CredentialError('storageError', 'Saved sign-out status could not be read. Check app-data folder permissions. Credentials will not be restored until this is resolved.')
    }
    let bytes: Buffer
    try { bytes = await readFile(sessionPath()) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') { authState = encryptionAvailable ? 'signedOut' : 'keyringUnavailable'; return }
      throw new CredentialError('storageError', 'Saved credentials could not be read. Check app-data folder permissions, then retry saved sign-in.')
    }
    if (!encryptionAvailable) throw new CredentialError('keyringUnavailable', 'Unlock your credential keyring and retry saved sign-in. Your credentials are preserved.')
    let decrypted: Awaited<ReturnType<typeof safeStorage.decryptStringAsync>>
    try { decrypted = await safeStorage.decryptStringAsync(bytes) }
    catch (error) {
      if (isTemporaryKeyringError(error)) {
        encryptionAvailable = false
        throw new CredentialError('keyringUnavailable', 'Your credential keyring is temporarily unavailable. Unlock it and retry saved sign-in.')
      }
      throw new CredentialError('reauthRequired', 'Saved credentials could not be decrypted. Sign in again; local data is preserved.')
    }
    let decoded: z.infer<typeof sessionSchema> | { authVersion: unknown; url: string }
    try { decoded = JSON.parse(decrypted.result) }
    catch { throw new CredentialError('reauthRequired', 'Saved credentials are invalid. Sign in again; local data is preserved.') }
    if (urlSchema.parse(decoded.url) !== activeDeploymentUrl()) {
      throw new CredentialError('reauthRequired', 'This device was connected to a different cloud service. Sign in with Google to connect to the configured Convex deployment. Your local data is preserved.')
    }
    if (decoded.authVersion !== 2) {
      message = 'Cloud sync now uses Convex Auth v2 and Google sign-in. Sign in with Google to reconnect cloud sync. Local data is preserved.'
      authState = 'reauthRequired'
      return
    }
    const stored = sessionSchema.parse(decoded)
    stored.url = activeDeploymentUrl()
    if (stored.tokens.userId !== stored.userId) throw new Error('Saved identity mismatch')
    if (stored.provider !== 'google') { await retireGitHubSession(stored); return }
    if (decrypted.shouldReEncrypt) await saveSession(stored)
    if (!closed) { await attach(stored); authState = 'offline' }
  } catch (error) {
    credentialFailure(error instanceof CredentialError ? error : new CredentialError('reauthRequired', 'Saved credentials are invalid. Sign in again; local data is preserved.'))
  }
  if (authState === 'restoring') authState = encryptionAvailable ? 'signedOut' : 'keyringUnavailable'
}

export async function startCloudSync(): Promise<void> {
  if (process.env.BUDGET_TERMINAL_DEMO_DIR) return
  closed = false
  await withSavedDataLock(recoverSyncData)
  await withSavedDataLock(readLocalSyncData).catch(() => {
    authError = true
    message = 'Local sync timestamps could not be initialized. Local data is still available.'
  })
  // Saved-data changes still sync at once. While the app is idle the periodic check runs every
  // five minutes instead of every 15s, and resumes its normal pace with the next activity.
  stopTimer = idleAwareInterval(schedule, 15_000, 5 * 60_000)
  stopEvents = subscribeSavedDataChanged(() => { if (engine) engine.pending = true; schedule() })
  // Restoring the encrypted session is local; remote sync runs separately.
  await loadCustomDeploymentUrl()
  await enqueue(restoreSession)
}

export function cloudSyncCommand(input: CloudSyncCommand) {
  return enqueue(async () => {
    if (process.env.BUDGET_TERMINAL_DEMO_DIR) return failed(cloudSyncStatus(), DEMO_SYNC_MESSAGE, 'cloud sync')
    try {
      const command = commandSchema.parse(input)
      message = undefined
      authError = false
      if (command.type === 'setDeploymentUrl') {
        if (session || pendingSignIn) throw new Error('Disconnect sync before changing the Convex deployment URL.')
        await saveCustomDeploymentUrl(command.url)
        message = customDeploymentUrl
          ? `Using custom Convex deployment ${customDeploymentUrl}.`
          : 'Using the default Budget Terminal Convex deployment.'
      } else if (command.type === 'retryCredentialCleanup') {
        if (session || pendingSignIn) throw new Error('Disconnect first.')
        await eraseDisconnectedCredentials()
        if (!credentialCleanupRequired) { authState = 'signedOut'; message = 'Saved credentials were erased. This device remains signed out.' }
      } else if (command.type === 'retrySession') {
        if (pendingSignIn || credentialCleanupRequired) throw new Error('Finish the pending account action first.')
        if (session) await authenticatedClient(true)
        else await restoreSession()
      } else if (command.type === 'signInGoogle' || command.type === 'revokeOtherSessions') {
        const managingSessions = command.type === 'revokeOtherSessions'
        if (credentialCleanupRequired || pendingSignIn || !await checkEncryption() || (managingSessions ? !session : Boolean(session))) throw new Error('Sign-in unavailable')
        const provider: OAuthProvider = 'google'
        const label = OAUTH_PROVIDER_LABELS[provider]
        const refs = signInRefs[provider]
        const url = activeDeploymentUrl()
        const originalUserId = session?.userId
        const login = http(url)
        const flow = await beginOAuthSignIn(provider, url, {
          isConfigured: async () => {
            const config = await login.query(authConfigRef, {})
            if (config.authVersion !== 2 || config.accountControlsVersion !== 2) {
              throw new OAuthSetupError('Budget Terminal cloud sign-in is unavailable. Try again later or continue locally.')
            }
            if (!config.googleConfigured) {
              throw new OAuthSetupError(`${label} sign-in is not available on Budget Terminal cloud yet. Try again later or continue locally.`)
            }
            return true
          },
          startSignIn: args => managingSessions
            ? remote(connection => connection.mutation(refs.start, { ...args, purpose: 'revokeOthers' }))
            : login.mutation(refs.start, { ...args, purpose: 'signIn' }),
          completeSignIn: args => managingSessions ? remote(connection => connection.mutation(refs.complete, args)) : login.mutation(refs.complete, args),
          openExternal: url => shell.openExternal(url),
        })
        pendingSignIn = flow
        pendingProvider = provider
        if (closed) cancelPendingSignIn()
        message = `Complete ${label} sign-in in your browser. This request expires in 5 minutes.`
        const completion = flow.result.then(result => enqueue(async () => {
          if (pendingSignIn !== flow || closed) {
            if ('tokens' in result && !await cleanupIssuedSession(url, result.tokens)) {
              revocation = 'unconfirmed'
              message = 'An abandoned sign-in session could not be revoked. Reconnect and sign out other devices when online.'
            }
            return
          }
          if ('reason' in result) {
            pendingSignIn = undefined
            pendingProvider = undefined
            authError = result.reason !== 'cancelled'
            message = result.reason === 'expired' ? `${label} sign-in expired. Try again.` :
              result.reason === 'cancelled' ? undefined : result.reason === 'accountMismatch' ? `Use the same ${label} account to sign out other devices. Your current account is unchanged.` : `${label} sign-in failed. Try again or continue locally.`
            return
          }
          try {
            if (managingSessions && result.tokens.userId !== originalUserId) {
              await cleanupIssuedSession(url, result.tokens)
              authError = true
              message = `Use the same ${label} account to sign out other devices. Your current account is unchanged.`
              return
            }
            if (managingSessions && !result.authorization) throw new Error('Missing single-use authorization.')
            await connectTokens(url, result.tokens, provider)
            if (managingSessions) {
              await remote(connection => connection.mutation(revokeOthersRef, { authorization: result.authorization! }))
              revocation = 'complete'
              message = 'Other devices have been signed out. This device remains connected.'
            }
          }
          catch (error) {
            const cleaned = session?.tokens.refreshToken === result.tokens.refreshToken || await cleanupIssuedSession(url, result.tokens)
            if (error instanceof CredentialError) credentialFailure(error)
            else { authError = true; message = managingSessions ? `Could not confirm sign-out of other devices. Check your connection and retry ${label} verification.` : `${label} sign-in could not finish. Check your connection and try again. Local data is available.` }
            if (!cleaned) { revocation = 'unconfirmed'; message += ' Server cleanup of the unused session is unconfirmed.' }
          }
          finally { pendingSignIn = undefined; pendingProvider = undefined }
        })).catch(() => { authError = true; message = `${label} sign-in could not finish. Try again.` })
        activeSignIns.add(completion)
        void completion.finally(() => activeSignIns.delete(completion))
      } else if (command.type === 'cancelSignIn') {
        cancelPendingSignIn()
      } else if (command.type === 'disconnect') {
        await disconnectSession()
      } else {
        if (!engine) throw new Error('Sign in first.')
        await engine.sync(command.type === 'resolve' ? command.use : undefined)
      }
      const status = cloudSyncStatus()
      return status.state === 'error' ? failed(status, status.message ?? 'Sync failed.', 'cloud sync') : ok(status, 'cloud sync')
    } catch (error) {
      if (error instanceof CredentialError) credentialFailure(error)
      if (error instanceof ConvexError && error.data && typeof error.data === 'object' && !Array.isArray(error.data) && error.data.code === 'AUTH_RATE_LIMITED') {
        message = 'Too many sign-in requests. Wait a few minutes and retry.'
      }
      if (error instanceof OAuthSetupError) {
        authError = true
        message = error.message
        return failed(cloudSyncStatus(), message, 'cloud sync')
      }
      return failed(cloudSyncStatus(), message ?? 'Could not complete the sync command. Check your connection and OS credential keyring, then try again. Local saves remain available.', 'cloud sync')
    }
  })
}

export async function closeCloudSync(): Promise<void> {
  closed = true
  cancelPendingSignIn()
  stopTimer?.()
  stopTimer = undefined
  stopEvents?.()
  await subscription?.close()
  subscription = undefined
  await busy
  cancelPendingSignIn()
  await Promise.allSettled([...activeSignIns])
  await busy
}
