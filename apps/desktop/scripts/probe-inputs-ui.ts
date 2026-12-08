import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
const directory = await mkdtemp(join(tmpdir(), 'budget-input-'))
const require = createRequire(import.meta.url)
try {
  await build({ stdin: { resolveDir: resolve(import.meta.dirname, '..'), loader: 'tsx', contents: `
    import React, { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { Modal } from './src/components/ui/Modal'
    import { NumberInput } from './src/components/ui/NumberInput'
    import { TextInput } from './src/components/ui/TextInput'
    window.commits = []
    function Fixture() {
      const [modal, setModal] = useState<'none' | 'plain' | 'autofocus'>('none')
      return <>
        <NumberInput value={100} onCommit={v => window.commits.push(v)} />
        <TextInput value="Original" onCommit={v => window.commits.push(v)} />
        <TextInput wrap value="Original" onCommit={v => window.commits.push(v)} />
        <button id="blur-target">Blur</button>
        <button id="open-plain" onClick={() => setModal('plain')}>Open Plain</button>
        <button id="open-autofocus" onClick={() => setModal('autofocus')}>Open AutoFocus</button>
        {modal === 'plain' ? (
          <Modal title="Plain Modal" onClose={() => setModal('none')} footer={<button id="modal-save">Save</button>}>
            <button id="modal-body">Action</button>
          </Modal>
        ) : null}
        {modal === 'autofocus' ? (
          <Modal title="AutoFocus Modal" onClose={() => setModal('none')}>
            <input id="modal-input" autoFocus />
          </Modal>
        ) : null}
      </>
    }
    createRoot(document.getElementById('root')).render(<Fixture />)
  ` }, bundle: true, platform: 'browser', format: 'iife', outfile: join(directory, 'renderer.js') })
  await writeFile(join(directory, 'index.html'), '<div id="root"></div><script src="renderer.js"></script>')
  await writeFile(join(directory, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron')
    const assert = require('node:assert/strict')
    app.whenReady().then(async () => {
      const win = new BrowserWindow({ show: true, webPreferences: { backgroundThrottling: false } })
      const pause = () => new Promise(r => setTimeout(r, 100))
      const sendKey = async (keyCode, modifiers = []) => {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
        await pause()
      }
      try {
        await win.loadFile(${JSON.stringify(join(directory, 'index.html'))})
        win.show(); win.focus(); await pause()
        for (let index = 0; index < 3; index++) {
          for (const mode of ['Escape', 'Enter', 'blur']) {
            await win.webContents.executeJavaScript(\`window.commits=[];var el=document.querySelectorAll('input,textarea')[\${index}];el.focus()\`)
            await pause()
            assert(await win.webContents.executeJavaScript('document.activeElement === el'), 'Fixture must have focus')
            await win.webContents.executeJavaScript(\`Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,'value').set.call(el,\${index === 0 ? "'999'" : "'Discard me'"});el.dispatchEvent(new Event('input',{bubbles:true}))\`)
            await pause()
            if (mode === 'blur') await win.webContents.executeJavaScript('document.getElementById("blur-target").focus()')
            else { win.webContents.sendInputEvent({ type:'keyDown', keyCode:mode }); win.webContents.sendInputEvent({type:'keyUp',keyCode:mode}) }
            await pause()
            const commits = await win.webContents.executeJavaScript('window.commits')
            assert.deepEqual(commits, mode === 'Escape' ? [] : [index === 0 ? 999 : 'Discard me'])
            if (mode === 'Escape') assert.equal(await win.webContents.executeJavaScript('el.value'), index === 0 ? '100' : 'Original')
          }
        }
        // Modal without autoFocus: moves focus into dialog, traps Tab/Shift+Tab, restores focus on Escape.
        await win.webContents.executeJavaScript('document.getElementById("open-plain").focus(); document.getElementById("open-plain").click()')
        await pause()
        assert.equal(await win.webContents.executeJavaScript('document.activeElement?.getAttribute("role")'), 'dialog', 'Plain modal should focus dialog container')
        await sendKey('Tab', ['shift'])
        assert.equal(await win.webContents.executeJavaScript('document.activeElement?.id'), 'modal-save', 'Shift+Tab from dialog should wrap to last control')
        await sendKey('Tab')
        assert.equal(await win.webContents.executeJavaScript('document.activeElement?.getAttribute("aria-label")'), 'Close', 'Tab from last control should wrap to first control')
        await sendKey('Tab', ['shift'])
        assert.equal(await win.webContents.executeJavaScript('document.activeElement?.id'), 'modal-save', 'Shift+Tab from first control should wrap to last control')
        await sendKey('Escape')
        // Modal exit fades ~250ms before unmount; wait for the dialog to leave the tree.
        await win.webContents.executeJavaScript(\`new Promise((resolve) => {
          const deadline = Date.now() + 1000
          const tick = () => {
            if (!document.querySelector('[role=dialog]')) return resolve(true)
            if (Date.now() > deadline) return resolve(false)
            setTimeout(tick, 20)
          }
          tick()
        })\`)
        assert.equal(await win.webContents.executeJavaScript('document.activeElement?.id'), 'open-plain', 'Closing plain modal should restore focus to trigger')

        // Modal with autoFocus child: preserves child focus and still restores trigger focus on Escape.
        await win.webContents.executeJavaScript('document.getElementById("open-autofocus").focus(); document.getElementById("open-autofocus").click()')
        await pause()
        assert.equal(await win.webContents.executeJavaScript('document.activeElement?.id'), 'modal-input', 'AutoFocus modal should keep focus on autoFocus input')
        await sendKey('Escape')
        await win.webContents.executeJavaScript(\`new Promise((resolve) => {
          const deadline = Date.now() + 1000
          const tick = () => {
            if (!document.querySelector('[role=dialog]')) return resolve(true)
            if (Date.now() > deadline) return resolve(false)
            setTimeout(tick, 20)
          }
          tick()
        })\`)
        assert.equal(await win.webContents.executeJavaScript('document.activeElement?.id'), 'open-autofocus', 'Closing autoFocus modal should restore focus to trigger')

        console.log('PASS: focused number, text and wrapping textarea cancel Escape and commit Enter/blur; modal traps Tab and restores focus')
        app.exit(0)
      } catch(e) { console.error(e); app.exit(1) }
    })
  `)
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: directory, LOCALAPPDATA: directory }
  delete env.ELECTRON_RUN_AS_NODE
  const result = await new Promise<{code: number | null; output: string}>((resolveRun, reject) => {
    const child = spawn(require('electron'), [join(directory, 'main.cjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const timer = setTimeout(() => { child.kill(); reject(Error('Input probe timed out')) }, 30000)
    child.on('error', reject)
    child.on('exit', code => { clearTimeout(timer); resolveRun({code, output}) })
  })
  assert.equal(result.code, 0, result.output)
  console.log(result.output.trim())
} finally { await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
