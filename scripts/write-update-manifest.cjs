#!/usr/bin/env node
// Writes budget-terminal-update.json for the rolling latest-build release.
// Usage:
//   node scripts/write-update-manifest.cjs \
//     --commit <40-hex> \
//     --win path/to/Budget-Terminal-Setup.exe \
//     --linux path/to/Budget-Terminal.AppImage \
//     --out path/to/budget-terminal-update.json
'use strict'

const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync, statSync } = require('node:fs')
const path = require('node:path')

const COMMIT = /^[a-f0-9]{40}$/
const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

function fail(message) {
  console.error(message)
  process.exit(1)
}

function argValue(argv, name) {
  const index = argv.indexOf(name)
  if (index === -1 || index === argv.length - 1) return null
  return argv[index + 1]
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function asset(file, kind) {
  const name = path.basename(file)
  if (!ASSET_NAME.test(name)) fail(`Asset name is invalid for the update manifest: ${name}`)
  const size = statSync(file).size
  if (!Number.isSafeInteger(size) || size <= 0) fail(`Asset size is invalid: ${file}`)
  return { name, kind, sha256: sha256File(file), size }
}

function main() {
  const argv = process.argv.slice(2)
  const commit = (argValue(argv, '--commit') || process.env.BUDGET_TERMINAL_BUILD_COMMIT || '').trim()
  const win = argValue(argv, '--win')
  const linux = argValue(argv, '--linux')
  const out = argValue(argv, '--out') || 'budget-terminal-update.json'
  const publishedAt = argValue(argv, '--published-at') || new Date().toISOString()

  if (!COMMIT.test(commit)) fail('--commit must be a 40-character lowercase hex sha.')
  if (!win || !linux) fail('Both --win and --linux package paths are required.')
  if (Number.isNaN(Date.parse(publishedAt))) fail('--published-at must be an ISO timestamp.')

  const manifest = {
    schema: 1,
    commit,
    publishedAt,
    assets: {
      'win32-x64': asset(win, 'nsis'),
      'linux-x64': asset(linux, 'appimage'),
    },
  }

  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`Wrote ${out} for commit ${commit}`)
}

main()
