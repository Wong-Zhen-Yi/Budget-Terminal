import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { ArticlesMutation, ArticlesPayload } from '../shared/articles.js'
import { describeError, failed, ok } from '../shared/envelope.js'
import { articleFieldsSchema, articlesMutationSchema, articlesStrictSchema } from '../shared/savedSchemas.js'
import { withAutomaticBackup } from './automaticBackup.js'
import { keepOwnerOnly, quarantineDamagedFile, writeOwnerOnly } from './ownerOnlyFile.js'

/** The original file stays in place so a damaged library is never uploaded as empty. */
export class ArticlesDamagedError extends Error {
  readonly code = 'ARTICLES_DAMAGED' as const
  constructor() {
    super('The articles file is damaged and was left unchanged. A recovery copy was saved beside it.')
  }
}

export function articlesPath(): string {
  return join(process.env.APPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Roaming'), 'BudgetTerminalElectron', 'articles.json')
}

export async function readArticles(target = articlesPath()): Promise<ArticlesPayload> {
  let raw: string
  try {
    raw = await readFile(target, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { articles: [], sourcePath: target }
    throw error
  }
  await keepOwnerOnly(target)
  try {
    return { ...articlesStrictSchema.parse(JSON.parse(raw)), sourcePath: target }
  } catch (error) {
    if (!(error instanceof SyntaxError) && !(error instanceof z.ZodError)) throw error
    try { await quarantineDamagedFile(target, raw) } catch { /* The original file is still the source of truth. */ }
    throw new ArticlesDamagedError()
  }
}

async function persist(value: unknown, target: string): Promise<void> {
  const parsed = articlesStrictSchema.parse(value)
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  try {
    await writeOwnerOnly(temporary, JSON.stringify(parsed, null, 2))
    await rename(temporary, target)
  } finally {
    await rm(temporary, { force: true })
  }
}

let writes: Promise<unknown> = Promise.resolve()
function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const result = writes.then(run)
  writes = result.catch(() => {})
  return result
}

export function mutateArticles(input: ArticlesMutation, target = articlesPath()): Promise<ArticlesPayload> {
  return enqueue(async () => {
    const mutation = articlesMutationSchema.parse(input)
    const state = await readArticles(target)
    const now = Date.now()
    if (mutation.type === 'add') {
      state.articles.unshift({ ...articleFieldsSchema.parse(mutation), id: randomUUID(), createdAt: now, updatedAt: now, revision: 1 })
    } else {
      const index = state.articles.findIndex(row => row.id === mutation.id)
      if (index < 0) throw new Error('This article no longer exists. Reload the library.')
      const current = state.articles[index]
      if (current.revision !== mutation.revision) throw new Error('This article changed elsewhere. Reload the saved version before editing again.')
      if (mutation.type === 'remove') state.articles.splice(index, 1)
      else state.articles[index] = { ...current, ...articleFieldsSchema.parse(mutation), updatedAt: now, revision: current.revision + 1 }
    }
    await persist({ articles: state.articles }, target)
    return state
  })
}

export function replaceArticles(value: unknown): Promise<void> {
  return enqueue(() => persist(value, articlesPath()))
}

export function validateArticlesImport(value: unknown): void {
  articlesStrictSchema.parse(value)
}

export async function getArticles() {
  try { return ok(await readArticles(), 'articles store') }
  catch (error) { return failed({ articles: [], sourcePath: articlesPath() }, describeError(error), 'articles store') }
}

export async function saveArticles(mutation: ArticlesMutation) {
  return withAutomaticBackup(async () => {
    try { return ok(await mutateArticles(mutation), 'articles store') }
    catch (error) {
      const current = await readArticles().catch(() => ({ articles: [], sourcePath: articlesPath() }))
      return failed(current, describeError(error), 'articles store')
    }
  })
}
