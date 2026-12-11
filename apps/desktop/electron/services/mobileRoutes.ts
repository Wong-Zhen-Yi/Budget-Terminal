import { z } from 'zod'
import { CHANNELS, type Envelope, type StoredDataVerification } from '../shared/contract.js'
import { MOBILE_PROGRESS_BATCH } from '../shared/mobileAccess.js'
import { ok } from '../shared/envelope.js'
import { normalizeEtfKey } from '../shared/heatmap.js'
import type { ArticlePdfRequest } from '../shared/articles.js'
import { notificationCommandSchema, type NotificationCommand, type NotificationsState } from '../shared/notifications.js'
import { mobileTelegramCommandSchema, type MobileTelegram, type MobileTelegramCommand } from '../shared/telegram.js'
import type { ServiceOperationName } from '../shared/operationCatalog.js'
import { getSharedDispatcher, type MainDispatcher, type ServiceRoute } from './dispatcher.js'
import { hasRequestSchema, OperationRequestError, parseOperationRequest, redactLocalPaths } from './operationRequests.js'
import { getHeatmapProgress } from './heatmap.js'
import { readPageProgress } from './pageProgress.js'
import { verifyStoredData } from './portfolioStore.js'
import { shrinkMobileImage } from './mobileImages.js'
import { MobileDownload, MobileRequestError } from './mobileHttp.js'
import { readUserDataBackup } from './automaticBackup.js'

const verifyInput = z.object({ kind: z.enum(['portfolio', 'personalFinance']), expected: z.record(z.string(), z.unknown()) }).strict()
const readKey = z.string().min(1).max(100_000)
const progressBatch = z.array(z.object({ key: readKey, since: z.number().optional() })).max(MOBILE_PROGRESS_BATCH)
const articlePdfRequestSchema = z.object({
  all: z.boolean(),
  articles: z.array(z.object({ title: z.string().max(300), html: z.string().min(1).max(8_000_000) })).min(1),
}).refine(request => request.all || request.articles.length === 1, 'Choose one article for a single PDF export.')

export interface MobileRoutesHost {
  dispatcher?: MainDispatcher
  readPageProgress?: (key: string) => unknown
  getHeatmapProgress?: (etf: ReturnType<typeof normalizeEtfKey>) => unknown
  verifyStoredData?: (request: StoredDataVerification) => Promise<boolean>
  notificationsStatus?: () => Promise<Envelope<NotificationsState>>
  notificationsCommand?: (command: NotificationCommand) => Promise<Envelope<NotificationsState>>
  renderArticlePdf?: (html: string) => Promise<Buffer>
  renderMobileArticleArchive?: (articles: ArticlePdfRequest['articles']) => Promise<Buffer>
  readUserDataBackup?: () => Promise<Buffer>
  /** Records authenticated phone use for idle mode; never wakes the desktop UI. */
  noteMobileActivity?: () => void
}

/**
 * Thin Mobile HTTP adapter over the shared main-process dispatcher and declarative operation catalog.
 *
 * Eligible operations come directly from `SERVICE_OPERATIONS[*].transports.mobile` rather than
 * subtracting from MCP routes, and Electron-only host services are injected or lazily loaded so
 * this module runs in offline Node probes without Electron.
 */
