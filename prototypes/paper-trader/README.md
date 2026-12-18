# Paper Trader

Paper Trader is a standalone multi-asset simulator. All budgets and fills are virtual. There are no broker credentials, account connections or real orders.

On Windows, double-click **Launch Paper Trader.cmd** in this folder. It opens the desk and starts a read-only local helper for U.S. stock prices using the installed Node.js runtime. Keep quotes.mjs and markets.mjs beside the launcher. **Paper Trader.html** alone supports offline replay and live crypto. If the stock helper is unavailable, run the launcher. It listens on 127.0.0.1 port 48173 and shuts down after two hours without stock requests. An existing page will retry stock requests automatically.

## Start a comparison

1. Open **Assets** and select one to six chart windows. The available markets are BTC and ETH in USD, Apple, NVIDIA, Microsoft, Tesla, Amazon, Alphabet, Meta and AMD.
2. Open **Strategies** and select up to eight rules, including saved custom ones. All selected strategies run at the same time. Select the sliders button to change allocation, fees, slippage and built-in strategy windows.
3. Enter **USD per strategy**. For example, $10,000 with four markets gives every strategy a separate $10,000 paper account with $2,500 reserved for each market. The amount does not shrink when you add strategies. Each asset reinvests its own remaining cash. Cash is never transferred between assets. Sizes are fractional, with no leverage or short sales.
4. **Historical replay** opens on a completed comparison. **Go** starts from the beginning. Use the timeline to inspect any session. **Live paper** starts with fresh cash on **Go**. Keep the browser tab open and awake. **Stop** freezes the accounts, including any open positions. Starting again creates a fresh run.
5. Select a row in **Strategy ranking** to inspect the matching positions, buy and sell markers, recent trades and performance. Use **Compare** for account curves, drawdown, returns and costs. In replay, **Compare full years** runs each period from fresh cash. Strategies are ranked by current account value, including open positions marked at the last price. The benchmark buys every asset with its share at its first observed price, using the same transaction costs.

## Charts and trading rules

Each asset has a candlestick window. Hover for exact open, high, low and close, volume in replay and information on fills. Scroll over a desktop chart to zoom, double-click or use the expand button for a single window, and press Escape to restore the grid. Triangles mark fills. Dense views sample markers and several fills can share a live candle. The full log preserves every trade.

- **Every quote** buys on the first fresh observation, sells on the next, and repeats through losses. Fees and slippage can drain the account quickly. In replay each observation is one daily open.
- **Breakout** buys above the previous slow-window closing high when the move from the fast-window low covers modeled costs. It cancels an entry opening at or below that low. A close below the previous fast-window low triggers a sale. The risk target reduces entry size when the estimated cost of an exit at that low is high. Losses can exceed the target.
- **Crossover** buys when the fast average exceeds the slow one and exits otherwise.
- **Custom** methods follow the saved buy and sell tests. Each strategy maintains independent indicators and positions for every asset. Signal methods fill on the next available observation. The default fees are 0.10% with 0.05% adverse slippage per side.

## Save custom strategies

Use **Create strategy** to describe an idea. **Copy LLM prompt** includes the idea, supported metrics, constraints and example JSON. Send the prompt yourself to an LLM or edit the example manually. Paste the JSON into the editor, use a unique name and choose **Save strategy**. Repeat for additional methods. Only validated data rules are accepted. There is no execution of generated JavaScript.

The strategy library supports editing and deleting saved rules. A prior single custom strategy is imported when the library is first opened in the same browser profile. You can save more methods than the eight active slots. Use **Copy JSON** to back up each rule. The separate **LLM prompt.txt** contains a reusable template.

## Reports and storage

**Trade log → View all** shows all selected strategies and assets. Filter by method or symbol. **Export CSV** exports the full filtered result, including pages outside the visible log, up to the current point in time. The capital column is the amount per asset. The strategy budget and end-of-update portfolio value have separate columns. The initial scheduled buy has no earlier signal timestamp.

Live fills are stored in this browser using IndexedDB. **Live reports** downloads each run separately or combines all saved fills. Open the dialog again to include newer fills. Replay logs are available for manual export. The library and last selection use local storage. Keep the HTML file in the same location and browser profile. Private browsing, moving the file or clearing storage can make saved data unavailable. Export anything important.

## Pricing assumptions

- Offline data includes daily [Coinbase](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles) and [Yahoo Finance](https://finance.yahoo.com/quote/AAPL/history/) candles from October 2017 through December 17, 2026 UTC, with replay years starting in 2018. Stocks use trading sessions, without synthetic weekend fills. Prior closes initialize historical indicators. Holdings carry forward across market closures. Dividend income, taxes, latency and liquidity limits are excluded.
- Live paper samples Coinbase about every five seconds. The helper checks [Nasdaq](https://www.nasdaq.com/market-activity/stocks/aapl) stock prices about twice a minute and accepts at most one fresh trade timestamp per minute, including available extended hours. Quotes can be delayed or unavailable. A stale or failed crypto feed stops the session. Unavailable stock markets wait with their last position and mark. The desk does not place a trade on a duplicate timestamp.
- Live candles use received samples grouped into one minute for crypto or five minutes for stocks. Prior candles from Coinbase and Yahoo Finance provide chart context only. The Start marker separates them from the current session. Signals count fresh observations rather than chart candles. Results from daily replay cannot establish future live performance.

## Development

This folder is independent of Budget Terminal. Use a recent Node.js runtime. No packages are needed for the app or engine tests.

- `node build.mjs` builds the self-contained HTML and prompt file.
- `node --test engine.test.mjs desk.test.mjs` checks calculations, rule validation, market data, equal starting budgets, timing, drawdown and simultaneous strategy isolation.
- `node browser.test.cjs` checks Chrome with playwright-core installed. Add `--network` with the helper running for public data checks.
- `node history.mjs` refreshes the bundled OHLCV data over the network. Run the build again afterwards.
- `node evaluate.mjs` compares the built-in signal methods and a double-cost scenario by asset.
