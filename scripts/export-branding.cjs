// Rasterise the Prompt Candle SVG masters into the app icon, Windows ICO, title-bar wordmark and README banner.
// Each size is rendered straight from the vector by Electron's Chromium, so small icons stay crisp.
const { join } = require('node:path')
const { readFileSync, writeFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')

if (!process.versions.electron) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[key]
  }
  const result = spawnSync(require('electron'), [__filename], { env, windowsHide: true, stdio: 'inherit' })
  if (result.error) console.error(result.error.message)
  process.exit(result.status ?? 1)
}

const { app, BrowserWindow } = require('electron')
const branding = join(__dirname, '../docs/design-concepts/branding')
const resources = join(__dirname, '../apps/desktop/resources')

// One offscreen canvas window serves every size; tiny windows fail to load on Windows.
let canvas
async function rasterise(file, width) {
  const svg = readFileSync(join(branding, file), 'utf8')
  const box = svg.match(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/)
  if (!box) throw new Error(`${file} has no viewBox.`)
  const height = Math.round(width * Number(box[2]) / Number(box[1]))
  if (!canvas) {
    canvas = new BrowserWindow({ show: false, width: 1600, height: 1600, useContentSize: true, frame: false, transparent: true, webPreferences: { offscreen: true } })
    await canvas.loadURL('data:text/html,<html><body style="margin:0;background:transparent"><img style="display:block"></body></html>')
  }
  const source = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  await canvas.webContents.executeJavaScript(`(() => { const img = document.images[0]; img.style.width = '${width}px'; img.style.height = '${height}px'; img.src = '${source}'; return img.decode() })()`)
  await new Promise(resolve => setTimeout(resolve, 150))
  const capture = await canvas.webContents.capturePage({ x: 0, y: 0, width, height })
  return capture.resize({ width, height, quality: 'best' }).toPNG()
}

function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, png }, index) => {
    const entry = 6 + index * 16
    header[entry] = header[entry + 1] = size === 256 ? 0 : size
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map(image => image.png)])
}

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  writeFileSync(join(resources, 'budget-terminal-icon.png'), await rasterise('budget-terminal-mark.svg', 512))
  const icons = []
  for (const size of [16, 24, 32, 48, 64, 128, 256]) icons.push({ size, png: await rasterise('budget-terminal-mark.svg', size) })
  writeFileSync(join(resources, 'budget-terminal-icon.ico'), ico(icons))
  writeFileSync(join(resources, 'budget-terminal-wordmark.png'), await rasterise('budget-terminal-wordmark.svg', 960))
  writeFileSync(join(__dirname, '../docs/assets/budget-terminal-banner.png'), await rasterise('budget-terminal-banner.svg', 1600))
  console.log('Exported icon PNG (512px), Windows ICO (16–256px), title-bar wordmark and README banner.')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
