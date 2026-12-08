const reservedDevice = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/** A save dialog may only start from a file name, never a directory the page chose. */
export function downloadFileName(value: unknown): string {
  const text = typeof value === 'string' ? value : ''
  const base = text.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() ?? ''
  // Windows ignores trailing dots and spaces, and treats CON, AUX, and COM1 as devices.
  const cleaned = base.replace(/[. ]+$/g, '')
  if (!cleaned || cleaned === '.' || cleaned === '..' || reservedDevice.test(cleaned)) return 'download.txt'
  return cleaned.slice(0, 180)
}
