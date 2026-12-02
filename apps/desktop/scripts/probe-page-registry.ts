/**
 * Every implemented page must be wired through the whole page checklist, offline and in
 * about a second: a workspace, a navigation icon, an App.tsx route and a startup warm task
 * (or a listed reason it has none). Adding a page and forgetting one of these used to
 * surface only in the Electron UI probes, which few changes run.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// prefetch.ts reaches window.api at import time; give it an inert stand-in.
const api = new Proxy({}, { get: () => () => Promise.resolve({ data: null, errors: [], meta: {} }) })
Object.assign(globalThis, { window: { api, addEventListener() {}, removeEventListener() {} } })

const { FOCUS_DASHBOARD_TAB_ID, SETTINGS_TAB_ID, TABS } = await import('../electron/shared/contract')
const { workspaceFor } = await import('../electron/shared/navigation')
const { buildTasks } = await import('../src/api/prefetch')
const { pageIconPaths } = await import('../src/components/chrome/NavigationIcon')

/**
 * Pages with no warm task of their own in an empty profile. Each needs a reason; a new page
 * belongs here only if its first paint really needs no provider request.
 */
const NO_OWN_WARM_TASK: Record<string, string> = {
  portfolio: 'Local portfolio file; its quote, dip and options tasks appear once holdings exist',
  news: 'Its warm task is planned from holdings and saved tickers',
  youtube: 'Its warm task is planned from saved channels',
  beta: 'Shares the Trading Volumes startup data (prefetch.ts maps beta to trading-volumes)',
  bonds: 'Reads the Economic page warm data',
  dictionary: 'Bundled offline content',
  [FOCUS_DASHBOARD_TAB_ID]: 'Composed from the other Focus pages warm data',
}
const NO_WORKSPACE = new Set([SETTINGS_TAB_ID])

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const routeConstants: Record<string, string> = { [FOCUS_DASHBOARD_TAB_ID]: 'FOCUS_DASHBOARD_TAB_ID', [SETTINGS_TAB_ID]: 'SETTINGS_TAB_ID' }
const tasks = buildTasks(undefined, undefined, { stocks: 'AAPL', fundamentals: 'AAPL' }, { year: 2026, month: 12, earningsYear: 2026, ipoYear: 2026 })
const warmed = new Set(tasks.map(task => task.tab))
const implemented = TABS.filter(tab => tab.implemented)
const problems: string[] = []

for (const tab of implemented) {
  if (!pageIconPaths[tab.id]) problems.push(`${tab.id}: no icon in src/components/chrome/NavigationIcon.tsx (pageIconPaths)`)
  if (!NO_WORKSPACE.has(tab.id) && !workspaceFor(tab.id)) problems.push(`${tab.id}: not in any workspace in electron/shared/navigation.ts`)
  if (!app.includes(`tabId === '${tab.id}'`) && !(routeConstants[tab.id] && app.includes(`tabId === ${routeConstants[tab.id]}`)))
    problems.push(`${tab.id}: no page route in src/App.tsx (expected \`tabId === '${tab.id}'\`)`)
  if (!warmed.has(tab.id) && !NO_OWN_WARM_TASK[tab.id])
    problems.push(`${tab.id}: no startup warm task in src/api/prefetch.ts buildTasks; startup would mark it ready without loading it`)
}
for (const id of Object.keys(NO_OWN_WARM_TASK)) {
  if (!implemented.some(tab => tab.id === id)) problems.push(`${id}: listed in NO_OWN_WARM_TASK but not an implemented page`)
  else if (warmed.has(id)) problems.push(`${id}: now has a warm task; remove it from NO_OWN_WARM_TASK`)
}
for (const task of tasks) {
  if (!TABS.some(tab => tab.id === task.tab)) problems.push(`warm task "${task.label}" names unknown page "${task.tab}"`)
}

assert.deepEqual(problems, [], `Page registry is incomplete:\n- ${problems.join('\n- ')}`)
console.log(`PASS: ${implemented.length} pages have a workspace, icon, App.tsx route and startup warm task (${Object.keys(NO_OWN_WARM_TASK).length} listed exceptions)`)
