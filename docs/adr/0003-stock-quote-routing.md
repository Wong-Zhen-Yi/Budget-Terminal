# 0003 Stock quotes: Finnhub only for the current session, then Hyperliquid perps, then Yahoo

- Status: Accepted (2026-12-01)
- Where: `electron/services/finnhubQuotes.ts`, `electron/services/yahoo/quotes.ts`, `electron/services/quoteRouter.ts` (live-route check and merged live stream),
  `docs/public-data-routing.md`, `docs/finnhub-streaming.md`, `probe:finnhub`

## Decision
With a Finnhub key saved, a Finnhub quote is used only when it carries a trade from the session
in progress (regular, pre-market from 04:00 New York, or post-market after 16:00). Otherwise,
including overnight, weekends and holidays, mapped stocks use Hyperliquid equity-perp marks, then
Yahoo. During regular hours a failed Finnhub request keeps a stock quote rather than switching to
a perp. Perp marks are labelled as perps (USD perpetual mark, rolling 24-hour change) and are
never spliced with exchange-stock candles or returns; charts fall back to Yahoo for a whole series.

## Why
Finnhub repeats the previous close outside the session, which hid live pre-market moves that the
perp market already showed.
