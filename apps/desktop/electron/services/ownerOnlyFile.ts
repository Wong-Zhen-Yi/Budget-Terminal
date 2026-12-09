import { createHash } from 'node:crypto'
import { chmod, writeFile } from 'node:fs/promises'

const OWNER_ONLY = 0o600

/** Copies keep the mode of the original file, so a private folder is not enough. */
export async function keepOwnerOnly(path: string): Promise<void> {
  if (process.platform === 'win32') return
  try {
    await chmod(path, OWNER_ONLY)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'EPERM' && code !== 'EROFS' && code !== 'ENOTSUP') throw error
  }
}

export async function writeOwnerOnly(path: string, contents: string): Promise<void> {
  await writeFile(path, contents, { encoding: 'utf8', mode: OWNER_ONLY })
}

/** One recovery copy per distinct damaged payload. A repeat read does not create another file. */
export async function quarantineDamagedFile(path: string, raw: string): Promise<void> {
  const digest = createHash('sha256').update(raw).digest('hex').slice(0, 16)
  try {
    await writeFile(`${path}.damaged-${digest}`, raw, { encoding: 'utf8', mode: OWNER_ONLY, flag: 'wx' })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EEXIST') throw error
  }
}
