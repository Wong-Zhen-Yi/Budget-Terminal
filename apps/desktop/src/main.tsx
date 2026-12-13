import { createRoot } from 'react-dom/client'
import TerminalRoot from './TerminalRoot'
import { preloadPages } from './lib/lazyPages'
import { chartWindowSymbol } from './lib/chartWindow'
import { isMobileTerminal } from './mobile/client'
import { useDataHealth } from './stores/dataHealth'

window.addEventListener('error', event => window.api.reportDiagnostics({ kind: 'error', line: event.lineno, column: event.colno }))
window.addEventListener('unhandledrejection', () => window.api.reportDiagnostics({ kind: 'unhandled-rejection' }))
let previousPages = ''
// Coalesce startup changes so logging cannot add work to each individual render.
let pagesTimer: ReturnType<typeof setTimeout> | undefined
const stopPageDiagnostics = useDataHealth.subscribe((state, previous) => {
  if (state.startup === previous.startup || pagesTimer) return
  pagesTimer = setTimeout(() => {
    pagesTimer = undefined
    const pages = Object.entries(useDataHealth.getState().startup?.pages ?? {}).map(([page, value]) => ({ page, state: value.state }))
    const key = JSON.stringify(pages)
    if (key === previousPages) return
    previousPages = key
    window.api.reportDiagnostics({ kind: 'pages', pages })
  }, 1000)
})
if (import.meta.hot) import.meta.hot.dispose(() => { stopPageDiagnostics(); clearTimeout(pagesTimer) })

const render = () => createRoot(document.getElementById('root')!).render(<TerminalRoot />)
render()
// Preload remaining desktop page chunks on a macrotask so React can start the
// opening page's render and chunk import first while later tab switches stay instant.
if (!isMobileTerminal() && !chartWindowSymbol()) setTimeout(() => void preloadPages(), 0)