export function createMobileRoutes(
  telegram: (command?: MobileTelegramCommand) => Promise<MobileTelegram>,
  host: MobileRoutesHost = {},
) {
  let exportingPdf = false
  const dispatcher = host.dispatcher ?? getSharedDispatcher()
  const pageProgress = host.readPageProgress ?? readPageProgress
  const heatmapProgress = host.getHeatmapProgress ?? getHeatmapProgress
  const verifyData = host.verifyStoredData ?? verifyStoredData
  const readBackup = host.readUserDataBackup ?? readUserDataBackup

  const tools = new Map<string, { operation: ServiceOperationName; route: ServiceRoute }>()
  for (const [operation, route] of dispatcher.routes('mobile')) {
    if (!hasRequestSchema(operation)) throw new Error(`Missing mobile service schema: ${operation}`)
    tools.set(route.spec.channel, { operation, route })
  }

  return async (channel: string, args: unknown[]) => {
    const [value] = args
    const tool = tools.get(channel)
    if (tool) {
      const { operation, route } = tool
      let request: unknown
      try { request = parseOperationRequest(operation, value) } catch (error) {
        throw error instanceof OperationRequestError ? new MobileRequestError(error.message) : error
      }
      const result = redactLocalPaths(await route.run(request))
      return operation === 'newsThumbnail' || operation === 'youtubeThumbnail' ? shrinkMobileImage(result) : result
    }
    switch (channel) {
      case CHANNELS.pageProgress: {
        const key = readKey.safeParse(value)
        return key.success ? pageProgress(key.data) : null
      }
      case 'mobile:progress': {
        // One request covers every loading page, and answers only with previews the phone lacks.
        const batch = progressBatch.safeParse(value)
        if (!batch.success) throw new MobileRequestError('Invalid progress request.')
        return batch.data.flatMap(({ key, since }) => {
          const preview = pageProgress(key) as Envelope<unknown> | null
          return preview && preview.meta?.fetchedAt !== since ? [{ key, preview }] : []
        })
      }
      case CHANNELS.heatmapProgress:
        return typeof value === 'string' && value.length < 50 ? heatmapProgress(normalizeEtfKey(value)) : null
      case CHANNELS.verifyStoredData: {
        const input = verifyInput.safeParse(value)
        return ok(input.success && await verifyData(input.data as unknown as StoredDataVerification).catch(() => false), 'portfolio store')
      }
      case CHANNELS.notificationsStatus: {
        const status = host.notificationsStatus
          ? await host.notificationsStatus()
          : await (await import('./notificationsHost.js')).notificationsStatus()
        return { ...status, data: { ...status.data, setupError: '', storageError: status.data.storageError ? 'Notification storage is unavailable.' : '' } }
      }
      case CHANNELS.notificationsCommand: {
        const input = notificationCommandSchema.safeParse(value)
        if (!input.success) break
        return host.notificationsCommand
          ? host.notificationsCommand(input.data)
          : (await import('./notificationsHost.js')).notificationsCommand(input.data)
      }
      case CHANNELS.exportArticlesPdf: {
        const input = articlePdfRequestSchema.safeParse(value)
        if (!input.success) throw new MobileRequestError('Invalid article PDF request.')
        if (input.data.articles.length > 60) throw new MobileRequestError('The mobile archive supports up to 60 articles. Export a larger library on the computer.', 413)
        if (exportingPdf) throw new MobileRequestError('An article export is already running. Try again when it finishes.', 503)
        exportingPdf = true
        try {
          if (input.data.all) {
            const renderArchive = host.renderMobileArticleArchive ?? (await import('./mobileArticleArchive.js')).renderMobileArticleArchive
            return new MobileDownload(await renderArchive(input.data.articles), 'application/zip')
          }
          const renderPdf = host.renderArticlePdf ?? (await import('./articlePdf.js')).renderArticlePdf
          return new MobileDownload(await renderPdf(input.data.articles[0].html), 'application/pdf')
        } finally { exportingPdf = false }
      }
      case 'mobile:telegram': {
        if (value === undefined) return telegram()
        const input = mobileTelegramCommandSchema.safeParse(value)
        if (!input.success) throw new MobileRequestError('Invalid Telegram setup request.')
        return telegram(input.data)
      }
      case 'mobile:backup':
        return readBackup()
      case 'mobile:activity': {
        // Only the phone page's own input sends this; its polling and event stream never do.
        if (host.noteMobileActivity) host.noteMobileActivity()
        else (await import('./idleMode.js')).noteIdleActivity('mobile')
        return null
      }
    }
    throw new MobileRequestError('This action is available in the desktop application.', 404)
  }
}
