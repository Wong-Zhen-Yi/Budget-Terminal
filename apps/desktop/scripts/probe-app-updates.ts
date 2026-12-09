// Offline checks for in-app updates: the packaged-build channel (manifest, ancestry, verified download,
// install plan) and the status wording Settings shows for both channels. The source channel's Git steps and
// launch-time updates are covered by scripts/probe-launcher.cjs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  UPDATE_ACTION_HELD, UPDATE_ACTION_INSTALL, UPDATE_ACTION_RESTART, UPDATE_ACTION_UNAVAILABLE,
  describePackagedCheck, describePackagedFailure, describeSourceCheck, packagedReady,
  shouldPromptForUpdate, showUpdateStatusMessage, updateChoiceButtons,
} from '../electron/shared/appUpdate.js'
import {
  MANIFEST_URL, checkPackagedUpdate, downloadPackagedUpdate, installPlan, parseManifest, PackagedUpdateError,
  type Fetcher, type PackageAsset,
} from '../electron/services/packagedUpdates.js'
import { BUILD_COMMIT } from '../electron/buildInfo.js'

const ours = 'a'.repeat(40)
const theirs = 'b'.repeat(40)
const payload = Buffer.from('fixture installer bytes')
const sha256 = createHash('sha256').update(payload).digest('hex')
const asset: PackageAsset = { name: 'Budget-Terminal-Setup.exe', kind: 'nsis', sha256, size: payload.length }
const previous = 'c'.repeat(40)
const manifest = {
  schema: 1, commit: theirs, publishedAt: '2026-12-01T00:00:00Z', channel: 'latest', previousCommit: previous,
  assets: {
    'win32-x64': asset,
    'linux-x64': { name: 'Budget-Terminal.AppImage', kind: 'appimage', sha256, size: payload.length },
    // Future platforms / unknown kinds must not break clients that only install known packages.
    'darwin-arm64': { name: 'Budget-Terminal.dmg', kind: 'dmg', sha256, size: payload.length },
  },
}

function fixtureFetch(routes: Record<string, () => Response>, requests: string[] = []): Fetcher {
  return async url => {
    requests.push(url)
    const route = Object.entries(routes).find(([prefix]) => url.startsWith(prefix))
    if (!route) return new Response('missing', { status: 404 })
    return route[1]()
  }
}
const json = (value: unknown) => () => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
const compare = (status: string) => ({ 'https://api.github.com/repos/': json({ status }) })

// Probes run under tsx without the electron-vite define, so the build commit is unknown.
assert.equal(BUILD_COMMIT, null)

// Manifest validation rejects anything that could point outside the release or skip verification.
const parsed = parseManifest(manifest)
assert.deepEqual(parsed.assets['win32-x64'], asset)
assert.equal(parsed.channel, 'latest')
assert.equal(parsed.previousCommit, previous)
assert.equal(parsed.assets['darwin-arm64'], undefined, 'Unknown package kinds are skipped so new platforms can ship later')
assert.deepEqual(parseManifest({ ...manifest, extraPublisherField: { ok: true } }).commit, theirs, 'Unknown top-level fields are ignored')
for (const broken of [
  null, { ...manifest, schema: 2 }, { ...manifest, schema: 0 }, { ...manifest, commit: 'main' }, { ...manifest, publishedAt: 'soon' },
  { ...manifest, assets: { 'win32-x64': { ...asset, name: '../evil.exe' } } },
  { ...manifest, assets: { 'win32-x64': { ...asset, sha256: 'abc' } } },
  { ...manifest, assets: { 'win32-x64': { ...asset, size: 0 } } },
  { ...manifest, assets: { 'linux-x64': asset } }, // an installer published for the wrong platform
  { ...manifest, assets: { 'darwin-arm64': { name: 'Budget-Terminal.dmg', kind: 'dmg', sha256, size: payload.length } } }, // only unknown kinds
]) assert.throws(() => parseManifest(broken), PackagedUpdateError, JSON.stringify(broken))
console.log('PASS: update manifests must name a commit, platform-matched packages, safe file names, sizes and SHA-256 checksums.')

// Checks compare the embedded commit with the published one and never offer an older or unrelated build.
const check = (currentCommit: string | null, routes: Record<string, () => Response>, platform: NodeJS.Platform = 'win32', arch = 'x64') =>
  checkPackagedUpdate({ currentCommit, platform, arch, fetcher: fixtureFetch({ [MANIFEST_URL]: json(manifest), ...routes }) })
