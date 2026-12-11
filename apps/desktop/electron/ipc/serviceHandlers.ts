import * as electron from 'electron'
import { createAppMetricsReader } from '../services/appMetrics.js'
import { automaticBackupStatus } from '../services/automaticBackup.js'
import { configureMainDispatchHost, getSharedDispatcher } from '../services/dispatcher.js'

export type RegisterService = (channel: string, run: (request: unknown) => unknown) => void

const readAppMetrics = createAppMetricsReader({
  processes: () => electron.app.getAppMetrics(),
  backup: automaticBackupStatus,
})

/** Register desktop service routes for Electron IPC through the shared main-process dispatcher. */
export function registerServiceHandlers(registerRoute: RegisterService): void {
  configureMainDispatchHost({ readAppMetrics })
  for (const { spec, run } of getSharedDispatcher().routes('desktop').values()) registerRoute(spec.channel, run)
}
