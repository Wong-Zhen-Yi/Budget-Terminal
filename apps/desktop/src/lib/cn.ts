export type ClassValue =
  | string
  | number
  | false
  | null
  | undefined
  | readonly ClassValue[]

/** Compose conditional Tailwind class names cleanly without extra dependencies. */
export function cn(...inputs: ClassValue[]): string {
  const classes: string[] = []
  for (const input of inputs) {
    if (!input) continue
    if (typeof input === 'string' || typeof input === 'number') {
      const text = String(input).trim()
      if (text) classes.push(text)
    } else if (Array.isArray(input)) {
      const nested = cn(...input)
      if (nested) classes.push(nested)
    }
  }
  return classes.join(' ')
}
