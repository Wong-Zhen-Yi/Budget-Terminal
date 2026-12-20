import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(tmpdir(), 'budget-settings-ui-'))
try {
  const bundle = await build({ stdin: { resolveDir: root, loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client'
    import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
    import { appUpdateQuery, subscribeAppUpdates } from './src/api/appUpdateQueries'
    import { startDesktopIdleMode } from './src/api/idleMode'
    import { SettingsPage } from './src/pages/SettingsPage'
    import { TABS } from './electron/shared/contract'
    import { DEFAULT_CACHE_SETTINGS } from './electron/shared/cachePolicy'
    import { DEFAULT_BACKTEST_PAGE_SETTINGS } from './electron/shared/backtest'
    import { DEFAULT_QUANT_PAGE_SETTINGS } from './electron/shared/quant'
    import { DEFAULT_YOUTUBE_PAGE_SETTINGS } from './electron/shared/youtube'
    import { useSettingsNavigation } from './src/stores/settingsNavigation'
    import { useDataHealth } from './src/stores/dataHealth'
    import { shortcutsForPlatform } from './src/lib/shortcuts'
    import { startControllerNavigation } from './src/input/controllerNavigation'
    const check = (value, message) => { if (!value) throw Error(message) }
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    const visible = node => !!node && node.getClientRects().length > 0
    const card = id => document.querySelector('[data-settings-card="' + id + '"]')
    const choose = id => [...document.querySelectorAll('[data-settings-category="' + id + '"]')].find(visible).click()
    const clickText = (scope, text) => { const button = [...scope.querySelectorAll('button')].find(button => button.textContent === text); check(button, 'Missing button: ' + text); button.click() }
    const setSearch = async value => {
      const input = document.querySelector('input[aria-label="Search settings"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true })); await wait(80)
    }
    window.fixtureSettings = { clockCountry: 'US', time12h: true, tabOrder: TABS.map(tab => tab.id), hiddenTabs: [], enabledLabs: [], favoriteTabs: [], sidebarCollapsed: false,
      obscuredTabs: ['portfolio'], backtestPage: DEFAULT_BACKTEST_PAGE_SETTINGS, signalsPage: { filter: 'all', setup: 'all', search: '' },
      quantPage: DEFAULT_QUANT_PAGE_SETTINGS, youtubePage: DEFAULT_YOUTUBE_PAGE_SETTINGS, sourcePath: '/private/settings.json',
      automaticBackup: { path: '/private/backup.json', savedAt: Date.now() } }
    window.fixtureCache = { settings: DEFAULT_CACHE_SETTINGS, service: { hits: 9, misses: 1, errors: 0, market: { bytes: 2000000, entries: 15, expiredEntries: 0, evictions: 0 }, assets: { bytes: 1000000, entries: 4, expiredEntries: 0, evictions: 0 } } }
    useDataHealth.setState({ startup: { durationMs: 1200, planned: 3, timings: [], pageOrder: ['dashboard', 'stocks', 'calendar'], pages: {
      dashboard: { state: 'ready' }, stocks: { state: 'loading' }, calendar: { state: 'failed', reason: 'Provider request timed out' },
    } } })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
    const stopAppUpdates = subscribeAppUpdates(client)
    startDesktopIdleMode(client)
    const host = createRoot(document.getElementById('root'))
    const render = () => host.render(<QueryClientProvider client={client}><SettingsPage active={true} onStatusChange={() => {}} /></QueryClientProvider>)
    render()
    window.runProbe = async () => {
      await wait(250)
      check(visible(document.querySelector('.app-dashboard')) && document.querySelectorAll('.app-dash-card').length === 18, 'Settings must open on its dashboard')
      check(!document.querySelector('[data-settings-category="all"]') && !document.querySelector('.settings-heading'), 'Redundant overview or introductory header returned')
      const dashboardPadding = getComputedStyle(document.querySelector('.app-dashboard')).padding
      const toolbar = document.querySelector('.settings-toolbar').getBoundingClientRect()
      const tabs = [...document.querySelectorAll('[data-settings-category]')]
      check(tabs.length === 8 && tabs.every(tab => visible(tab) && tab.getBoundingClientRect().top === tabs[0].getBoundingClientRect().top), 'Preferences must form one horizontal row')
      check(document.querySelectorAll('[data-settings-card]').length === 15, 'Expected all fifteen settings panels mounted')
      const settingsSearch = document.querySelector('input[aria-label="Search settings"]')
      check(visible(settingsSearch) && !settingsSearch.disabled, 'Settings search must be available from the default view')
      await setSearch('DASHBOARD-LITE')
      check(visible(card('labs')) && !visible(document.querySelector('.app-dashboard')), 'Search from the App dashboard must find Labs')
      await setSearch('cache')
      check(visible(card('cache')) && visible(card('maintenance')), 'Search should display matching settings groups')
      await setSearch('export')
      check(visible(card('backups')) && visible(card('logs')), 'Search should find matches in Data & storage and Diagnostics together')
      settingsSearch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await wait(80)
      check(settingsSearch.value === '' && visible(document.querySelector('.app-dashboard')), 'Escape must restore the previous Settings view')
      await setSearch('gamepad')
      clickText(document.querySelector('.settings-search-destinations'), 'Controller controls'); await wait(80)
      check(visible(document.querySelector('.controller-host')) && visible(settingsSearch) && !settingsSearch.disabled, 'Controller controls must be searchable and keep Settings search available')
      await setSearch('check for updates')
      clickText(document.querySelector('.settings-search-destinations'), 'App dashboard'); await wait(80)
      check(visible(document.querySelector('[data-update-state]')), 'Searching for updates must take you to the update control')
      check(document.querySelector('[data-update-state]').textContent === 'Check for updates', 'Without a found update the button checks for one')
      await setSearch('packaged install')
      check([...document.querySelectorAll('.settings-search-destinations button')].some(button => button.textContent === 'App dashboard'),
        'Searching for packaged install must find the App dashboard update control')
      clickText(document.querySelector('.settings-search-destinations'), 'App dashboard'); await wait(80)
      check(visible(document.querySelector('[data-update-state]')), 'Packaged-install search must open the update control')
      await setSearch('gamepad')
      clickText(document.querySelector('.settings-search-destinations'), 'Controller controls'); await wait(80)
      check(visible(document.querySelector('[data-update-state]')), 'Update control stays available outside App dashboard')
      // An older snapshot can finish after a newer main-process notification.
      let finishUpdateRead
      const snapshot = window.api.appUpdateStatus
      window.api.appUpdateStatus = () => new Promise(resolve => { finishUpdateRead = () => resolve(snapshot()) })
      const inFlight = client.fetchQuery({ ...appUpdateQuery(client), staleTime: 0 })
      window.fixtureUpdateListener?.({ channel: 'source', state: 'available', currentCommit: 'a'.repeat(40), latestCommit: 'b'.repeat(40),
        checkedAt: new Date().toISOString(), message: 'Update bbbbbbb is published. Restart to install it.', canRestart: true, canCheck: true })
      finishUpdateRead()
      await inFlight
      window.api.appUpdateStatus = snapshot
      await setSearch('check for updates')
      clickText(document.querySelector('.settings-search-destinations'), 'App dashboard'); await wait(80)
      const updateButton = document.querySelector('[data-update-state]')
      const updateStatus = () => document.querySelector('.settings-update-status')
      check(updateButton.textContent === 'Restart to update' && updateButton.title.includes('bbbbbbb'), 'A background update check must turn the button into Restart to update')
      check(updateStatus()?.textContent?.includes('bbbbbbb'), 'An available update must show its status beside the button')
      check(getComputedStyle(updateButton).borderTopColor === 'rgb(47, 111, 208)', 'Restart to update must use the accent border')
      updateButton.click(); await wait(80)
      check(window.fixtureUpdateChecks === 1, 'Restart to update must open the update confirm path')
      window.fixtureUpdateListener?.({ channel: 'source', state: 'failed', currentCommit: 'a'.repeat(40), latestCommit: null,
        checkedAt: new Date().toISOString(), message: 'Could not reach the Budget Terminal update source.', canRestart: false, canCheck: true })
      await wait(80)
      check(updateButton.textContent === 'Retry update check' && updateButton.title.includes('Could not reach'),
        'A failed background check must turn the button into Retry update check')
      check(updateStatus()?.textContent?.includes('Could not reach'), 'A failed check must show its status beside the button')
      window.fixtureUpdateListener?.({ channel: 'source', state: 'available', currentCommit: 'a'.repeat(40), latestCommit: 'b'.repeat(40),
        checkedAt: new Date().toISOString(),
        message: 'Update bbbbbbb is published. It installs the next time you open Budget Terminal with the launcher.',
        canRestart: false, canCheck: true })
      await wait(80)
      check(updateButton.textContent === 'Install update' && updateButton.title.includes('bbbbbbb'),
        'A published update that cannot restart this session must offer Install update')
      window.fixtureUpdateListener?.({ channel: 'source', state: 'held', currentCommit: 'a'.repeat(40), latestCommit: 'b'.repeat(40),
        checkedAt: new Date().toISOString(),
        message: 'Update bbbbbbb failed to build on this computer. Budget Terminal waits for a newer one.',
        canRestart: false, canCheck: true })
      await wait(80)
      check(updateButton.textContent === 'Update held' && updateStatus()?.textContent?.includes('failed to build'),
        'A held update must label the button and show why')
      window.fixtureUpdateListener?.({ channel: 'source', state: 'off', currentCommit: 'a'.repeat(40), latestCommit: null,
        checkedAt: null, message: 'Demo profiles do not update.', canRestart: false, canCheck: false })
      await wait(80)
      check(updateButton.textContent === 'Updates unavailable' && updateButton.disabled && updateStatus()?.textContent?.includes('Demo'),
        'Demo profiles must disable the update control')
      choose('labs'); await wait(80)
      const lab = card('labs').querySelector('[role=switch][aria-labelledby="lab-dashboard-lite"]')
      const startupLite = () => card('navigation').querySelector('option[value="dashboard-lite"]')
      check(visible(lab) && lab.getAttribute('aria-checked') === 'false' && !startupLite(), 'Dashboard Lite must start off in Labs')
      lab.click(); await wait(80)
      check(lab.getAttribute('aria-checked') === 'true' && startupLite() && window.fixtureSettings.enabledLabs.includes('dashboard-lite'), 'Labs did not enable Dashboard Lite')
      lab.click(); await wait(80)
      check(lab.getAttribute('aria-checked') === 'false' && !startupLite(), 'Turning Labs off must remove Dashboard Lite from startup choices')
      const newsLab = card('labs').querySelector('[role=switch][aria-labelledby="lab-news-lite"]')
      const startupNewsLite = () => card('navigation').querySelector('option[value="news-lite"]')
      check(visible(newsLab) && newsLab.getAttribute('aria-checked') === 'false' && !startupNewsLite(), 'News Lite must start off in Labs')
      newsLab.click(); await wait(80)
      check(newsLab.getAttribute('aria-checked') === 'true' && startupNewsLite() && window.fixtureSettings.enabledLabs.includes('news-lite'),
        'Labs must enable News Lite and expose it as a startup choice')
      newsLab.click(); await wait(80)
      check(newsLab.getAttribute('aria-checked') === 'false' && !startupNewsLite(), 'Disabling News Lite must remove it from startup choices')
      const startupLab = card('labs').querySelector('[role=switch][aria-labelledby="lab-launch-on-startup"]')
      check(visible(startupLab) && startupLab.getAttribute('aria-checked') === 'false' && !startupLab.disabled, 'Launch on startup must start off in Labs')
      startupLab.click(); await wait(80)
      check(startupLab.getAttribute('aria-checked') === 'true' && window.fixtureLaunchOnStartup.enabled, 'Labs did not enable launch on startup')
      startupLab.click(); await wait(80)
      check(startupLab.getAttribute('aria-checked') === 'false' && !window.fixtureLaunchOnStartup.enabled, 'Labs did not disable launch on startup')
      const idleSwitch = card('labs').querySelector('[role=switch][aria-labelledby="lab-idle-mode"]')
      const idleMinutes = card('labs').querySelector('#idle-mode-minutes')
      check(visible(idleSwitch) && idleSwitch.getAttribute('aria-checked') === 'true' && idleMinutes.value === '5', 'Idle mode must default to on with a five-minute timeout')
      const typeMinutes = async value => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(idleMinutes, value)
        idleMinutes.dispatchEvent(new Event('input', { bubbles: true }))
        idleMinutes.closest('form').requestSubmit(); await wait(80)
      }
      await typeMinutes('0')
      check(idleMinutes.getAttribute('aria-invalid') === 'true' && window.fixtureIdle.timeoutMinutes === 5, 'An invalid idle timeout must be refused without saving')
      await typeMinutes('12')
      check(window.fixtureIdle.timeoutMinutes === 12 && idleMinutes.value === '12' && idleMinutes.getAttribute('aria-invalid') === 'false', 'Idle timeout did not save')
      idleSwitch.click(); await wait(80)
      check(idleSwitch.getAttribute('aria-checked') === 'false' && !window.fixtureIdle.enabled && idleMinutes.disabled, 'Idle mode did not turn off')
      idleSwitch.click(); await wait(80)
      check(idleSwitch.getAttribute('aria-checked') === 'true' && window.fixtureIdle.enabled && window.fixtureIdle.timeoutMinutes === 12, 'Idle mode did not turn back on with its saved timeout')
      const localRow = () => card('labs').querySelector('.local-agent-setup')
      const localButton = name => [...localRow().querySelectorAll('button')].find(button => button.textContent === name || button.getAttribute('aria-label') === name)
      check(visible(localRow()) && localRow().textContent.includes('runtime is not installed') && localButton('Install runtime') && !localButton('Install runtime').disabled, 'Local agent setup must offer Install runtime')
      check(localButton('Use Fixture 9B in Agents').disabled && !localButton('Delete Fixture 9B'), 'A model needs the runtime before it is used, and a file from Hermes cannot be deleted')
      check(localButton('Download Fixture 27B') && !localButton('Download Fixture 99B') && localRow().textContent.includes('Too big for this computer'), 'Only models that fit can be downloaded, and the rest say why')
      const tested = localRow().querySelector('section[aria-label="Tested models"]')
      check(visible(tested) && tested.contains(localButton('Download Qwen3.5 9B')) && tested.contains(localButton('Download Gemma 4 E4B')), 'Both tested models need direct downloads outside the catalog')
      localButton('Download Qwen3.5 9B').click(); await wait(80)
      check(window.fixtureLocalAgentActions.at(-1).id === 'Qwen3.5-9B-Q4_K_M' && localButton('Download Gemma 4 E4B').disabled && localButton('Pause'), 'Starting a tested download must lock the other actions')
      localButton('Cancel').click(); await wait(80)
      localButton('Download Gemma 4 E4B').click(); await wait(80)
      check(window.fixtureLocalAgentActions.at(-1).id === 'gemma-4-E4B_q4_0-it', 'Gemma must request the tested file')
      window.fixtureLocalAgent = { ...window.fixtureLocalAgent, job: null, models: window.fixtureLocalAgent.models.map(model => model.name === 'Gemma 4 E4B' ? { ...model, installed: true, removable: true } : model) }
      window.fixtureLocalAgentChanged(); await wait(80)
      check(tested.contains(localButton('Use Gemma 4 E4B in Agents')) && tested.contains(localButton('Delete Gemma 4 E4B')) && !localButton('Download Gemma 4 E4B') && localRow().querySelectorAll('button[aria-label="Use Gemma 4 E4B in Agents"]').length === 1, 'Installed tested models must stay in one place with their controls')
      localButton('Install runtime').click(); await wait(80)
      check(window.fixtureLocalAgentActions.at(-1).type === 'install' && !localButton('Install runtime') && !localButton('Use Fixture 9B in Agents').disabled, 'Install runtime must be requested from Labs')
      localButton('Download Fixture 27B').click(); await wait(80)
      check(localRow().textContent.includes('Downloading Fixture 27B') && localButton('Pause') && localButton('Use Fixture 9B in Agents').disabled, 'A download must show progress and can be paused')
      localButton('Pause').click(); await wait(80)
      check(localButton('Resume') && localRow().textContent.includes('Paused'), 'A paused download can be resumed')
      localButton('Cancel').click(); await wait(80)
      check(!localButton('Resume') && localButton('Download Fixture 27B'), 'A cancelled download is offered again')
      localButton('Use Fixture 9B in Agents').click(); await wait(80)
      check(window.fixtureLocalAgentActions.at(-1).type === 'use' && window.fixtureLocalAgentActions.at(-1).id === 'fixture-9b', 'Use must choose that model')
      check(localButton('Unload model') && !localButton('Unload model').disabled, 'A loaded model can be unloaded')
      localButton('Unload model').click(); await wait(80)
      check(window.fixtureLocalAgentActions.at(-1).type === 'unload' && !localButton('Unload model'), 'Unload model must free the GPU')
      window.fixtureLocalAgent = { ...window.fixtureLocalAgent, gpu: 'missing', models: [], summary: 'A local model needs a compatible GPU.' }
      localButton('Check again').click(); await wait(80)
      check(localRow().textContent.includes('needs a compatible GPU') && !localButton('Install runtime') && !localButton('Add model file') && !localRow().querySelector('details'), 'Without a compatible GPU nothing can be installed or downloaded')
      // The main process pushes idle state; the page pauses animations and the clock while idle.
      window.fixtureIdleListener({ ...window.fixtureIdle, desktopIdle: true, appIdle: true }); await wait(40)
      check(document.documentElement.hasAttribute('data-idle'), 'Idle state must reach the page')
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true })); await wait(40)
      check(!document.documentElement.hasAttribute('data-idle') && window.fixtureIdleActivity > 0, 'Input must wake the page at once and report activity')
      await setSearch('battery')
      check(visible(card('labs')), 'Search must find idle mode in Labs')
      await setSearch('autostart')
      check(visible(card('labs')), 'Search must find launch on startup in Labs')
      await setSearch('hugging face')
      check(visible(card('labs')), 'Search must find the local agent in Labs')
      await setSearch('gemma')
      check(visible(card('labs')), 'Search must find tested models in Labs')
      await setSearch('')
      useSettingsNavigation.getState().openDiagnostics(); await wait(80)
      check(visible(card('logs')), 'Diagnostics navigation must reveal the log panel')
      choose('dashboard'); await wait(80)
      check(!document.body.innerText.includes('/private/'), 'Local file paths must start hidden')
      check(!document.querySelector('[title="/private/settings.json"]'), 'Footer path strip returned')
      check(document.querySelector('table[aria-label="Startup status"]').textContent.includes('Failed'), 'Startup failures missing')
      const original = card('api')
      choose('workspace'); await wait(80)
      check(getComputedStyle(document.querySelector('.settings-content')).padding === dashboardPadding, 'Settings views use different content spacing')
      check(document.querySelector('.settings-toolbar').getBoundingClientRect().height === toolbar.height, 'Switching views resized Preferences')
      check(document.querySelector('.settings-scroll').scrollHeight <= document.querySelector('.settings-scroll').clientHeight + 1, 'Compact Workspace must fit the desktop viewport')
      check(visible(card('navigation')) && !visible(card('api')), 'Category filtering failed')
      await setSearch('choose main page')
      const mainPage = card('navigation').querySelector('#settings-main-page')
      check(visible(mainPage) && mainPage.value === '', 'Main page picker must be searchable and default to automatic')
      mainPage.value = 'charts'
      mainPage.dispatchEvent(new Event('change', { bubbles: true })); await wait(80)
      check(window.fixtureSettings.mainPage === 'charts' && mainPage.value === 'charts', 'Main page selection did not save')
      check(document.querySelector('.settings-feedback').textContent.includes('next launch'), 'Main page save feedback missing')
      await setSearch('')
      check(card('api') === original, 'Filtering remounted diagnostics')
      const shortcutDetails = document.querySelector('.settings-shortcut-details')
      check(!shortcutDetails.open && document.querySelectorAll('.settings-shortcuts kbd').length === shortcutsForPlatform(false).length, 'Compact shortcut reference missing')
      shortcutDetails.querySelector('summary').click(); await wait(80)
      check(shortcutDetails.open && visible(shortcutDetails.querySelector('table')), 'Full shortcut explanations inaccessible')
      shortcutDetails.querySelector('summary').click(); await wait(80)
      const clock = card('clock').querySelector('input[type=checkbox]')
      clock.click(); await wait(80)
      check(window.fixtureSettings.time12h === false && !clock.checked, 'Clock mutation did not persist and update the control')
      check(document.querySelector('.settings-feedback').textContent.includes('Clock format updated'), 'Save feedback missing')
      window.refuseMutation = true
      clock.click(); await wait(80)
      check(document.querySelector('.settings-feedback [role=alert]') && !clock.checked, 'Mutation rejection hidden or changed the stored value')
      window.refuseMutation = false
      choose('data'); await wait(80)
      await setSearch('automatic backups')
      check(visible(card('backups')) && !visible(card('navigation')), 'Settings search failed')
      check(card('backups').textContent.includes('including articles'), 'Automatic backup note must mention articles')
      const backupGrid = card('backups').closest('.settings-grid').getBoundingClientRect()
      check(Math.abs(card('backups').getBoundingClientRect().width - backupGrid.width) < 2, 'Single search result leaves an empty column')
      await setSearch('articles')
      check(visible(card('backups')) && visible(card('maintenance')) && visible(card('cloud-sync')), 'Articles search must surface backup, clear and cloud sync controls')
      await setSearch('no-such-setting')
      check(visible(document.querySelector('.settings-empty')), 'No-results recovery missing')
      clickText(document.querySelector('.settings-empty'), 'Clear search'); await wait(80)
      check(visible(card('backups')) && visible(card('cache')), 'Reset search failed')
      choose('data'); await wait(80)
      check(card('maintenance').getBoundingClientRect().top - card('backups').getBoundingClientRect().bottom <= 16, 'Maintenance leaves a large gap below backups')
      check(card('maintenance').textContent.includes('Clear all saved data keeps settings'), 'Maintenance footnote must match the clear action name')
      clickText(card('maintenance'), 'Clear all saved data'); await wait(80)
      check(document.querySelector('[role=dialog]') && window.maintenanceCalls.length === 0, 'Destructive action bypassed confirmation')
      check(document.querySelector('[role=dialog]').textContent.includes('article'), 'Clear confirmation must warn that articles are removed')
      clickText(document.querySelector('[role=dialog]'), 'Cancel'); await wait(80)
      check(!document.querySelector('[role=dialog]') && window.maintenanceCalls.length === 0, 'Cancel performed an action')
      const sync = card('cloud-sync')
      check(visible(sync) && sync.textContent.includes('works normally without a cloud connection'), 'Local-first sync controls missing')
      const showAuth = [...sync.querySelectorAll('label')].find(label => label.textContent.includes('Show sign-in popup at startup')).querySelector('input')
      check(!showAuth.checked, 'Sign-in popup must be off by default')
      showAuth.click(); await wait(40)
      check(showAuth.checked && JSON.parse(localStorage.getItem('budget-terminal:auth-prompt-v2')).state.hidden === false, 'Popup preference must persist when enabled')
      showAuth.click(); await wait(40)
      check(!showAuth.checked && JSON.parse(localStorage.getItem('budget-terminal:auth-prompt-v2')).state.hidden === true, 'Disabling the popup must persist')
      const endpoint = sync.querySelector('input[type=url]')
      check(endpoint && endpoint.closest('details')?.open === false && !endpoint.required, 'Custom deployment URL must be optional and collapsed by default')
      window.googleNotConfigured = true
      clickText(sync, 'Sign in with Google'); await wait(80)
      check(sync.textContent.includes('cloud sign-in is unavailable') && !sync.textContent.includes('Cancel sign-in'), 'Unavailable cloud sign-in must show an error before opening a browser')
      window.googleNotConfigured = false
      clickText(sync, 'Sign in with Google'); await wait(80)
      check(sync.textContent.includes('Complete Google sign-in') && endpoint.disabled, 'Browser approval status missing')
      clickText(sync, 'Cancel sign-in'); await wait(80)
      check(sync.querySelector('button[type=submit]') && !endpoint.disabled, 'Cancelled sign-in must restore the Google button with an optional deployment URL')
      clickText(sync, 'Sign in with Google'); await wait(80)
      window.fixtureSync = { ...window.fixtureSync, state: 'synced', signedIn: true, signInPending: false, cloudUpdatedAt: Date.now(), localUpdatedAt: Date.now(), revision: 3 }
      await wait(2100)
      check(endpoint.disabled, 'Browser sign-in must update Settings without reloading')
      check(sync.textContent.includes('Cloud data updated') && sync.textContent.includes('Revision 3') && sync.textContent.includes('Local data updated'), 'Data timestamps and server revision must be visible in Settings')
      window.fixtureSync = { ...window.fixtureSync, state: 'idle', pending: true }
      await wait(2100)
      check(sync.textContent.includes('Waiting to sync') && !sync.textContent.includes('Local changes pending'), 'Idle sync must show Waiting to sync without repeating a pending label')
      window.fixtureSync = { ...window.fixtureSync, state: 'error', pending: true, message: 'Sync could not complete.' }
      await wait(2100)
      check(sync.textContent.includes('Needs attention') && sync.textContent.includes('Local changes pending'), 'Error sync must still show pending local changes')
      window.fixtureSync = { ...window.fixtureSync, state: 'synced', pending: false, message: undefined }
      await wait(2100)
      clickText(sync, 'Sync now'); await wait(80)
      check(sync.textContent.includes('Choose a copy'), 'Sync conflict hidden')
      clickText(sync, 'Use cloud copy'); await wait(40)
      check(!window.syncCommands.some(command => command.type === 'resolve'), 'Conflict replacement bypassed confirmation')
      clickText(sync, 'Cancel'); await wait(40)
      clickText(sync, 'Use cloud copy'); await wait(40)
      clickText(sync, 'Confirm replacement'); await wait(80)
      check(window.syncCommands.some(command => command.type === 'resolve' && command.use === 'cloud'), 'Cloud choice did not reach the host')
      clickText(sync, 'Disconnect sync'); await wait(80)
      check(sync.querySelector('button[type=submit]') && !endpoint.disabled && sync.textContent.includes('Not connected'), 'Disconnect must retain local operation and restore sign-in with an optional deployment URL')
      check(sync.textContent.includes('Sign in with Google') && !sync.textContent.includes('GitHub') && !sync.querySelector('input[type=email]'), 'Only Google sign-in must be available after disconnect')
      clickText(card('maintenance'), 'Reset Cache'); await wait(80)
      clickText(document.querySelector('[role=dialog]'), 'Reset Cache'); await wait(80)
      check(window.maintenanceCalls.join() === 'resetCache', 'Confirmed maintenance did not run exactly once')
      const retained = document.querySelector('table[aria-label="Provider usage"]')
      choose('privacy'); await wait(80)
      check(!visible(card('mcp')) && visible(card('privacy')), 'Privacy category failed')
      const privacy = card('privacy')
      const obscureSwitch = privacy.querySelector('[role=switch]')
      check(obscureSwitch.getAttribute('aria-checked') === 'true', 'Obscure should start enabled')
      obscureSwitch.click(); await wait(80)
      check(obscureSwitch.getAttribute('aria-checked') === 'false', 'Obscure switch did not toggle')
      clickText(privacy, 'Selected only'); await wait(80)
      check(privacy.querySelectorAll('input[type=checkbox]').length === 1, 'Selected-only filter should show the saved portfolio')
      clickText(privacy, 'Selected only')
      const pageSearch = privacy.querySelector('input[type=search]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(pageSearch, 'personal finance')
      pageSearch.dispatchEvent(new Event('input', { bubbles: true })); await wait(80)
      const protection = privacy.querySelectorAll('input[type=checkbox]')
      check(protection.length === 1 && privacy.textContent.includes('Masks values and recurring bill names'), 'Privacy search must describe matching protection')
      protection[0].click(); await wait(80)
      check(window.fixtureSettings.obscuredTabs.includes('personal-finance') && protection[0].checked, 'Protected page choice did not persist')
      choose('integrations'); await wait(80)
      check(visible(card('mcp')) && !visible(card('privacy')), 'Integrations category failed')
      const keys = card('market-api-keys')
      check(visible(keys) && keys.querySelectorAll('input[type=password]').length === 2, 'Masked API key controls missing')
      check(!keys.textContent.includes('AllTick') && !keys.querySelector('#market-key-alltick'), 'Retired AllTick controls remain visible')
      for (const provider of ['binance', 'coinbase', 'world-bank', 'imf']) {
        const entry = keys.querySelector('[data-api-provider="' + provider + '"]')
        check(visible(entry) && entry.textContent.includes('Public endpoints enabled'), 'Public provider missing: ' + provider)
        check(!entry.querySelector('input'), 'Unnecessary credentials requested: ' + provider)
      }
      await setSearch('world bank')
      check(visible(keys) && !visible(card('mcp')), 'New API settings are not searchable')
      await setSearch('')
      for (const label of ['Hyperliquid', 'CoinGecko', 'World Bank', 'IMF']) {
        check([...card('api').querySelectorAll('.api-usage__dependency > summary')].some(entry => entry.textContent.includes(label) && !entry.textContent.includes('Inactive')), 'API directory entry missing: ' + label)
      }
      const keyInput = keys.querySelector('input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(keyInput, 'fixture-only-key')
      keyInput.dispatchEvent(new Event('input', { bubbles: true })); await wait(80)
      keys.querySelector('button[type=submit]').click(); await wait(80)
      check(window.fixtureKeys.finnhub && keyInput.value === '' && keys.textContent.includes('Finnhub is now preferred') && keys.textContent.includes('Preferred for stock quotes'), 'Key save failed, Finnhub inactive or draft retained')
      check(!document.body.innerText.includes('fixture-only-key'), 'Key exposed as visible text')
      clickText(keys, 'Remove'); await wait(80)
      check(!window.fixtureKeys.finnhub && keys.textContent.includes('Key removed'), 'Key removal failed')
      const categories = card('mcp').querySelector('fieldset[aria-label="MCP access categories"]')
      check(categories.querySelectorAll('input').length === 7, 'MCP category controls missing')
      check(card('mcp').textContent.includes('clearing all saved data') && !card('mcp').textContent.includes('clearing all user data'), 'MCP note must name Clear all saved data')
      const portfolioAccess = [...categories.querySelectorAll('label')].find(label => label.textContent.includes('Saved portfolios')).querySelector('input')
      portfolioAccess.click(); await wait(100)
      check(window.fixtureMcpPolicy.permissions.portfolioRead === false && !portfolioAccess.checked, 'MCP category change did not persist')
      check(window.fixtureMcpPolicy.readOnly === true && window.fixtureMcpPolicy.requireApproval === true, 'Category change altered approval defaults')
      window.refuseMcpPolicy = true
      portfolioAccess.click(); await wait(100)
      check(!portfolioAccess.checked && card('mcp').textContent.includes('Could not save MCP permissions'), 'Failed MCP permission save changed access or hid the failure')
      window.refuseMcpPolicy = false

      check(document.querySelector('table[aria-label="Provider usage"]') === retained, 'Provider polling panel remounted')
      choose('diagnostics'); await wait(80)
      check(visible(card('api')) && visible(card('load-order')) && visible(card('health')) && !visible(card('backups')), 'Diagnostics category failed')
      document.querySelector('[aria-label="Dismiss settings message"]').click(); await wait(80)
      window.checkLayout()
      check(!window.renderErrors.length, 'Renderer errors: ' + window.renderErrors.join('; '))
      return 'PASS: Convex Auth v2 sign-in/cancellation/reconnection, cloud conflict choices, category/search recovery, retained diagnostics, clock persistence/rejection, hidden paths, maintenance confirmation and renderer health'
    }
    window.checkLayout = () => {
      check(document.documentElement.scrollWidth <= innerWidth, 'Window overflows horizontally')
      const scroll = document.querySelector('.settings-scroll')
      check(scroll.scrollWidth <= scroll.clientWidth + 1, 'Settings content overflows horizontally at ' + innerWidth)
      check(scroll.clientHeight > 100, 'Settings lost its own scrollport')
      check([...document.querySelectorAll('.settings-card')].filter(visible).every(node => node.getBoundingClientRect().right <= innerWidth + 1), 'Card clipped horizontally')
      for (const grid of [...document.querySelectorAll('.settings-grid')].filter(visible)) {
        const columns = [...grid.children].filter(visible)
        if (columns.length === 1) check(Math.abs(columns[0].getBoundingClientRect().width - grid.getBoundingClientRect().width) < 2, 'Single visible column must fill its group')
      }
      return 'PASS: responsive Settings at ' + innerWidth + 'px'
    }
    window.checkNavigationSizing = async () => {
      choose('dashboard'); await wait(80)
      const toolbarHeight = document.querySelector('.settings-toolbar').getBoundingClientRect().height
      const padding = getComputedStyle(document.querySelector('.app-dashboard')).padding
      for (const category of ['workspace', 'privacy', 'data', 'integrations', 'labs', 'diagnostics']) {
        choose(category); await wait(80)
        check(document.querySelector('.settings-toolbar').getBoundingClientRect().height === toolbarHeight, 'Preferences resized in ' + category + ' at ' + innerWidth)
        check(getComputedStyle(document.querySelector('.settings-content')).padding === padding, 'Content spacing changed in ' + category)
        window.checkLayout()
      }
      await window.checkStartupOrderLayout()
    }
    window.checkStartupOrderLayout = async () => {
      const pageOrder = TABS.filter(tab => tab.implemented).map(tab => tab.id)
      useDataHealth.setState({ startup: { durationMs: 1200, planned: pageOrder.length, timings: [], pageOrder,
        pages: Object.fromEntries(pageOrder.map((page, index) => [page, index === 2
          ? { state: 'failed', reason: 'Provider request timed out. '.repeat(12) + 'DiagnosticDetail'.repeat(40) }
          : { state: index === 1 ? 'loading' : 'ready' }])) },
        startupLoads: { [pageOrder[0]]: { durationMs: 12300, samples: 2 } } })
      choose('diagnostics'); await wait(80)
      const scroll = document.querySelector('[data-startup-order-scroll]')
      const table = scroll.querySelector('table')
      const headers = [...table.querySelectorAll('thead th')]
      check(headers.every(header => header.getBoundingClientRect().height < 40), 'Page load headings wrap into unreadable columns at ' + innerWidth)
      check(headers[1].getBoundingClientRect().width >= 150 && headers[3].getBoundingClientRect().width >= 140, 'Page names or timings squeezed by failure details')
      check([...table.querySelectorAll('tbody th')].every(cell => { const range = document.createRange(); range.selectNodeContents(cell); return range.getBoundingClientRect().height < 20 }), 'Page names wrap vertically')
      check(table.querySelector('tbody td:last-child').textContent.includes('12.3s') && table.textContent.includes('Not measured'), 'Saved and missing timings must remain visible')
      check(table.textContent.includes('DiagnosticDetail'.repeat(40)), 'Failure details were removed')
      check(scroll.scrollHeight > scroll.clientHeight && scroll.clientHeight <= 245, 'Page load list must keep its bounded scroll area')
      const headerTop = table.tHead.getBoundingClientRect().top
      scroll.scrollTop = 100
      check(Math.abs(table.tHead.getBoundingClientRect().top - headerTop) < 2, 'Page load headings must remain visible while scrolling')
      scroll.scrollTop = 0
      window.checkLayout()
      return 'PASS: readable startup columns, long failures, saved timings and sticky scrolling at ' + innerWidth + 'px'
    }
    window.checkController = async () => {
      choose('controller'); await wait(100)
      const panel = document.querySelector('.controller-controls')
      const status = panel.querySelector('[role=status]')
      check(visible(panel) && !visible(document.querySelector('.settings-scroll')), 'Controller category not displayed')
      check(status.textContent.includes('Connect a controller'), 'Disconnected guidance missing')
      window.controllerPad = { index: 0, connected: true, mapping: 'standard', buttons: Array.from({ length: 17 }, () => ({ pressed: false })), axes: [0,0,0,0] }
      await wait(100)
      check(status.textContent.includes('Controller connected'), 'Connection status missing')
      let pageChanges = 0, pickerChanges = 0
      const stop = startControllerNavigation(() => ({ enabled: true, stepPage: () => pageChanges++, togglePicker: () => pickerChanges++ }))
      // Frames can arrive slowly in hidden probe windows: give navigation time to re-baseline after
      // test mode starts, so the held buttons below are new presses rather than part of that baseline.
      clickText(panel, 'Test inputs'); await wait(300)
      window.controllerPad.buttons[4].pressed = true
      window.controllerPad.buttons[9].pressed = true
      window.controllerPad.axes = [0.8, 0, 0, -0.8]
      await wait(300)
      check(panel.hasAttribute('data-controller-test'), 'Test mode did not start')
      check(panel.querySelectorAll('.is-pressed').length >= 7, 'Buttons and sticks must highlight')
      check(pageChanges === 0 && pickerChanges === 0, 'Test input escaped into page navigation')
      window.controllerPad.buttons[1].pressed = true; await wait(300)
      check(!panel.hasAttribute('data-controller-test'), 'B must finish test mode')
      await wait(100)
      check(pageChanges === 0 && pickerChanges === 0, 'Held inputs triggered when leaving test mode')
      window.controllerPad.buttons.forEach(button => button.pressed = false)
      window.controllerPad.axes = [0,0,0,0]; await wait(100)
      window.controllerPad.buttons[5].pressed = true; await wait(100)
      check(pageChanges === 1, 'Normal shoulder navigation did not resume')
      stop()
      clickText(panel, 'Test inputs'); await wait(50)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(50)
      check(!panel.hasAttribute('data-controller-test'), 'Esc must finish test mode')
      window.controllerPad = null; await wait(100)
      check(status.textContent.includes('Connect a controller') && !panel.querySelector('.is-pressed'), 'Disconnect retained stale input')
      window.controllerPad = { connected: true, mapping: '', buttons: [], axes: [] }; await wait(100)
      check(status.textContent.includes('Standard layout required'), 'Unsupported mapping not explained')
      window.controllerPad = null
      clickText(panel, 'Test inputs'); await wait(50)
      choose('workspace'); await wait(50)
      check(!panel.hasAttribute('data-controller-test'), 'Hidden tab retained test capture')
      choose('controller'); await wait(80)
      check(!panel.hasAttribute('data-controller-test'), 'Reopened tab kept test capture')
      return 'PASS: controller status, live buttons/sticks, test isolation, B/Escape exit, navigation recovery, disconnect, unsupported devices and hidden-tab cleanup'
    }
    window.checkControllerLayout = async () => {
      document.getElementById('root').style.cssText = 'display:flex;height:100%;box-sizing:border-box;padding-top:94px;padding-left:64px'
      choose('controller'); await wait(100)
      for (const selector of ['.controller-host', '.controller-controls', '.controller-layout', '.controller-stage', '.controller-map']) {
        const node = document.querySelector(selector)
        check(node.scrollWidth <= node.clientWidth + 1, 'Controller horizontal overflow: ' + selector + ' at ' + innerWidth)
        if (innerWidth >= 1000) check(node.scrollHeight <= node.clientHeight + 1, 'Controller vertical overflow: ' + selector + ' at ' + innerWidth)
      }
      check(document.querySelector('.controller-diagram').getBoundingClientRect().height > 200, 'Diagram collapsed')
      return 'PASS: controller layout at ' + innerWidth + 'x' + innerHeight
    }
    window.finish = () => { stopAppUpdates(); host.unmount(); client.clear() }
  ` }, bundle: true, jsx: 'automatic', write: false, format: 'iife', loader: { '.css': 'empty' }, alias: { '@': join(root, 'src'), '@shared': join(root, 'electron/shared') }, define: { 'process.env.NODE_ENV': '"production"' } })
  const assets = join(root, 'out/renderer/assets')
  const css = (await readdir(assets)).find(file => file.endsWith('.css'))
  assert.ok(css, 'Run the build before this UI probe')
  await writeFile(join(directory, 'theme.css'), await readFile(join(assets, css)))
  await writeFile(join(directory, 'renderer.js'), bundle.outputFiles[0].text)
  await writeFile(join(directory, 'fixture.js'), `
    window.controllerPad = null
    Object.defineProperty(navigator, 'getGamepads', { value: () => window.controllerPad ? [window.controllerPad] : [] })
    Object.defineProperty(document, 'hasFocus', { value: () => true })
    window.renderErrors = []
    addEventListener('error', event => window.renderErrors.push(event.message))
    addEventListener('unhandledrejection', event => window.renderErrors.push(String(event.reason)))
    window.fixtureMcpPolicy = { readOnly: true, requireApproval: true, browserRequireApproval: false }
    window.maintenanceCalls = []
    window.fixtureKeys = { finnhub: false, fmp: false }
    window.syncCommands = []
    window.fixtureLaunchOnStartup = { supported: true, enabled: false }
    window.fixtureLocalAgentActions = []
const localModel = (id, name, rest) => ({ id, name, description: 'Fixture model', installed: false, bytes: 5e9, fit: 'gpu', window: 65536, recommended: false, removable: false, ...rest })
    window.fixtureLocalAgent = { gpu: 'ready', gpuName: 'Fixture GPU', engineInstalled: false, engineVersion: 'b12969', job: null, memory: null, summary: 'The local model runtime is not installed.', models: [
      localModel('Qwen3.5-9B-Q4_K_M', 'Qwen3.5 9B', { tested: true, bytes: 5680522464, window: null, description: 'Q4_K_M · Tested with portfolio queries and tool calls.' }),
      localModel('gemma-4-E4B_q4_0-it', 'Gemma 4 E4B', { tested: true, bytes: 5154941280, window: null, description: 'Q4_0 · Tested with economic data and macro summaries.' }),
      localModel('fixture-9b', 'Fixture 9B', { installed: true }), localModel('fixture-27b', 'Fixture 27B', { fit: 'ram' }), localModel('fixture-99b', 'Fixture 99B', { fit: 'too-big', window: null, problem: 'Needs about 99 GB of memory.' })] }
    window.fixtureIdle = { enabled: true, timeoutMinutes: 5, desktopIdle: false, appIdle: false, lastDesktopActivity: 0, lastMobileActivity: 0, desktopIdleSince: 0, saved: true }
    window.fixtureIdleActivity = 0
    window.fixtureSync = { url: 'https://fixture.convex.cloud', configured: true, signedIn: false, encryptionAvailable: true, state: 'disconnected', pending: false }
    const envelope = data => ({ data, meta: { source: 'UI fixture', fetchedAt: Date.now(), freshness: 'fresh' }, errors: [] })
    window.api = {
      cloudSyncStatus: async () => envelope(window.fixtureSync),
      cloudSyncCommand: async command => {
        window.syncCommands.push(command)
        if (command.type === 'signInGoogle' && window.googleNotConfigured) {
          const message = 'Budget Terminal cloud sign-in is unavailable. Try again later or continue locally.'
          window.fixtureSync = { ...window.fixtureSync, state: 'error', message, signInPending: false }
          return { ...envelope(window.fixtureSync), meta: { freshness: 'failed', failureReason: message } }
        }
        const signedOut = ['disconnect', 'cancelSignIn', 'signInGoogle'].includes(command.type)
        window.fixtureSync = { ...window.fixtureSync, state: signedOut ? 'disconnected' : command.type === 'sync' ? 'conflict' : 'synced', signedIn: !signedOut,
          signInPending: command.type === 'signInGoogle', message: command.type === 'signInGoogle' ? 'Complete Google sign-in in your browser.' : undefined }
        return envelope(window.fixtureSync)
      },
      platform: 'win32', settings: async () => envelope(window.fixtureSettings),
      launchOnStartupStatus: async () => ({ ...window.fixtureLaunchOnStartup }),
      appUpdateStatus: async () => ({ channel: 'source', state: 'current', currentCommit: 'a'.repeat(40), latestCommit: 'a'.repeat(40), checkedAt: null, message: 'Budget Terminal is up to date.', canRestart: false, canCheck: true }),
      onAppUpdateChanged: listener => { window.fixtureUpdateListener = listener; return () => { window.fixtureUpdateListener = undefined } },
      restartToUpdate: async () => { window.fixtureRestarts = (window.fixtureRestarts ?? 0) + 1 },
      checkForUpdates: async () => { window.fixtureUpdateChecks = (window.fixtureUpdateChecks ?? 0) + 1 },
      idleModeStatus: async () => ({ ...window.fixtureIdle }),
      configureIdleMode: async change => {
        window.fixtureIdle = { ...window.fixtureIdle, ...change }
        return { ...window.fixtureIdle }
      },
      idleActivity: async () => { window.fixtureIdleActivity++ },
      onIdleModeChanged: listener => { window.fixtureIdleListener = listener; return () => {} },
      configureLaunchOnStartup: async enabled => {
        window.fixtureLaunchOnStartup = { ...window.fixtureLaunchOnStartup, enabled }
        return { ...window.fixtureLaunchOnStartup }
      },
      localAgentStatus: async () => ({ ...window.fixtureLocalAgent }),
      configureLocalAgent: async command => {
        window.fixtureLocalAgentActions.push(command)
        const job = window.fixtureLocalAgent.job
        if (command.type === 'install') window.fixtureLocalAgent = { ...window.fixtureLocalAgent, engineInstalled: true, summary: 'Ready on Fixture GPU.' }
        if (command.type === 'download') window.fixtureLocalAgent = { ...window.fixtureLocalAgent, job: { kind: 'model', label: 'Downloading ' + window.fixtureLocalAgent.models.find(model => model.id === command.id).name, done: 1e9, total: 5e9, paused: false } }
        if (command.type === 'pause') window.fixtureLocalAgent = { ...window.fixtureLocalAgent, job: { ...job, paused: true } }
        if (command.type === 'use') window.fixtureLocalAgent = { ...window.fixtureLocalAgent, memory: 'idle' }
        if (command.type === 'unload') window.fixtureLocalAgent = { ...window.fixtureLocalAgent, memory: null }
        if (command.type === 'cancel') window.fixtureLocalAgent = { ...window.fixtureLocalAgent, job: null }
        return { ...window.fixtureLocalAgent }
      },
      searchLocalModels: async () => ({ repos: [], files: [] }),
      onLocalAgentChanged: listener => { window.fixtureLocalAgentChanged = listener; return () => {} },
      agentsStatus: async () => ({}),
      marketApiKeys: async () => envelope({ configured: { ...window.fixtureKeys }, encryptionAvailable: true }),
      mutateMarketApiKeys: async request => {
        window.fixtureKeys[request.provider] = request.type === 'save'
        return window.api.marketApiKeys()
      },
      mutateSettings: async mutation => {
        if (window.refuseMutation) throw Error('Fixture save failure')
        if (mutation.type === 'setTime12h') window.fixtureSettings.time12h = mutation.value
        if (mutation.type === 'setMainPage') window.fixtureSettings.mainPage = mutation.id ?? undefined
        if (mutation.type === 'setLabEnabled') {
          const others = window.fixtureSettings.enabledLabs.filter(id => id !== mutation.id)
          window.fixtureSettings.enabledLabs = mutation.enabled ? [...others, mutation.id] : others
        }
        if (mutation.type === 'setTabObscured') {
          const remaining = window.fixtureSettings.obscuredTabs.filter(id => id !== mutation.id)
          window.fixtureSettings.obscuredTabs = mutation.obscured ? [...remaining, mutation.id] : remaining
        }
        return envelope({ ...window.fixtureSettings })
      },
      maintenance: async action => { window.maintenanceCalls.push(action); return envelope({ performed: false, message: 'Fixture action completed' }) },
      onPortfolioChanged: () => () => {}, portfolio: async () => envelope({ portfolios: [], activeId: null, mainId: null, sourcePath: '/private/portfolio.json' }),
      apiUsage: async () => ({ sampledAt: Date.now(), providers: [{ id: 'yahoo', label: 'Yahoo Finance', requestCount: 4, percent: 2, windowSeconds: 60, inFlight: 1, queued: 2, softLimit: 240, throttled: false, cooldownMs: 0 }] }),
      cacheStatus: async () => envelope(window.fixtureCache),
      mcpStatus: async () => ({ available: true, tools: 100, diagnostics: { policy: window.fixtureMcpPolicy, activity: [] } }),
      configureMcp: async policy => {
        if (window.refuseMcpPolicy) throw Error('Fixture permission save failure')
        window.fixtureMcpPolicy = policy
        return window.api.mcpStatus()
      },
      appMetrics: async () => envelope({ memory: [], backup: { state: 'not-created' } }),
    }
  `)
  await writeFile(join(directory, 'index.html'), '<meta charset="utf-8"><link rel="stylesheet" href="theme.css"><style>#root{display:flex;height:100%}</style><div id="root"></div><script src="fixture.js"></script><script src="renderer.js"></script>')
  await writeFile(join(directory, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron')
    app.setPath('userData', ${JSON.stringify(join(directory, 'profile'))})
    app.whenReady().then(async () => {
      const win = new BrowserWindow({ show: false, width: 1600, height: 1000, webPreferences: { backgroundThrottling: false, offscreen: true } })
      win.setContentSize(1600, 1000)
      try {
        await win.loadFile(${JSON.stringify(join(directory, 'index.html'))})
        if (process.env.PAGE_LOAD_ORDER_ONLY) {
          for (const width of [1920, 1366, 1024, 768, 480]) {
            win.setContentSize(width, 900)
            console.log(await win.webContents.executeJavaScript('window.checkStartupOrderLayout()'))
          }
          win.setContentSize(1600, 1000)
          await win.webContents.executeJavaScript('window.checkStartupOrderLayout()')
        } else {
          console.log(await win.webContents.executeJavaScript('window.runProbe()'))
          console.log(await win.webContents.executeJavaScript('window.checkController()'))
          await win.webContents.executeJavaScript('window.checkNavigationSizing()')
        }
        await new Promise(resolve => setTimeout(resolve, 400))
        if (process.env.SETTINGS_SCREENSHOT) {
          for (const category of process.env.PAGE_LOAD_ORDER_ONLY ? ['diagnostics'] : ['controller', 'diagnostics']) {
            await win.webContents.executeJavaScript('document.querySelector(' + JSON.stringify('[data-settings-category="' + category + '"]') + ').click()')
            await new Promise(resolve => setTimeout(resolve, 120))
            if (category === 'diagnostics') {
              await win.webContents.executeJavaScript('document.querySelector("[data-startup-order-scroll]").closest(".settings-card").scrollIntoView({ block: "center" })')
              await new Promise(resolve => setTimeout(resolve, 250))
            }
            require('node:fs').writeFileSync(process.env.SETTINGS_SCREENSHOT.replace(/\\.png$/, '-' + category + '.png'), (await win.webContents.capturePage()).toPNG())
          }
        }
        for (const width of process.env.PAGE_LOAD_ORDER_ONLY ? [] : [1280, 1024, 768, 480]) {
          win.setSize(width, 900)
          await new Promise(resolve => setTimeout(resolve, 120))
          await win.webContents.executeJavaScript('window.checkNavigationSizing()')
          console.log(await win.webContents.executeJavaScript('window.checkLayout()'))
        }
        for (const [width, height] of process.env.PAGE_LOAD_ORDER_ONLY ? [] : [[1600,1000], [1366,768], [1280,800], [1024,768], [480,900]]) {
          win.setContentSize(width, height)
          console.log(await win.webContents.executeJavaScript('window.checkControllerLayout()'))
        }
        await win.webContents.executeJavaScript('window.finish()')
        app.exit(0)
      } catch (error) { console.error(error); app.exit(1) }
    })
  `)
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: directory, LOCALAPPDATA: directory }
  delete env.ELECTRON_RUN_AS_NODE
  const result = await new Promise<{ code: number | null; output: string }>((done, reject) => {
    const child = spawn(createRequire(import.meta.url)('electron'), [...(process.platform === 'linux' && !process.env.DISPLAY ? ['--ozone-platform=headless', '--ozone-override-screen-size=1920,1080', '--disable-gpu'] : []), join(directory, 'main.cjs')], { env, windowsHide: true })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const timer = setTimeout(() => { child.kill(); reject(Error('Settings UI probe timed out')) }, 30000)
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('exit', code => { clearTimeout(timer); done({ code, output }) })
  })
  assert.equal(result.code, 0, result.output)
  console.log(result.output)
} finally { await rm(directory, { recursive: true, force: true }) }