assert.deepEqual(await check(theirs, {}), { status: 'current', commit: theirs })
assert.deepEqual(await check(ours, compare('ahead')), { status: 'available', commit: theirs, asset, previousCommit: previous })
assert.deepEqual(await check(ours, compare('behind')), { status: 'ahead', commit: theirs })
assert.deepEqual(await check(ours, compare('diverged')), { status: 'diverged', commit: theirs })
assert.deepEqual(await check(ours, compare('identical')), { status: 'current', commit: theirs })
assert.deepEqual(await check(null, {}), { status: 'available', commit: theirs, asset, previousCommit: previous }, 'A build without a known commit takes the published one')
assert.deepEqual(await check(ours, compare('ahead'), 'darwin', 'arm64'), { status: 'unsupported', commit: theirs })
await assert.rejects(checkPackagedUpdate({ currentCommit: ours, fetcher: fixtureFetch({}) }), /No Budget Terminal build has been published/)
await assert.rejects(checkPackagedUpdate({ currentCommit: ours, fetcher: async () => { throw new Error('offline') } }), /Could not reach/)
await assert.rejects(checkPackagedUpdate({ currentCommit: ours, fetcher: fixtureFetch({ [MANIFEST_URL]: () => new Response('nope', { status: 500 }) }) }), /HTTP 500/)
await assert.rejects(check(ours, {}), /could not compare/)
await assert.rejects(check(ours, { 'https://api.github.com/repos/': () => new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } }) }), /rate limit/)
await assert.rejects(check(ours, { 'https://api.github.com/repos/': () => new Response('Secondary rate limit', { status: 403 }) }), /rate limit/)
await assert.rejects(check(ours, { 'https://api.github.com/repos/': () => new Response('Forbidden', { status: 403 }) }), /denied.*403/)

const cacheDirectory = mkdtempSync(join(tmpdir(), 'budget-packaged-cache-'))
try {
  const available = await checkPackagedUpdate({
    currentCommit: ours, cacheDirectory,
    fetcher: fixtureFetch({ [MANIFEST_URL]: json(manifest), ...compare('ahead') }),
  })
  assert.equal(available.status, 'available')
  const cached = await checkPackagedUpdate({
    currentCommit: ours, cacheDirectory,
    fetcher: async () => { throw new Error('offline') },
  })
  assert.equal(cached.status, 'available')
  assert.equal(cached.fromCache, true, 'Offline reuse is marked so Settings can say the check was cached')
  assert.equal(cached.commit, available.commit)
  assert.match(describePackagedCheck({ status: 'current', commit: theirs, fromCache: true }).message, /last successful check/)
  await assert.rejects(checkPackagedUpdate({
    currentCommit: theirs, cacheDirectory,
    fetcher: async () => { throw new Error('offline') },
  }), /Could not reach/, 'A cached check for another build commit is not reused')
} finally {
  rmSync(cacheDirectory, { recursive: true, force: true })
}
console.log('PASS: packaged builds offer only published commits that are ahead of their own, with a package for their platform.')

// Downloads are verified before they are kept. The previous published commit can be retained for recovery.
const directory = mkdtempSync(join(tmpdir(), 'budget-packaged-update-'))
try {
  const stale = join(directory, 'e'.repeat(40))
  const prior = join(directory, previous)
  mkdirSync(stale)
  mkdirSync(prior)
  writeFileSync(join(stale, 'old.exe'), 'old')
  writeFileSync(join(prior, 'prior.exe'), 'prior')
  const requests: string[] = []
  const download = (body: Buffer) => downloadPackagedUpdate({
    commit: theirs, asset, directory, retainCommits: [previous],
    fetcher: fixtureFetch({ 'https://github.com/': () => new Response(new Uint8Array(body)) }, requests),
  })
  const file = await download(payload)
  assert.equal(file, join(directory, theirs, asset.name))
  assert.deepEqual(readFileSync(file), payload)
  assert(!existsSync(stale), 'Packages for unrelated older commits are removed')
  assert(existsSync(prior), 'The previous published package folder is retained for recovery')
  assert(requests[0].endsWith(`/releases/download/latest-build/${asset.name}`))
  assert.equal(await download(Buffer.from('ignored')), file, 'A verified package is reused without downloading again')
  assert.equal(requests.length, 1)
  const newer = 'd'.repeat(40)
  await assert.rejects(downloadPackagedUpdate({ commit: newer, asset, directory, fetcher: fixtureFetch({}) }), /HTTP 404/)
  assert.deepEqual(readFileSync(file), payload, 'A failed replacement download leaves the verified installer on disk')
  rmSync(file)
  await assert.rejects(download(Buffer.from('tampered installer bytes!')), /larger than published|checksum/)
  await assert.rejects(download(Buffer.from('x'.repeat(payload.length))), /checksum/)
  assert.deepEqual(readdirSync(join(directory, theirs)), [], 'A package that fails verification is never kept')
  await assert.rejects(downloadPackagedUpdate({ commit: theirs, asset, directory, fetcher: fixtureFetch({}) }), /HTTP 404/)
  await assert.rejects(downloadPackagedUpdate({ commit: '../x', asset, directory, fetcher: fixtureFetch({}) }), /invalid/)
} finally {
  rmSync(directory, { recursive: true, force: true })
}
console.log('PASS: packaged updates download into their commit folder, are verified by size and SHA-256, and are discarded when they do not match.')

