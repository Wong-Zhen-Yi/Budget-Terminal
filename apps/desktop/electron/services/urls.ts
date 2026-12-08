/** Validate links before handing them to the operating system's browser. */
const hidden = /[\u0000-\u0020\u007f-\u009f\u00a0\u00ad\u061c\u1680\u180e\u2000-\u200f\u2028-\u202e\u202f\u205f\u2060-\u2069\u3000\ufeff]/

/** Controls, Unicode whitespace, and characters that can hide or reorder a link. */
export function urlHasHiddenCharacters(value: string): boolean {
  return hidden.test(value)
}

export function isSafeExternalUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 8192 || urlHasHiddenCharacters(url)) return false
  try {
    const parsed = new URL(url)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password
  } catch {
    return false
  }
}
