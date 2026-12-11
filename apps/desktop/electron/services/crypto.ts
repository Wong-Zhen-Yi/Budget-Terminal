import { progressiveAll, publishPageProgress } from './pageProgress.js'
import { CHANNELS } from '../shared/contract.js'
import type {
  CryptoFearGreed,
  CryptoGlobalMarket,
  CryptoHeatmapPayload,
  CryptoHeatmapTile,
  CryptoPayload,
  CryptoQuote,
  CryptoStage,
  CryptoStageStatus,
  EnvelopeError,
  NewsArticle,
  HyperliquidPayload,
} from '../shared/contract.js'
import {
  CRYPTO_HEATMAP_LIMIT,
  CRYPTO_NEWS_CANDIDATE_LIMIT,
  CRYPTO_NEWS_FEEDS,
  CRYPTO_NEWS_FOCUS_TICKERS,
  CRYPTO_NEWS_LIMIT,
  CRYPTO_TICKERS,
  PROXY_TICKERS,
  fearGreedStamp,
  firstNumber,
  localIsoSeconds,
  rankSortValue,
} from '../shared/crypto.js'
import { describeError, err } from '../shared/envelope.js'
import { dedupeArticles, normalizeTickerUniverse } from '../shared/news.js'
import { cache, TTL } from './cache.js'
import { loadFeed } from './news/feeds.js'
import { getCompanySummary, getExchangeQuote, getPerpetualQuote, getRecentBars } from './market/index.js'
import { trackApiRequest } from './apiUsage.js'
import { coinGeckoClient } from './coingecko.js'
import { hyperliquidClient } from './hyperliquid.js'
import { equityMarket } from '../shared/equityMarkets.js'
import { observeSource } from './sourceHealth.js'
import { hyperliquidEquities } from './hyperliquidEquities.js'
import { markCryptoPerpetuals } from '../shared/hyperliquid.js'
import { CRYPTO_MARKETS_URL, fetchCoinGeckoQuotes } from './cryptoQuotes.js'

/**
 * The Crypto page's data, ported from `CryptoMarketWorker` (`workers/crypto.py`).
 *
 * Independent stages load the heatmap, quotes, global/Fear & Greed strip, news, and
 * Hyperliquid perpetuals concurrently. The progress map keeps feed failures visible
 * while the healthy panels remain usable, including during startup preloading.
 *
 * CoinGecko has its own endpoint cache, pacing and enforced cooldown, shared with
 * BMNR. Coin prices use only CoinGecko and labelled Hyperliquid perpetuals. Stock
 * proxies use Hyperliquid equity perps with Yahoo fallback, never Finnhub.
 * Alternative.me has an independent budget.
 */

export const CRYPTO_SOURCE = 'crypto market'
export const COINGECKO_SOURCE = 'CoinGecko'
export const CRYPTO_FEAR_GREED_SOURCE = 'Alternative.me'
const YAHOO_SOURCE = 'Yahoo Finance'

const GLOBAL_URL = 'https://api.coingecko.com/api/v3/global'
const FEAR_GREED_URL = 'https://api.alternative.me/fng/?limit=1'

/** The reference's own agent string, `'BudgetTerminal/1.0 crypto-page'`. */
const HEADERS = {
  'User-Agent': 'BudgetTerminal/1.0 crypto-page',
  Accept: 'application/json, text/plain, */*',
}

/** `timeout=12` on every one of the worker's `requests.get` calls. */
const TIMEOUT_MS = 12_000

interface CoinGeckoRow {
  id?: unknown
  symbol?: unknown
  name?: unknown
  current_price?: unknown
  price_change_percentage_24h?: unknown
  price_change_percentage_24h_in_currency?: unknown
  market_cap?: unknown
  market_cap_rank?: unknown
  total_volume?: unknown
}

async function getJson(url: string): Promise<unknown> {
  if (url.startsWith('https://api.coingecko.com/')) return coinGeckoClient.getJson(url)
  const providerId = url.startsWith('https://api.coingecko.com/')
    ? 'coingecko'
    : 'alternative'
  return trackApiRequest(providerId, async () => {
    const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response.json()
  })
}

/* ------------------------------------------------------------------ stage 1 */

