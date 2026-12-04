import * as electron from 'electron'
import { createAppMetricsReader } from '../services/appMetrics.js'
import { automaticBackupStatus } from '../services/automaticBackup.js'
import { configureMainDispatchHost, getSharedDispatcher, type RegisterRoute } from '../services/dispatcher.js'

export type RegisterService = RegisterRoute

const readAppMetrics = createAppMetricsReader({
  processes: () => electron.app.getAppMetrics(),
  backup: automaticBackupStatus,
})

/** Register desktop service routes for Electron IPC through the shared main-process dispatcher. */
export function registerServiceHandlers(registerRoute: RegisterService): void {
  configureMainDispatchHost({ readAppMetrics })
  getSharedDispatcher().registerDesktop(registerRoute)
}