// Each platform installs its own package kind.
assert.deepEqual(installPlan({ kind: 'nsis', file: 'C:\\u\\setup.exe', platform: 'win32' }), { type: 'run', command: 'C:\\u\\setup.exe', args: ['/S', '--updated', '--force-run'] })
assert.deepEqual(installPlan({ kind: 'appimage', file: '/u/new.AppImage', platform: 'linux', appImage: '/apps/Budget.AppImage' }), { type: 'replace', from: '/u/new.AppImage', to: '/apps/Budget.AppImage' })
assert.throws(() => installPlan({ kind: 'appimage', file: '/u/new.AppImage', platform: 'linux' }), /not running from an AppImage/)
assert.throws(() => installPlan({ kind: 'nsis', file: '/u/setup.exe', platform: 'linux' }), /another operating system/)
console.log('PASS: Windows runs the silent installer and Linux replaces the running AppImage.')

// Status wording for Settings.
const current = describeSourceCheck({ status: 'current', revision: theirs }, { canRestart: true })
assert.equal(current.state, 'current')
assert.match(current.message, /up to date \(bbbbbbb\)/, 'Up-to-date status names the published commit so users can identify the build')
assert.match(describePackagedCheck({ status: 'current', commit: theirs }).message, /up to date \(bbbbbbb\)/)
const ahead = describeSourceCheck({ status: 'ahead', revision: theirs }, { canRestart: true })
assert.equal(ahead.state, 'ahead')
assert.match(ahead.message, /unpublished commits beyond bbbbbbb/)
const available = describeSourceCheck({ status: 'available', revision: theirs }, { canRestart: true })
assert.deepEqual([available.state, available.canRestart, available.latestCommit], ['available', true, theirs])
assert.match(available.message, /bbbbbbb.*Restart/)
assert.equal(describeSourceCheck({ status: 'available', revision: theirs }, { canRestart: false }).canRestart, false)
const held = describeSourceCheck({ status: 'available', revision: theirs }, { canRestart: true, failedCommit: theirs })
assert.deepEqual([held.state, held.canRestart], ['held', false], 'A commit that failed to build is not offered again')
assert.equal(describeSourceCheck({ status: 'available', revision: theirs }, { canRestart: true, failedCommit: ours }).state, 'available', 'A newer commit is offered after a failed one')
assert.equal(describePackagedCheck({ status: 'available', commit: theirs }).state, 'downloading')
const unsupported = describePackagedCheck({ status: 'unsupported', commit: theirs })
assert.equal(unsupported.state, 'held')
assert.match(unsupported.message, /A later build can add one/)
assert.match(describePackagedCheck({ status: 'ahead', commit: theirs }).message, /newer than published bbbbbbb/)
assert.deepEqual([packagedReady(theirs).state, packagedReady(theirs).canRestart], ['ready', true])
const offlineMessage = 'Could not reach the Budget Terminal update source.'
assert.equal(describePackagedFailure(offlineMessage).canRestart, false)
const stagedOffline = describePackagedFailure(offlineMessage, theirs)
assert.deepEqual([stagedOffline.state, stagedOffline.canRestart, stagedOffline.latestCommit], ['ready', true, theirs])
assert(stagedOffline.message.includes(offlineMessage), 'A failed check keeps the verified package ready and explains the failure')
console.log('PASS: Settings shows Restart to update only for an installable update, and holds a commit that failed to build.')

assert.deepEqual(updateChoiceButtons(true), [UPDATE_ACTION_RESTART, 'Later'])
assert.deepEqual(updateChoiceButtons(false), [UPDATE_ACTION_INSTALL, 'Later'])
assert.equal(UPDATE_ACTION_RESTART, 'Restart to update')
assert.equal(UPDATE_ACTION_HELD, 'Update held')
assert.equal(UPDATE_ACTION_UNAVAILABLE, 'Updates unavailable')
assert.equal(showUpdateStatusMessage('failed'), true)
assert.equal(showUpdateStatusMessage('held'), true)
assert.equal(showUpdateStatusMessage('idle'), false)
console.log('PASS: Settings and the update dialog share Restart to update / Install update.')

assert.equal(shouldPromptForUpdate({ state: 'ready', latestCommit: theirs }, null), true)
assert.equal(shouldPromptForUpdate({ state: 'available', latestCommit: theirs }, null), true)
assert.equal(shouldPromptForUpdate({ state: 'ready', latestCommit: theirs }, theirs), false, 'Later must not re-prompt the same commit')
assert.equal(shouldPromptForUpdate({ state: 'ready', latestCommit: ours }, theirs), true, 'A newer commit prompts again')
assert.equal(shouldPromptForUpdate({ state: 'downloading', latestCommit: theirs }, null), false)
assert.equal(shouldPromptForUpdate({ state: 'current', latestCommit: theirs }, null), false)
assert.equal(shouldPromptForUpdate({ state: 'held', latestCommit: theirs }, null), false)
assert.equal(shouldPromptForUpdate({ state: 'available', latestCommit: null }, null), false)
console.log('PASS: background checks prompt once per published commit when an update is ready to install.')