/** `_fetch_top_crypto_heatmap`: the 30 largest coins by market cap. */
async function fetchCoinGeckoTiles(): Promise<CryptoHeatmapTile[]> {
  const body = await getJson(CRYPTO_MARKETS_URL)
  const rows = Array.isArray(body) ? (body as CoinGeckoRow[]) : []

  const tiles: CryptoHeatmapTile[] = []
  rows.slice(0, CRYPTO_HEATMAP_LIMIT).forEach((row, index) => {
    if (!row || typeof row !== 'object') return
    const symbol = String(row.symbol ?? '').trim().toUpperCase()
    if (!symbol || firstNumber(row.current_price) === null) return
    const name = String(row.name ?? '').trim()
    const rank = firstNumber(row.market_cap_rank, index + 1)
    tiles.push({
      rank: rank === null ? index + 1 : Math.trunc(rank),
      symbol,
      name: name || symbol,
      price: firstNumber(row.current_price),
      changePct: firstNumber(
        row.price_change_percentage_24h_in_currency,
        row.price_change_percentage_24h,
      ),
      marketCap: firstNumber(row.market_cap),
      volume: firstNumber(row.total_volume),
      source: COINGECKO_SOURCE,
    })
  })
  return tiles
}

/** CoinGecko supplies rankings; unavailable coverage stays visible in Settings. */
export async function fetchTopTiles(): Promise<CryptoHeatmapTile[]> {
  return fetchCoinGeckoTiles()
}

/** `_build_heatmap_payload`: normalise, cap at 30 and attach coverage. */
function buildHeatmapPayload(tiles: CryptoHeatmapTile[], updatedAt: string): CryptoHeatmapPayload {
  const normalized = tiles.slice(0, CRYPTO_HEATMAP_LIMIT).map((tile, index) => ({
    rank: tile.rank || index + 1,
    symbol: String(tile.symbol ?? '').trim().toUpperCase(),
    name: String(tile.name || tile.symbol || '').trim(),
    price: firstNumber(tile.price),
    changePct: firstNumber(tile.changePct),
    marketCap: firstNumber(tile.marketCap),
    volume: firstNumber(tile.volume),
    source: tile.source || COINGECKO_SOURCE,
  }))
  return {
    tiles: normalized,
    coverage: { loaded: normalized.length, total: CRYPTO_HEATMAP_LIMIT },
    updatedAt,
  }
}

/**
 * `_build_heatmap_from_quotes`: the five-tile stand-in when the Top 30 call failed but
 * the quote stage came back. Ranked 1-5 by the tuple's own order, not by market cap.
 */
function buildHeatmapFromQuotes(quotes: Record<string, CryptoQuote>): CryptoHeatmapTile[] {
  const tiles: CryptoHeatmapTile[] = []
  CRYPTO_TICKERS.forEach((entry, index) => {
    const quote = quotes[entry.label]
    if (!quote || quote.price === null) return
    tiles.push({
      rank: index + 1,
      symbol: entry.label,
      name: entry.name,
      price: firstNumber(quote.price),
      changePct: firstNumber(quote.changePct),
      marketCap: firstNumber(quote.marketCap),
      volume: firstNumber(quote.volume),
      source: quote.source || YAHOO_SOURCE,
    })
  })
  return tiles
}

/* ------------------------------------------------------------------ stage 2 */

interface RawQuote {
  volumeSource?: string
  marketCapSource?: string
  metadataAsOf?: number
  price: number | null
  changePct: number | null
  volume: number | null
  marketCap: number | null
  source: string
}

const EMPTY_QUOTE: RawQuote = {
  price: null,
  changePct: null,
  volume: null,
  marketCap: null,
  source: YAHOO_SOURCE,
}

