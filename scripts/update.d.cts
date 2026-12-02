type Current = { status: 'current'; revision: string }
type Ahead = { status: 'ahead'; revision: string; current: string }
type Available = { status: 'available'; revision: string; current: string }
type Updated = { status: 'updated'; revision: string; previous: string }
type Checked = Current | Ahead | Available
type RolledBack = { status: 'rolled-back'; revision: string; previous: string }
type LaunchResult = Checked | Updated | RolledBack | { status: 'failed-before'; revision: string } | { status: 'skipped'; reason: string }

export interface Updater {
  readonly checkout: string
  currentRevision(): Promise<string>
  assertClean(): Promise<void>
  check(): Promise<Checked>
  install(update: Checked): Promise<Current | Ahead | Updated>
  rollback(update: { revision: string; previous: string }): Promise<RolledBack>
}
export function createUpdater(cwd?: string): Updater
export function launchUpdate(options?: { updater?: Updater; directory?: string; env?: Record<string, string | undefined> }): Promise<LaunchResult>
export function rollbackUpdate(update: { revision: string; previous: string }, options?: { updater?: Updater; directory?: string; hold?: boolean }): Promise<RolledBack | { status: 'failed'; reason: string }>
export function updateStateDirectory(env?: Record<string, string | undefined>, platform?: NodeJS.Platform): string
export function readUpdateState(directory?: string): { failed?: string }
export function writeUpdateState(state: { failed?: string }, directory?: string): void
export function updatesSkipped(env?: Record<string, string | undefined>): boolean
export const skipVariable: string
export const reopenMessage: string
export function runUpdate(): Promise<void>
export function updateErrorMessage(error: unknown): string
