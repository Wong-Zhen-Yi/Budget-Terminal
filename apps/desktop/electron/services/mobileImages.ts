const LARGE_IMAGE_CHARS = 80_000
const MAX_WIDTH = 640
const MAX_CACHED = 60
/** Shrunk images by their original, so a repeated read does not decode the picture again. */
const shrunk = new Map<string, string>()

/** Publisher images can be several megabytes; a phone shows them as small cards. */
export async function shrinkMobileImage(result: unknown): Promise<unknown> {
  const data = (result as { data?: { dataUri?: unknown } } | null)?.data
  const original = data?.dataUri
  if (typeof original !== 'string' || original.length < LARGE_IMAGE_CHARS) return result
  let dataUri = shrunk.get(original)
  if (dataUri === undefined) {
    dataUri = await shrink(original).catch(() => original)
    if (shrunk.size >= MAX_CACHED) shrunk.delete(shrunk.keys().next().value!)
    shrunk.set(original, dataUri)
  }
  return { ...result as object, data: { ...data, dataUri } }
}

async function shrink(original: string) {
  // nativeImage decodes only PNG and JPEG. Other formats stay as they are.
  if (!/^data:image\/(?:png|jpe?g)[;,]/i.test(original)) return original
  const { nativeImage } = await import('electron')
  const image = nativeImage.createFromDataURL(original)
  if (image.isEmpty()) return original
  const sized = image.getSize().width > MAX_WIDTH ? image.resize({ width: MAX_WIDTH, quality: 'good' }) : image
  const smaller = `data:image/jpeg;base64,${sized.toJPEG(75).toString('base64')}`
  return smaller.length < original.length ? smaller : original
}