/** Stock metadata has its own cache; a fresh perpetual mark never refreshes it. */
export async function fetchMappedProxyQuote(symbol: string, force = false): Promise<RawQuote> {
  const [quote, metadata] = await Promise.allSettled([
    fetchProxyPrice(symbol, force),
    cache.resolveWithStaleFallback(`crypto:proxy-metadata:v1:${symbol}`, 15 * 60_000, async () => {
      const summary = await getCompanySummary(symbol, ['price', 'summaryDetail'])
      const marketCap = firstNumber(summary?.price?.marketCap, summary?.summaryDetail?.marketCap, summary?.summaryDetail?.totalAssets)
      const volume = firstNumber(summary?.price?.regularMarketVolume)
      if (marketCap === null && volume === null) throw new Error(`No Yahoo metadata for ${symbol}.`)
      return { marketCap, volume, asOf: Date.now() }
    }, { force }),
  ])
  if (metadata.status === 'rejected') observeSource({ fetchedAt: Date.now(), stale: false, fromCache: false,
    failures: [`${symbol}: Yahoo stock volume/market cap unavailable. ${describeError(metadata.reason)}`] })
  if (quote.status === 'rejected') observeSource({ fetchedAt: Date.now(), stale: false, fromCache: false,
    failures: [`${symbol}: Price unavailable. ${describeError(quote.reason)}`] })
  const snapshot = metadata.status === 'fulfilled' ? metadata.value.value : undefined
  return { price: quote.status === 'fulfilled' ? quote.value.price : null,
    changePct: quote.status === 'fulfilled' ? quote.value.change : null,
    source: quote.status === 'fulfilled' ? quote.value.source ?? YAHOO_SOURCE : YAHOO_SOURCE,
    marketCap: snapshot?.marketCap ?? null, volume: snapshot?.volume ?? null,
    volumeSource: 'Yahoo Finance stock volume (shares)', marketCapSource: YAHOO_SOURCE, metadataAsOf: snapshot?.asOf }
}

/** Keep Crypto's proxies independent of the shared Finnhub-first stock path. */
async function fetchProxyPrice(symbol: string, force: boolean) {
  try {
    return await getPerpetualQuote(symbol, force)
  } catch (error) {
    const fallback = await getExchangeQuote(symbol, force)
    observeSource({ fetchedAt: Date.now(), stale: fallback.stale, fromCache: fallback.fromCache,
      failures: [`${symbol}: Hyperliquid unavailable; using Yahoo stock quote. ${describeError(error)}`],
      sources: ['Yahoo stock quote fallback'] })
    return { ...fallback.value, source: 'Yahoo Finance (Hyperliquid fallback)' }
  }
}

/** Stock proxies use Hyperliquid/Yahoo; ETF prices and metadata use Yahoo. */
async function fetchYahooQuote(symbol: string, force = false): Promise<RawQuote> {
  if (equityMarket(symbol)) return fetchMappedProxyQuote(symbol, force)
  const result: RawQuote = { ...EMPTY_QUOTE }
  try {
    const chart = await getRecentBars(symbol, 7)
    const closes = chart.quotes
      .map((row) => row.close)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    if (closes.length >= 1) result.price = closes[closes.length - 1]
    if (closes.length >= 2 && closes[closes.length - 2] !== 0) {
      const previous = closes[closes.length - 2]
      result.changePct = ((closes[closes.length - 1] - previous) / previous) * 100
    }
    const volumes = chart.quotes
      .map((row) => row.volume)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    if (volumes.length >= 1) result.volume = volumes[volumes.length - 1]
  } catch {
    /* `logger.info` in the reference; the row stays null and the cell reads `--`. */
  }

  try {
    const summary = await getCompanySummary(symbol, ['price', 'summaryDetail'])
    result.price = firstNumber(result.price, summary?.price?.regularMarketPrice)
    result.marketCap = firstNumber(
      summary?.price?.marketCap,
      summary?.summaryDetail?.marketCap,
      summary?.summaryDetail?.totalAssets,
    )
  } catch {
    /* Market cap simply stays null. */
  }
  return result
}

/** Coin prices use CoinGecko spot data or explicitly labelled Hyperliquid perps. */
async function fetchQuotes(force: boolean, perpetuals: Promise<HyperliquidPayload | null>): Promise<Record<string, CryptoQuote>> {
  const [coins, markets, proxies] = await Promise.all([
    fetchCoinGeckoQuotes().catch(() => ({} as Record<string, RawQuote>)),
    perpetuals,
    Promise.all(PROXY_TICKERS.map(entry => fetchYahooQuote(entry.symbol, force))),
  ])
  const rows: Record<string, CryptoQuote> = {}
  for (const entry of CRYPTO_TICKERS) {
    const spot = coins[entry.label]
    const perp = spot?.price == null ? markets?.markets.find(row => row.symbol === entry.label) : undefined
    rows[entry.label] = {
      ...entry,
      price: spot?.price ?? perp?.markPrice ?? null,
      // Keep price and change on the same instrument even when metadata is incomplete.
      changePct: spot?.price != null ? spot.changePct : perp?.changePct ?? null,
      volume: spot?.volume ?? perp?.volume24hUsd ?? null,
      marketCap: spot?.marketCap ?? null,
      source: spot?.price != null ? COINGECKO_SOURCE : perp ? 'Hyperliquid crypto perp' : 'Hyperliquid / CoinGecko (unavailable)',
      volumeSource: spot?.volume != null ? COINGECKO_SOURCE : perp ? 'Hyperliquid perpetual 24h volume (USD)' : undefined,
      marketCapSource: spot?.marketCap != null ? COINGECKO_SOURCE : undefined,
    }
  }
  PROXY_TICKERS.forEach((entry, index) => { rows[entry.label] = { ...entry, ...proxies[index] } })
  return rows
}

