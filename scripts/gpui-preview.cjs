const { spawnSync, spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const project = path.resolve(__dirname, '..')

function stampInputs(root) {
  const hash = createHash('sha256')
  const files = [
    'apps/gpui/Cargo.toml',
    'apps/gpui/Cargo.lock',
    'package-lock.json',
    'apps/desktop/electron/shared/dictionaryCatalog.json',
    'scripts/gpui-preview.cjs',
  ]
  function collect(relative) {
    for (const item of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const name = path.join(relative, item.name).split(path.sep).join('/')
      if (item.isDirectory()) collect(name)
      else files.push(name)
    }
  }
  collect('apps/gpui/src')
  collect('apps/gpui/helper')
  hash.update(JSON.stringify([process.platform, process.arch, ...[
    'CARGO', 'CARGO_HOME', 'CARGO_BUILD_TARGET', 'RUSTUP_TOOLCHAIN', 'RUSTUP_HOME',
    'RUSTC', 'RUSTC_WRAPPER', 'RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS', 'CC', 'CXX',
  ].map(name => process.env[name] ?? '')]))
  for (const file of files.sort()) {
    hash.update(file + '\0')
    hash.update(createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest())
  }
  return hash.digest('hex')
}

function executableStamp(file, inputs) {
  const stat = fs.statSync(file, { bigint: true })
  if (!stat.isFile()) throw new Error('The GPUI executable is missing.')
  return [inputs, stat.size, stat.mtimeNs, stat.ctimeNs].join(' ')
}

function prepareGpui({ root = project, run = spawnSync } = {}) {
  const app = path.join(root, 'apps', 'gpui')
  const output = path.join(app, 'target', 'launcher')
  const target = {
    linux: { x64: 'x86_64-unknown-linux-gnu', arm64: 'aarch64-unknown-linux-gnu' },
    darwin: { x64: 'x86_64-apple-darwin', arm64: 'aarch64-apple-darwin' },
    win32: { x64: 'x86_64-pc-windows-msvc', arm64: 'aarch64-pc-windows-msvc' },
  }[process.platform]?.[process.arch]
  if (!target) throw new Error('The GPUI preview requires 64-bit Linux, Windows or macOS.')
  const executable = path.join(output, target, 'debug', 'budget-terminal-gpui' + (process.platform === 'win32' ? '.exe' : ''))
  const fingerprint = path.join(output, target, 'source.sha256')
  const inputs = stampInputs(root)
  try {
    if (fs.readFileSync(fingerprint, 'utf8') === executableStamp(executable, inputs)) return executable
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  fs.rmSync(fingerprint, { force: true })
  const managedCargo = path.join(process.env.CARGO_HOME || path.join(os.homedir(), '.cargo'), 'bin',
    process.platform === 'win32' ? 'cargo.exe' : 'cargo')
  const cargo = process.env.CARGO || (fs.existsSync(managedCargo) ? managedCargo : 'cargo')
  console.log('Building the Budget Terminal GPUI preview…')
  const build = run(cargo, ['build', '--locked', '--manifest-path', path.join(app, 'Cargo.toml'),
    '--target-dir', output, '--target', target], { cwd: app, stdio: 'inherit' })
  if (build.error?.code === 'ENOENT') throw new Error('Install the Rust toolchain and Cargo to build the GPUI preview.')
  if (build.error || build.status !== 0) throw new Error('The GPUI build failed.')
  const checkedStamp = executableStamp(executable, inputs)
  const verification = run(executable, ['--version'], { cwd: app, encoding: 'utf8' })
  if (verification.error || verification.status !== 0 || !/^budget-terminal-gpui \S+\s*$/.test(verification.stdout)) {
    throw new Error('The GPUI executable failed its launch check.')
  }
  if (stampInputs(root) !== inputs) throw new Error('GPUI sources changed during the build. Start the launcher again.')
  if (executableStamp(executable, inputs) !== checkedStamp) throw new Error('The GPUI executable changed during verification. Start the launcher again.')
  const temporary = fingerprint + '.' + randomUUID()
  try {
    fs.writeFileSync(temporary, checkedStamp, { flag: 'wx' })
    fs.renameSync(temporary, fingerprint)
  } finally {
    fs.rmSync(temporary, { force: true })
  }
  return executable
}

async function launchGpui({ detach }) {
  const executable = prepareGpui()
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [], {
      detached: detach,
      env: { ...process.env, BUDGET_TERMINAL_GPUI_NODE: process.execPath },
      stdio: detach ? 'ignore' : 'inherit',
    })
    child.once('error', reject)
    if (detach) {
      child.once('spawn', () => { child.unref(); resolve(0) })
    } else {
      child.once('exit', status => resolve(status ?? 1))
    }
  })
}

module.exports = { prepareGpui, launchGpui }
