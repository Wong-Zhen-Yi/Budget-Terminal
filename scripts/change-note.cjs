#!/usr/bin/env node
/**
 * Record what a change does, in one sentence (the repository rule in AGENTS.md).
 *
 *   npm run change-note -- "IPO page groups listings by the year's class."
 *
 * Each note is its own file, docs/changes/<date>-<slug>.md, so two branches never edit the
 * same line. Running it twice with the same note on the same day changes nothing.
 */
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const directory = join(__dirname, '..', 'docs', 'changes')

function changeNoteFile(note, now = new Date()) {
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-')
  const words = note.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  // Cut on a word end; the date prefix and length keep paths well inside Windows limits.
  const slug = words.length <= 60 ? words : words.slice(0, 61).replace(/-[^-]*$/, '')
  return `${date}-${slug || 'change'}.md`
}

if (require.main === module) {
  const note = process.argv.slice(2).join(' ').trim()
  if (!note || /[\r\n]/.test(note)) {
    console.error('Usage: npm run change-note -- "<what changed, one sentence>."')
    process.exit(2)
  }
  mkdirSync(directory, { recursive: true })
  const contents = `${note}\n`
  const base = join(directory, changeNoteFile(note)).replace(/\.md$/, '')
  let file = `${base}.md`
  for (let copy = 2; existsSync(file) && readFileSync(file, 'utf8').trim() !== note; copy++) file = `${base}-${copy}.md`
  const unchanged = existsSync(file)
  if (!unchanged) writeFileSync(file, contents)
  console.log(`${unchanged ? 'unchanged' : 'added'}  ${file}`)
}

module.exports = { changeNoteFile }