/* ------------------------------------------------------------------ stage 3 */

/** `_fetch_global_market`. */
async function fetchGlobalMarket(): Promise<CryptoGlobalMarket> {
  const body = (await getJson(GLOBAL_URL)) as { data?: Record<string, unknown> }
  const data = body?.data ?? {}
  const totalCap = data.total_market_cap as Record<string, unknown> | undefined
  const totalVolume = data.total_volume as Record<string, unknown> | undefined
  const percentages = data.market_cap_percentage as Record<string, unknown> | undefined
  return {
    marketCap: firstNumber(totalCap?.usd),
    volume24h: firstNumber(totalVolume?.usd),
    changePct: firstNumber(data.market_cap_change_percentage_24h_usd),
    btcDominance: firstNumber(percentages?.btc),
  }
}

/**
 * `_fetch_crypto_fear_greed`. This is alternative.me's crypto index and has nothing to do
 * with the CNN equity index the Pre-Market page reads — different scale, different source,
 * different cadence, and the two panels routinely disagree.
 */
async function fetchCryptoFearGreed(): Promise<CryptoFearGreed> {
  const body = (await getJson(FEAR_GREED_URL)) as { data?: Array<Record<string, unknown>> }
  const latest = body?.data?.[0] ?? {}
  return {
    value: firstNumber(latest.value),
    classification: String(latest.value_classification ?? '') || '--',
    timestamp: fearGreedStamp(latest.timestamp),
    source: CRYPTO_FEAR_GREED_SOURCE,
  }
}

/* ------------------------------------------------------------------ stage 4 */

/**
 * `_fetch_news` -> `fetch_keyless_crypto_news`: the four crypto-native RSS feeds, merged,
 * deduped and ranked by score then recency, capped at ten.
 *
 * This reuses the News page's own feed loader, so the crypto feeds get the same browser
 * user-agent retry, the same HTML-interstitial guard and the same 24h-capped stale
 * fallback. Like the News page's Market lane, and for the same reason, it stays outside
 * `paced()`.
 */
async function fetchCryptoNews(force: boolean): Promise<{ articles: NewsArticle[]; errors: EnvelopeError[] }> {
  const universe = normalizeTickerUniverse(CRYPTO_NEWS_FOCUS_TICKERS)
  const outcomes = await Promise.all(
    CRYPTO_NEWS_FEEDS.map((feed) => loadFeed(feed, universe, force)),
  )

  const merged: NewsArticle[] = []
  const errors: EnvelopeError[] = []
  for (const outcome of outcomes) {
    merged.push(...outcome.articles)
    if (outcome.status !== 'fresh') {
      errors.push(err(outcome.feed.source, outcome.reason, 'cryptoNews', 'Crypto News Feed'))
    }
  }

  const ranked = dedupeArticles(merged)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.publishedAt - a.publishedAt)
    .slice(0, CRYPTO_NEWS_CANDIDATE_LIMIT)

  return { articles: ranked.slice(0, CRYPTO_NEWS_LIMIT), errors }
}

/* -------------------------------------------------------------- the payload */

export interface CryptoFetchResult {
  payload: CryptoPayload
  errors: EnvelopeError[]
}

/** The block labels the page's `warningOf` looks each stage's failure up by. */
const STAGE_LABELS: Record<CryptoStage, string> = {
  heatmap: 'Top 30 Cryptocurrencies',
  quotes: 'Watchlist / Movers',
  market: 'Market Status',
  news: 'Crypto News Feed',
  hyperliquid: 'Hyperliquid Perpetuals',
}

