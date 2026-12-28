#!/usr/bin/env node
// Builds the desktop app with BUDGET_TERMINAL_BUILD_COMMIT embedded, then runs
// electron-builder for the current platform (or --win / --linux / --mac).
// Artifacts: Budget-Terminal-Setup.exe (NSIS), Budget-Terminal.AppImage, Budget-Terminal.dmg.
// See docs/updates.md and docs/packaging.md.
'use strict'

const { execFileSync, spawnSync } = require('node:child_process')
const { existsSync, mkdirSync, readdirSync } = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const desktop = path.join(root, 'apps', 'desktop')
const releaseDir = path.join(desktop, 'release')
const COMMIT = /^[a-f0-9]{40}$/

function fail(message) {
  console.error(message)
  process.exit(1)
}

function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}

function resolveCommit() {
  const fromEnv = (process.env.BUDGET_TERMINAL_BUILD_COMMIT || '').trim()
  if (fromEnv) {
    if (!COMMIT.test(fromEnv)) fail(`BUDGET_TERMINAL_BUILD_COMMIT must be a 40-character lowercase hex sha (got ${fromEnv}).`)
    return fromEnv
  }
  const head = gitHead()
  if (!COMMIT.test(head)) fail('Could not resolve HEAD; set BUDGET_TERMINAL_BUILD_COMMIT to the commit being packaged.')
  return head
}

function macArchFlag() {
  return process.arch === 'arm64' ? '--arm64' : '--x64'
}

function parseTargets(argv) {
  const wantWin = argv.includes('--win') || argv.includes('--windows')
  const wantLinux = argv.includes('--linux')
  const wantMac = argv.includes('--mac') || argv.includes('--macos') || argv.includes('--darwin')
  const selected = [wantWin, wantLinux, wantMac].filter(Boolean).length
  if (selected > 1) fail('Pass only one of --win, --linux, or --mac (CI builds each platform separately).')
  if (wantWin) return { label: 'win32', args: ['--win', 'nsis', '--x64'] }
  if (wantLinux) return { label: 'linux', args: ['--linux', 'AppImage', '--x64'] }
  if (wantMac) {
    if (process.platform !== 'darwin') fail('macOS DMG packaging requires a Mac host (electron-builder cannot build a DMG on Linux/Windows).')
    return { label: 'darwin', args: ['--mac', 'dmg', macArchFlag()] }
  }
  if (process.platform === 'win32') return { label: 'win32', args: ['--win', 'nsis', '--x64'] }
  if (process.platform === 'linux') return { label: 'linux', args: ['--linux', 'AppImage', '--x64'] }
  if (process.platform === 'darwin') return { label: 'darwin', args: ['--mac', 'dmg', macArchFlag()] }
  fail(`Packaging on ${process.platform} is not configured. Use Windows for NSIS, Linux for AppImage, or macOS for DMG.`)
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd || root,
    env: options.env || process.env,
    stdio: 'inherit',
    // Only the npm shim needs a shell. Through one, an unquoted C:\Program Files\nodejs path splits at the space.
    shell: process.platform === 'win32' && command === 'npm',
    windowsHide: true,
  })
  if (result.status !== 0) process.exit(result.status || 1)
}

function expectedArtifact(label) {
  if (label === 'win32') return 'Budget-Terminal-Setup.exe'
  if (label === 'darwin') return 'Budget-Terminal.dmg'
  return 'Budget-Terminal.AppImage'
}

function main() {
  const commit = resolveCommit()
  const target = parseTargets(process.argv.slice(2))
  const env = {
    ...process.env,
    BUDGET_TERMINAL_BUILD_COMMIT: commit,
    // Local/CI packages are unsigned; keep discovery off so missing certs do not fail the build.
    CSC_IDENTITY_AUTO_DISCOVERY: process.env.CSC_IDENTITY_AUTO_DISCOVERY || 'false',
  }

  console.log(`[package] commit ${commit}`)
  console.log(`[package] building desktop bundles`)
  run('npm', ['run', 'build', '--workspace', 'budget-terminal-desktop'], { env })

  mkdirSync(releaseDir, { recursive: true })
  const electronBuilder = path.join(root, 'node_modules', 'electron-builder', 'cli.js')
  if (!existsSync(electronBuilder)) {
    fail('electron-builder is not installed. Run npm install from the repository root.')
  }

  // Always pass --publish never so a git tag in CI does not trigger electron-builder's
  // implicit GitHub publish (the workflow uploads artifacts itself).
  // electron-builder cannot find the electron package npm hoists to the repository root, and a
  // hand-written version goes stale, so pass the installed one.
  const electronVersion = require('electron/package.json').version
  console.log(`[package] electron-builder ${target.args.join(' ')} --publish never (Electron ${electronVersion})`)
  run(process.execPath, [electronBuilder, ...target.args, '--config', 'electron-builder.yml', `--config.electronVersion=${electronVersion}`, '--publish', 'never'], {
    cwd: desktop,
    env,
  })

  const name = expectedArtifact(target.label)
  const built = path.join(releaseDir, name)
  if (!existsSync(built)) {
    const listing = existsSync(releaseDir) ? readdirSync(releaseDir).join(', ') : '(missing release dir)'
    fail(`Expected ${name} in apps/desktop/release/. Found: ${listing}`)
  }
  console.log(`[package] wrote ${path.relative(root, built)}`)
}

main()
