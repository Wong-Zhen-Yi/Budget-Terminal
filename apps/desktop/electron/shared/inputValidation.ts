/**
 * Pure input validation shared between renderer controls and main-process stores.
 * Keeps React and Electron imports out so offline probes can exercise the exact rules.
 */

/** Generous upper bounds that allow real portfolios while catching billion-dollar typos. */
export const INPUT_LIMITS = {
  shares: 100_000_000,
  price: 1_000_000,
  strike: 1_000_000,
  contracts: 1_000_000,
  money: 100_000_000,
  bill: 10_000_000,
} as const

export type ParsedNumberResult =
  | { ok: true; value: number }
  | { ok: false; empty: boolean; reason: string }

const CURRENCY_PREFIX = /^(US\$|SG\$|HK\$|A\$|C\$|S\$|[$€£¥])\s*/i
const PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/
const GROUPED_THOUSANDS = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?$/

/**
 * Parse a user-typed numeric string without silently turning empty text into 0
 * or misreading European decimal commas (`1.234,56` -> `1.23`).
 */
export function parseStrictNumber(
  raw: string,
  { min = 0, max = Number.POSITIVE_INFINITY, currencyPrefix = '$' }: {
    min?: number; max?: number; currencyPrefix?: string
  } = {},
): ParsedNumberResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, empty: true, reason: 'Empty input reverted — enter 0 to clear.' }
  }

  // A pasted currency label must agree with the denomination of the field.
  const sign = /^[+-]/.test(trimmed) ? trimmed[0] : ''
  const unsigned = trimmed.slice(sign.length).trimStart()
  const currency = unsigned.match(CURRENCY_PREFIX)
  let normalized = trimmed
  if (currency) {
    const canonical = (prefix: string) => prefix.toUpperCase().replace(/^US\$$/, '$').replace(/^SG\$$/, 'S$')
    if (!currencyPrefix || (currency[1] !== '$' && canonical(currency[1]) !== canonical(currencyPrefix))) {
      return { ok: false, empty: false, reason: 'Enter a number in the currency shown, without a currency symbol.' }
    }
    normalized = sign + unsigned.slice(currency[0].length)
  }

  if (!normalized) {
    return { ok: false, empty: true, reason: 'Empty input reverted — enter 0 to clear.' }
  }

  if (/^0[xbo]/i.test(normalized) || /[eE]/.test(normalized)) {
    return { ok: false, empty: false, reason: 'Enter a plain decimal number (no hex or scientific notation).' }
  }

  // Detect European / decimal-comma formats explicitly rather than stripping commas blindly.
  if (normalized.includes(',')) {
    const lastComma = normalized.lastIndexOf(',')
    const lastDot = normalized.lastIndexOf('.')
    if (lastDot === -1 && lastComma === normalized.indexOf(',')) {
      return { ok: false, empty: false, reason: 'Use 1234.56 for decimals or 1234 for whole numbers.' }
    }
    if (lastDot !== -1 && lastComma > lastDot) {
      return { ok: false, empty: false, reason: 'Use a period for decimals (e.g. 1234.56).' }
    }
    if (!GROUPED_THOUSANDS.test(normalized)) {
      return { ok: false, empty: false, reason: 'Use a period for decimals (e.g. 1234.56).' }
    }
    normalized = normalized.replace(/,/g, '')
  }

  if (!PLAIN_NUMBER.test(normalized)) {
    return { ok: false, empty: false, reason: 'Enter a valid number.' }
  }

  const parsed = Number(normalized)
  if (!Number.isFinite(parsed)) {
    return { ok: false, empty: false, reason: 'Enter a finite number.' }
  }

  if (parsed < min) {
    return {
      ok: false,
      empty: false,
      reason: min === 0 ? 'Value cannot be negative.' : `Value must be at least ${min.toLocaleString()}.`,
    }
  }

  if (parsed > max) {
    return {
      ok: false,
      empty: false,
      reason: `Value cannot exceed ${max.toLocaleString()}.`,
    }
  }

  return { ok: true, value: parsed }
}

export type TickerValidationResult =
  | { ok: true; ticker: string }
  | { ok: false; ticker: string; reason: string }

const TICKER_PATTERN = /^[A-Z0-9^][A-Z0-9.=^-]{0,14}$/

/**
 * Soft format validation for ticker symbols. Accepts standard equities (AAPL),
 * share classes (BRK.B), non-US exchange suffixes (D05.SI, 0700.HK), indices (^GSPC),
 * and FX/crypto pairs (BTC-USD, SGD=X), while rejecting punctuation typos and prose.
 */
export function validateTickerSymbol(raw: string): TickerValidationResult {
  const ticker = raw.trim().toUpperCase()
  if (!ticker) {
    return { ok: false, ticker, reason: 'Enter a ticker symbol.' }
  }
  if (ticker.length > 15) {
    return { ok: false, ticker, reason: `${ticker}: ticker must be 15 characters or fewer.` }
  }
  if (!TICKER_PATTERN.test(ticker) || !/[A-Z0-9]/.test(ticker)) {
    return {
      ok: false,
      ticker,
      reason: `${ticker}: use letters, numbers, or . - = ^ only (e.g. AAPL, BRK.B, D05.SI).`,
    }
  }
  return { ok: true, ticker }
}
