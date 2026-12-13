import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
export const DESKTOP_ROOT = resolve(import.meta.dirname, '../..')

export interface ElectronUiProbeOptions {
  prefix: string
  label: string
  rendererCode: string
  width?: number
  height?: number
  useContentSize?: boolean
  timeoutMs?: number
  /** Custom JS executed inside `app.whenReady()` after `win.loadFile(...)`. Has `win`, `fs`, `root`, `scratch`. */
  afterLoad?: string
  /** Optional platform override for `window.api.platform` (defaults to `"win32"`). */
  platform?: string
}

export async function runElectronUiProbe(options: ElectronUiProbeOptions): Promise<string> {
  const scratch = await mkdtemp(join(tmpdir(), options.prefix))
  try {
    const assets = join(DESKTOP_ROOT, 'out/renderer/assets')
    const css = (await readdir(assets)).find(name => name.endsWith('.css'))
    assert(css, 'Run npm run build first')
    await writeFile(join(scratch, 'theme.css'), await readFile(join(assets, css)))
    const bundle = await build({
      stdin: { resolveDir: DESKTOP_ROOT, loader: 'tsx', contents: options.rendererCode },
      bundle: true,
      jsx: 'automatic',
      write: false,
      format: 'iife',
      loader: { '.css': 'empty' },
      alias: { '@': join(DESKTOP_ROOT, 'src'), '@shared': join(DESKTOP_ROOT, 'electron/shared') },
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    const js = bundle.outputFiles.find(file => file.path.endsWith('.js'))?.text ?? bundle.outputFiles[0].text
    await writeFile(join(scratch, 'renderer.js'), js)
    await writeFile(
      join(scratch, 'index.html'),
      `<!doctype html><html><head><link rel="stylesheet" href="theme.css"></head><body><div id="root" style="height:100vh;display:flex"></div><script>window.api = { platform: ${JSON.stringify(options.platform ?? 'win32')} };</script><script src="renderer.js"></script></body></html>`,
    )
    const afterLoad = options.afterLoad ?? `console.log(await win.webContents.executeJavaScript('window.runProbe()'))`
    await writeFile(join(scratch, 'main.cjs'), `
      const { app, BrowserWindow } = require('electron')
      const fs = require('node:fs')
      const path = require('node:path')
      const root = ${JSON.stringify(DESKTOP_ROOT)}
      const scratch = ${JSON.stringify(scratch)}
      app.setPath('userData', path.join(scratch, 'userData'))
      app.whenReady().then(async () => {
        const win = new BrowserWindow({
          show: false,
          useContentSize: ${Boolean(options.useContentSize)},
          width: ${options.width ?? 1400},
          height: ${options.height ?? 900},
          webPreferences: { backgroundThrottling: false },
        })
        try {
          await win.loadFile(path.join(scratch, 'index.html'))
          ${afterLoad}
          app.exit(0)
        } catch (error) { console.error(error); app.exit(1) }
      })
    `)
    const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: scratch, LOCALAPPDATA: scratch, BUDGET_TERMINAL_DATA_DIR: scratch }
    delete env.ELECTRON_RUN_AS_NODE
    const { code, output } = await new Promise<{ code: number | null; output: string }>((resolveRun, reject) => {
      const child = spawn(require('electron') as string, [join(scratch, 'main.cjs')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let output = ''
      child.stdout.on('data', data => { output += data })
      child.stderr.on('data', data => { output += data })
      const timer = setTimeout(() => { child.kill(); reject(new Error(`${options.label} timed out`)) }, options.timeoutMs ?? 45_000)
      child.once('error', error => { clearTimeout(timer); reject(error) })
      child.once('close', code => { clearTimeout(timer); resolveRun({ code, output }) })
    })
    assert.equal(code, 0, output)
    console.log(output.trim())
    return output
  } finally {
    const location = relative(tmpdir(), scratch)
    assert(location && !location.startsWith('..') && resolve(tmpdir(), location) === scratch)
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
