import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

const { supportedNodeVersion, assertCertificateEnvironment } = createRequire(import.meta.url)('../../scripts/runtime.cjs')
if (!supportedNodeVersion(process.versions.node)) throw new Error('Install Node.js 22.23.4+, 24.22.1+, or 26.12.1+ (eMudhra certificate security update).')
assertCertificateEnvironment()

// Direct npm dev/preview commands must launch the desktop runtime too.
for (const key of Object.keys(process.env)) {
  if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete process.env[key]
}

const root = __dirname

// Packaged builds compare this commit with the published one to find updates (docs/updates.md).
// A release pipeline can set BUDGET_TERMINAL_BUILD_COMMIT; otherwise read the checkout's HEAD.
function buildCommit(): string {
  const fromEnvironment = process.env.BUDGET_TERMINAL_BUILD_COMMIT
  if (fromEnvironment && /^[a-f0-9]{40}$/.test(fromEnvironment)) return fromEnvironment
  try {
    return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function buildChannel(): 'stable' | 'latest' {
  return process.env.BUDGET_TERMINAL_RELEASE_CHANNEL === 'stable' ? 'stable' : 'latest'
}

export default defineConfig({
  main: {
    define: {
      __BUILD_COMMIT__: JSON.stringify(buildCommit()),
      __BUILD_CHANNEL__: JSON.stringify(buildChannel()),
    },
    build: {
      outDir: 'out/main',
      lib: { entry: {
        main: resolve(root, 'electron/main.ts'),
        quantWorker: resolve(root, 'electron/workers/quantWorker.ts'),
        cacheWorker: resolve(root, 'electron/workers/cacheWorker.ts'),
      } },
      rollupOptions: { output: { entryFileNames: '[name].js' } },
    },
    resolve: {
      alias: { '@shared': resolve(root, 'electron/shared') },
    },
  },
  preload: {
    build: {
      outDir: 'out/preload',
      lib: { entry: { preload: resolve(root, 'electron/preload.ts') } },
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
    resolve: {
      alias: { '@shared': resolve(root, 'electron/shared') },
    },
  },
  renderer: {
    root: resolve(root, 'src'),
    publicDir: resolve(root, 'resources'),
    plugins: [react(), tailwindcss(), {
      name: 'development-websocket-policy',
      apply: 'serve',
      // Only the dev server needs HMR sockets. Shipped HTML cannot contact local services.
      transformIndexHtml: html => html.replace("connect-src 'self'", "connect-src 'self' ws://localhost:* ws://127.0.0.1:*"),
    }, {
      name: 'mobile-app-preload',
      apply: 'build',
      // The phone entry installs window.api and then imports the app. Announce the app's
      // chunks in the page so they download with the entry instead of after it.
      transformIndexHtml: { order: 'post', handler: (html, { bundle, path }) => {
        if (!bundle || !path.endsWith('mobile.html')) return
        const files = new Set<string>()
        const add = (file: string) => {
          const chunk = bundle[file]
          if (files.has(file) || chunk?.type !== 'chunk') return
          files.add(file)
          chunk.imports.forEach(add)
        }
        for (const chunk of Object.values(bundle)) {
          if (chunk.type === 'chunk' && chunk.isEntry && chunk.name === 'mobile') chunk.dynamicImports.forEach(add)
        }
        return [...files].filter(file => !html.includes(file)).map(file => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `./${file}` }, injectTo: 'head' as const }))
      } },
    }],
    server: {
      host: '127.0.0.1',
      fs: {
        strict: true,
        allow: [resolve(root, 'src'), resolve(root, 'electron/shared'), resolve(root, '../../node_modules')],
        deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx}', '**/.git/**', '**/.mcp/**'],
      },
    },
    preview: { host: '127.0.0.1' },
    resolve: {
      alias: {
        '@': resolve(root, 'src'),
        '@shared': resolve(root, 'electron/shared'),
      },
    },
    build: {
      outDir: resolve(root, 'out/renderer'),
      // Keep one complete theme for the desktop shell and startup-loaded pages.
      cssCodeSplit: false,
      // electron-vite leaves this off. Phones download and parse this bundle over Tailscale.
      minify: true,
      rolldownOptions: {
        input: { index: resolve(root, 'src/index.html'), mobile: resolve(root, 'src/mobile.html') },
        // Libraries every window needs at startup. They change rarely, so phones keep them cached across builds.
        output: { codeSplitting: { groups: [
          { name: 'vendor-react', test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ },
          { name: 'vendor-data', test: /node_modules[\\/](?:@tanstack|zod)[\\/]/ },
        ] } },
      },
    },
  },
})
