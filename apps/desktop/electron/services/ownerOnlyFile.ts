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
