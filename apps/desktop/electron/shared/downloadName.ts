/** A save dialog may only start from a file name, never a directory the page chose. */
export function downloadFileName(value: unknown): string {
  const text = typeof value === 'string' ? value : ''
  const base = text.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() ?? ''
  if (!base || base === '.' || base === '..') return 'download.txt'
  return base.slice(0, 180)
}
