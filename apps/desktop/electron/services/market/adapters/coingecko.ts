import { isCryptoQuoteSymbol, resolveCryptoSpotQuote } from '../../cryptoQuotes.js'
import type { MarketDataAdapter } from '../adapter.js'

export const coinGeckoAdapter: MarketDataAdapter = {
  id: 'coingecko',
  label: 'CoinGecko',
  quotes: [{ basis: 'cryptoSpot', covers: isCryptoQuoteSymbol, resolve: resolveCryptoSpotQuote }],
}
