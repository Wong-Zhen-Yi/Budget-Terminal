#!/usr/bin/env node
/**
 * Add the per-change note to both double-click launchers (the repository rule in AGENTS.md).
 *
 *   npm run launcher-note -- "The shared build rebuilds IPO around the year's class."
 *
 * Writes the same sentence, newest first, under the first line of
 *   launchers/windows/Launch Budget Terminal.cmd  as  rem <note>   (CRLF, cmd metacharacters escaped)
 *   launchers/linux/Launch Budget Terminal.sh     as  # <note>     (LF)
 * Launch logic is untouched. Running it twice with the same note changes nothing.
 */
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const note = process.argv.slice(2).join(' ').trim()
if (!note || /[\r\n]/.test(note)) {
  console.error('Usage: npm run launcher-note -- "The shared build <what changed, one sentence>."')
  process.exit(2)
}

const repo = join(__dirname, '..')
const targets = [
  { file: join(repo, 'launchers/windows/Launch Budget Terminal.cmd'), line: `rem ${note.replace(/[\^&|<>]/g, '^$&').replace(/%/g, '%%')}` },
  { file: join(repo, 'launchers/linux/Launch Budget Terminal.sh'), line: `# ${note}` },
]
for (const { file, line } of targets) {
  const text = readFileSync(file, 'utf8')
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(eol)
  if (lines.includes(line)) { console.log(`unchanged  ${file}`); continue }
  lines.splice(1, 0, line)
  writeFileSync(file, lines.join(eol))
  console.log(`added      ${file}`)
}
