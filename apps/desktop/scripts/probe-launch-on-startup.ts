/**
 * Linux launch on startup: the systemd --user unit Settings writes for the headless phone
 * server, plus the legacy XDG autostart entry still recognised as on. Runs in a scratch
 * XDG_CONFIG_HOME, never your real profile.
 *
 *   npm run probe:launch-on-startup --workspace budget-terminal-desktop
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { autostartEnabled, autostartFile, execLine, setAutostart } from '../electron/services/linuxAutostart.js'
import {
  BACKGROUND_SERVICE_NAME,
  backgroundServiceEnabled,
  backgroundServiceFile,
  backgroundServiceUnit,
  backgroundServiceWantsLink,
  disableBackgroundServiceFiles,
  enableBackgroundServiceFiles,
  execStartLine,
  installBackgroundService,
  uninstallBackgroundService,
} from '../electron/services/linuxBackgroundService.js'

const scratch = mkdtempSync(join(tmpdir(), 'bt-autostart-'))
const home = join(scratch, 'home')
const env = { XDG_CONFIG_HOME: join(scratch, 'config') }
try {
  const file = autostartFile(env, home)
  assert.equal(file, join(scratch, 'config', 'autostart', 'budget-terminal.desktop'))
  assert.equal(autostartFile({ XDG_CONFIG_HOME: 'relative' }, '/home/nobody'), join('/home/nobody', '.config', 'autostart', 'budget-terminal.desktop'))

  const command = { path: '/opt/My Apps/electron', args: ['/home/me/100% "real" $dir\\app'], icon: '/home/me/icon.png' }
  assert.equal(execLine(command), String.raw`"/opt/My Apps/electron" "/home/me/100%% \\"real\\" \\$dir\\\\app"`)

  assert.equal(autostartEnabled(file, command), false, 'no entry must read as off')
  setAutostart(file, true, 'Budget Terminal', command)
  const text = readFileSync(file, 'utf8')
  assert.match(text, /^\[Desktop Entry\]\nType=Application\nName=Budget Terminal\n/)
  assert.match(text, /\nTerminal=false\n/)
  assert.equal(autostartEnabled(file, command), true, 'written entry must read as on')
  assert.equal(autostartEnabled(file, { ...command, args: ['/elsewhere'] }), false, 'another checkout must read as off')

  writeFileSync(file, text.replace('X-GNOME-Autostart-enabled=true', 'X-GNOME-Autostart-enabled=false'))
  assert.equal(autostartEnabled(file, command), false, 'GNOME Tweaks off switch must read as off')
  writeFileSync(file, text + 'Hidden=true\n')
  assert.equal(autostartEnabled(file, command), false, 'KDE Hidden entry must read as off')

  setAutostart(file, true, 'Budget Terminal', command)
  assert.equal(autostartEnabled(file, command), true, 're-enabling must clear desktop off switches')
  setAutostart(file, false, 'Budget Terminal', command)
  assert.equal(autostartEnabled(file, command), false, 'disabling must remove the entry')
  setAutostart(file, false, 'Budget Terminal', command)

  // systemd --user unit for the headless phone server at sign-in.
  const serviceCommand = {
    path: '/opt/My Apps/electron',
    args: ['/home/me/Budget Terminal/apps/desktop', '--background'],
    workingDirectory: '/home/me/budget-terminal/apps/desktop',
  }
  const unitText = backgroundServiceUnit(serviceCommand)
  assert.match(unitText, /^\[Unit\]\nDescription=Budget Terminal phone server\n/)
  assert.match(unitText, /\nRestart=on-failure\n/)
  assert.match(unitText, /\nStartLimitBurst=3\n/)
  assert.match(unitText, /\nWantedBy=default\.target\n/)
  assert.match(unitText, /\nWorkingDirectory=\/home\/me\/budget-terminal\/apps\/desktop\n/)
  assert.match(unitText, /\nExecStart="\/opt\/My Apps\/electron" "\/home\/me\/Budget Terminal\/apps\/desktop" "--background"\n/)
  assert.equal(execStartLine(serviceCommand), '"/opt/My Apps/electron" "/home/me/Budget Terminal/apps/desktop" "--background"')
  assert.doesNotMatch(
    backgroundServiceUnit({ ...serviceCommand, workingDirectory: '/home/me/Budget Terminal/apps/desktop' }),
    /WorkingDirectory=/,
    'WorkingDirectory with spaces must be omitted so systemd does not reject the unit',
  )
  const escaped = {
    path: '/opt/My Apps/electron',
    args: ['/home/me/100% "real" $dir\\app', '--background'],
    workingDirectory: '/home/me/budget%terminal/$app',
  }
  assert.equal(
    execStartLine(escaped),
    String.raw`"/opt/My Apps/electron" "/home/me/100%% \"real\" $$dir\\app" "--background"`,
  )
  assert.match(
    backgroundServiceUnit(escaped),
    /\nWorkingDirectory=\/home\/me\/budget%%terminal\/\$\$app\n/,
    'WorkingDirectory must double % and $ so systemd does not expand them',
  )

  // systemd is Linux only, and Windows refuses its links without extra rights.
  if (process.platform === 'win32') console.log('SKIP: systemd unit install and removal (not available on Windows)')
  else {
    assert.equal(backgroundServiceEnabled(env, home, serviceCommand), false, 'no unit must read as off')
    enableBackgroundServiceFiles(env, home, serviceCommand)
    assert.equal(backgroundServiceFile(env, home), join(scratch, 'config', 'systemd', 'user', BACKGROUND_SERVICE_NAME))
    assert.ok(existsSync(backgroundServiceWantsLink(env, home)), 'enable must link default.target.wants')
    assert.equal(backgroundServiceEnabled(env, home, serviceCommand), true, 'written unit must read as on')
    assert.equal(
      backgroundServiceEnabled(env, home, { ...serviceCommand, args: ['/elsewhere', '--background'] }),
      false,
      'another checkout must read as off',
    )
    disableBackgroundServiceFiles(env, home)
    assert.equal(backgroundServiceEnabled(env, home, serviceCommand), false, 'disable must remove the unit')

    const calls: string[][] = []
    installBackgroundService(serviceCommand, args => {
      calls.push(args)
      return { status: 0, stderr: '' }
    }, env, home)
    assert.equal(backgroundServiceEnabled(env, home, serviceCommand), true, 'install must leave the unit enabled')
    assert.deepEqual(calls, [
      ['daemon-reload'],
      ['enable', BACKGROUND_SERVICE_NAME],
      ['start', BACKGROUND_SERVICE_NAME],
    ], 'install must reload, enable for login, and start now')

    uninstallBackgroundService(args => {
      calls.push(args)
      return { status: 0, stderr: '' }
    }, env, home)
    assert.equal(backgroundServiceEnabled(env, home, serviceCommand), false, 'uninstall must remove the unit')
    assert.deepEqual(calls.slice(3), [
      ['disable', '--now', BACKGROUND_SERVICE_NAME],
      ['daemon-reload'],
    ], 'uninstall must stop and reload')
  }

  console.log('launch on startup probe passed')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
