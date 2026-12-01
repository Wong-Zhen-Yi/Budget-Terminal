# Finnhub live stock quotes

When a Finnhub key is saved in Settings, the Electron main process opens one
authenticated trade WebSocket for stock symbols requested by the app. Startup
loading still runs for every implemented page. Received trades update the existing
quote cache and renderer subscription, including portfolio prices, company pages,
screen marks and chart price statistics. Historical candles are unchanged.

The REST quote supplies an initial price and the previous-close reference. Before
the next session opens, its current price is the last session's close; this is the
reference for pre-market changes, rather than the older `pc` field. New York dates
handle daylight saving time and gaps between sessions. Periodic REST refreshes
update the reference but cannot overwrite a newer trade with an older close.

## Session coverage and fallback

Finnhub supplies a stock's price only while it has data from the session in
progress: a trade from today's pre-market or regular session (from 04:00 New York
time), or a post-market trade after 16:00. Before the open, after the close,
overnight, at weekends and on weekday holidays, REST repeats the last regular
close. Until a current trade arrives, the stock uses the providers that apply
without a key: Hyperliquid equity perp marks for mapped stocks (24-hour change
basis), then Yahoo. Screen marks follow the same rule, Hyperliquid stream marks
reach the app for those stocks, and Finnhub does not push its repeated close over
them. When a current Finnhub trade arrives, Finnhub takes over again. This is
expected routing, not a failure, so it adds no diagnostic.

During regular hours, a failed Finnhub refresh still keeps the last Finnhub quote
(marked stale) or a Yahoo stock quote rather than a perp mark. Outside regular
hours, a failure with no saved Finnhub quote uses perps, then Yahoo.

Saved stock tickers across every portfolio are loaded before scheduling startup
quotes. Portfolio edits, imports, cloud restores and external store changes refresh
these priorities automatically. Ticker aliases share one priority and subscription;
crypto and unsupported symbols keep their existing providers.

The Crypto page is entirely independent of Finnhub, including its stock and ETF
proxy rows. Coins use CoinGecko spot data with labelled Hyperliquid perp fallbacks.
Mapped stock proxies use Hyperliquid equity perps with Yahoo stock fallback; ETFs
and stock metadata use Yahoo. Crypto does not publish Finnhub visibility hints or
consume Finnhub live quotes. Other pages and saved portfolios can still use Finnhub.

Heatmap and Semiconductors use Yahoo Finance and labelled Hyperliquid equity
perpetual marks. Their startup loads, manual refreshes and live price updates
leave Finnhub request and subscription capacity available for portfolio tracking.

Subscriptions are capped at 50 unique upstream symbols on one socket. Portfolio
symbols stay subscribed continuously when they fit; spare slots rotate through
other requested stocks every 30 seconds. Visible-page stocks pin into spare slots before background rotation. Portfolios larger than 50 unique supported
stocks rotate among themselves before background symbols receive any slots.
Symbols outside the current batch retain their last known stock quote.

Portfolio REST requests jump ahead of queued background requests, and automatic
polling checks due portfolio references first, then visible-page stocks. Two requests per portfolio symbol
per minute are reserved from the shared 60-request budget, up to the full budget;
other pages and MCP reads use the remaining capacity. The overall budget and
provider cooldowns still apply. Cached reads do not postpone reference refreshes.
Other implemented pages continue startup loading through existing fallback sources.
Automatic REST refreshes use these minimum intervals per symbol:

- Healthy subscribed trades (received within 90 seconds): five minutes during regular hours, ten minutes during extended hours.
- Without healthy trades: portfolio and visible stocks use 30 seconds during regular hours and one minute during extended hours; background stocks use five minutes.
- Minimized or hidden app windows: portfolio/visible stocks use at least five minutes, and background stocks at least fifteen minutes.
- Outside weekday 04:00?20:00 New York time: fifteen minutes for all stocks. New York time handles DST. Holidays conservatively retain weekday scheduling; an exchange holiday calendar is not fetched.

Initial requests still load every implemented page. Explicit forced refreshes retain the shared budget and cooldown. Cached reads and streaming trades do not postpone REST reference maintenance. Stream connections remain available for extended-hours trades. Visibility hints are validated desktop-only IPC; MCP cannot set UI priorities and continues using the same quote cache and background budget.

Portfolio quotes are published as WebSocket messages arrive, using the latest
trade per symbol in each message. Background stock notifications are coalesced
over 250 milliseconds. The renderer batches updates over 50 milliseconds to
limit redraws. Holding tickers on both dashboards flash green or red when the
displayed price rises or falls, with flashes disabled for reduced motion.
Malformed, future, unsolicited and older trades are ignored. Different prices
with the same millisecond timestamp are accepted in arrival order. Reconnects use bounded
backoff and restore subscriptions. Removing or replacing the key closes the old
connection and discards queued updates. Shutdown closes the connection.

Credentials remain in the OS-encrypted store and Electron main process. Finnhub
requires a token in the WebSocket connection URL; that URL, raw errors, and
provider payloads must never be logged or sent to the renderer.

The free key was observed delivering pre-market trades while REST returned the
prior regular-session close. The same ingestion path accepts other session trades
when provided, but live post-market coverage has not been verified. This feature
does not add historical extended-hours access or reconstruct missing candles.
The Pre-Market page's futures and macro panels retain their existing data sources.

Verification:

```sh
npm run typecheck
npm run probe:finnhub
npm run probe:finnhub -- --live --stream
npm run probe:launcher
npm run build
```

The live stream probe uses the saved encrypted key read-only, an isolated temporary
Electron profile, and a 45-second observation window. Run it while trades are
occurring; a quiet session can fail the live observation without implying a lack
of entitlement. It prints symbol names and trade timestamps, never credentials.