async function fetchCrypto(force: boolean): Promise<CryptoFetchResult> {
  const fetchedAt = localIsoSeconds()
  const progress: Record<CryptoStage, CryptoStageStatus> = {
    heatmap: 'unavailable',
    quotes: 'unavailable',
    market: 'unavailable',
    news: 'unavailable',
    hyperliquid: 'unavailable',
  }
  const errors: EnvelopeError[] = []

  const stageError = (stage: CryptoStage, reason: string) => {
    errors.push(err(CRYPTO_SOURCE, reason, 'crypto', STAGE_LABELS[stage]))
  }

  const perpetuals = hyperliquidClient.getMarkets().catch((error) => {
    stageError('hyperliquid', describeError(error))
    return null
  })
  const [tiles, quotes, market, news, hyperliquid] = await progressiveAll([
    fetchTopTiles().catch((error) => {
      stageError('heatmap', describeError(error))
      return [] as CryptoHeatmapTile[]
    }),
    fetchQuotes(force, perpetuals).catch((error) => {
      stageError('quotes', describeError(error))
      return {} as Record<string, CryptoQuote>
    }),
    // Keep independent failures visible while preserving the healthy metric.
    Promise.all([
      fetchGlobalMarket().catch((error) => {
        stageError('market', `CoinGecko global: ${describeError(error)}`)
        return null
      }),
      fetchCryptoFearGreed().catch((error) => {
        stageError('market', `Fear & Greed: ${describeError(error)}`)
        return null
      }),
    ]),
    fetchCryptoNews(force).catch((error) => {
      stageError('news', describeError(error))
      return { articles: [] as NewsArticle[], errors: [] as EnvelopeError[] }
    }),
    perpetuals,
  ], ([tiles, quotes, market, news, hyperliquid]) => publishPageProgress({ fetchedAt, heatmap: buildHeatmapPayload(tiles ?? [], fetchedAt), quotes: quotes ?? {}, global: market?.[0] ?? null, fearGreed: market?.[1] ?? null, news: news?.articles ?? [], hyperliquid: hyperliquid ?? null, progress }, 'Crypto sources', errors, CHANNELS.crypto))

  let heatmap = buildHeatmapPayload(tiles, fetchedAt)
  const missingQuotes = [...CRYPTO_TICKERS, ...PROXY_TICKERS].filter(entry => quotes[entry.label]?.price == null)
  if (!missingQuotes.length) progress.quotes = 'loaded'
  else stageError('quotes', `Quotes unavailable: ${missingQuotes.map(entry => entry.label).join(', ')}`)

  // Last resort: display available watchlist coins, but retain incomplete coverage.
  if (!heatmap.tiles.length) {
    const fallback = buildHeatmapPayload(buildHeatmapFromQuotes(quotes), fetchedAt)
    if (fallback.tiles.length) {
      heatmap = fallback
    }
  }
  if (heatmap.tiles.length === CRYPTO_HEATMAP_LIMIT) progress.heatmap = 'loaded'
  else stageError('heatmap', `Only ${heatmap.tiles.length}/${CRYPTO_HEATMAP_LIMIT} cryptocurrencies available.`)

  const [globalMarket, fearGreed] = market
  if (globalMarket?.marketCap != null && globalMarket.volume24h != null && fearGreed?.value != null) progress.market = 'loaded'
  else stageError('market', 'Global market or Fear & Greed data is incomplete.')

  if (news.articles.length) progress.news = 'loaded'
  else if (!errors.some((entry) => entry.symbol === STAGE_LABELS.news)) {
    stageError('news', 'No crypto news feed articles returned.')
  }
  errors.push(...news.errors)
  if (hyperliquid) progress.hyperliquid = 'loaded'

  return {
    payload: {
      fetchedAt,
      heatmap,
      quotes,
      global: globalMarket,
      fearGreed,
      news: news.articles,
      hyperliquid,
      progress,
    },
    errors,
  }
}

/**
 * One cached load of the whole page.
 *
 * Automatic refreshes and tab revisits respect the one-minute cache to conserve
 * provider requests. Manual Refresh bypasses the page cache; CoinGecko's endpoint
 * cache and cooldown still apply.
 */
export function getCrypto(force = false): Promise<CryptoFetchResult> {
  return cache
    .resolve('crypto:page:hyperliquid-coingecko-v5', TTL.crypto, () => fetchCrypto(force), { force })
    .then((result) => {
      const live = hyperliquidEquities.getCryptoMarkets()
      return live ? { ...result.value, payload: markCryptoPerpetuals(result.value.payload, live) } : result.value
    })
}

/** Ranking helper the probe asserts against; the page renders `heatmap.tiles` in order. */
export function sortTilesByRank(tiles: CryptoHeatmapTile[]): CryptoHeatmapTile[] {
  return [...tiles].sort((a, b) => rankSortValue(a.rank) - rankSortValue(b.rank))
}
