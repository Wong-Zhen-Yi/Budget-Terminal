import { MARKET_API_PROVIDERS } from '@shared/marketApiKeys'

export interface ApiUse {
  pages: string[]
  purpose: string
}
export interface ApiDefinition {
  id: string
  label: string
  uses: ApiUse[]
  inactive?: boolean
}
const use = (pages: string, purpose: string): ApiUse => ({ pages: pages.split('|'), purpose })

/** Public service inventory. Dependencies include fallback and shared data consumers, not request attribution. */
export const API_CATALOG: ApiDefinition[] = [
  { id: 'finra-cat', label: 'FINRA CAT', uses: [use('stocks|stock-discovery|portfolio|charts|dashboard|dashboard-2|fundamentals|options|valuation|projections|defeatbeta|etf|institutions|quant|algos|backtest|news|scorecard', 'US ticker and company name suggestions from the end-of-day equity directory.')] },
  ...MARKET_API_PROVIDERS.filter(provider => provider.id !== 'finnhub').map(provider => ({ id: provider.id, label: provider.label, inactive: true, uses: [] })),
  { id: 'finnhub', label: 'Finnhub', uses: [use('dashboard|dashboard-2|portfolio|stocks|charts|price|market-cap|cards|up-down|fundamentals|valuation|homebuilders|googl|nvda|amzn|avgo|mu|sofi|vst|hood|hims|pltr|bmnr', 'Preferred supported US stock quotes when a key is saved. Large batches queue within a 60 requests/minute budget. Failed refreshes retain a stale Finnhub quote or use Yahoo stock quotes; perpetual marks cannot replace them. Other providers retain history and other data.')] },
  { id: 'coinbase', label: 'Coinbase', inactive: true, uses: [] },
  { id: 'binance', label: 'Binance', inactive: true, uses: [] },
  { id: 'world-bank', label: 'World Bank', uses: [use('macro|economic', 'Annual US CPI inflation, distinct from monthly releases.')] },
  { id: 'imf', label: 'IMF', uses: [use('macro|economic', 'Annual US GDP growth through the IMF WEO actual-data cutoff; forecasts excluded.')] },
  { id: 'yahoo', label: 'Yahoo Finance', uses: [
    use('dashboard|dashboard-2|portfolio|global|pre-market|trading-volumes|heatmap|cards|up-down|stocks|stock-discovery|price|market-cap', 'Quotes, market snapshots, screeners and price/history fallbacks.'),
    use('charts|technical-screen|quant|backtest|beta|projections', 'Historical bars, technical indicators, correlations, simulations and projections.'),
    use('fundamentals|scorecard|valuation|options|etf|sp500', 'Financial statements, valuation inputs, option chains, fund data and index prices.'),
    use('forex|crypto|bitcoin|bmnr|sofi|mu|googl|nvda|amzn|avgo|homebuilders|semiconductors|vst|hood|pltr|hims|gold|oil|bonds', 'Currency, commodity, benchmark and company market data.'),
    use('news|calendar|ipo', 'Headlines, earnings events and IPO calendar fallback.'),
  ] },
  { id: 'hyperliquid', label: 'Hyperliquid', uses: [
    use('crypto', 'Shared live perpetual mark prices, candles, funding, open interest and venue volume; labelled price fallback when CoinGecko is unavailable. Crypto prices use only Hyperliquid and CoinGecko; stock/ETF proxies retain stock providers.'),
    use('portfolio|stocks|stock-discovery|price|market-cap|heatmap|semiconductors|cards|up-down|charts', 'Mapped equity perpetual marks and supported live chart bars; coverage depends on the symbol.'),
  ] },
  { id: 'coingecko', label: 'CoinGecko', uses: [use('crypto', 'Coin rankings, prices, market capitalizations and global market totals.'), use('bmnr', 'Public Ethereum treasury holdings.')] },
  { id: 'alternative', label: 'Alternative.me', uses: [use('crypto', 'Crypto Fear & Greed sentiment index.')] },
  { id: 'defeatbeta', label: 'DefeatBeta / Hugging Face', uses: [use('defeatbeta', 'Downloaded financial datasets and statement/valuation inputs.')] },
  { id: 'fred', label: 'FRED', uses: [use('macro|economic|money|calendar', 'Public economic time series, monetary aggregates, rates and macro context.')] },
  { id: 'treasury', label: 'U.S. Treasury', uses: [use('macro|economic|bonds|valuation', 'Yield curves and shared risk-free rate inputs.')] },
  { id: 'economic-releases', label: 'BLS / BEA / Census / Federal Reserve', uses: [use('calendar', 'Official economic release schedules and FOMC meeting dates.'), use('macro|economic', 'Labor statistics and New York Fed rate data.')] },
  { id: 'umich', label: 'University of Michigan', uses: [use('macro|economic', 'Consumer sentiment time series.')] },
  { id: 'anthropic', label: 'Anthropic public disclosures', uses: [use('anthropic', 'Official announcements and content-change checks for the IPO closing, reviewed model release and safety policy.')] },
  { id: 'sec', label: 'SEC EDGAR', uses: [use('anthropic', 'Public company reports, the final IPO prospectus and related registration filings.'), use('fundamentals|scorecard|bmnr|sofi|mu|googl|amzn|avgo|vst|hims', 'Company facts, filing submissions and published financial reports.')] },
  { id: 'nvidia', label: 'NVIDIA investor relations', uses: [use('nvda', 'Quarterly CFO commentary, market-platform revenue and guidance.')] },
  { id: 'ir', label: 'Company investor relations', uses: [use('sofi|mu|googl|amzn|avgo|hood|hims', 'Quarterly reports, operating metrics and company disclosures.')] },
  { id: 'bitcoin-network', label: 'Blockchain.info / mempool.space', uses: [use('bitcoin', 'Network statistics, recent blocks, fees and mempool activity.')] },
  { id: 'growthepie', label: 'growthepie', uses: [use('eth', 'Ethereum TPS, block interval, user fees, Layer 2 settlement fees, gas throughput, and stablecoin supply.')] },
  { id: 'coin-metrics', label: 'Coin Metrics', uses: [use('eth', 'Daily ETH price, market cap, supply, issuance, and active mainnet addresses.')] },
  { id: 'ultrasound', label: 'ultrasound.money', uses: [use('eth', 'Beacon Chain validator balances, ETH supply, and fee burn.')] },
  { id: 'cnn', label: 'CNN', uses: [use('pre-market', 'Market Fear & Greed sentiment.')] },
  { id: 'nasdaq', label: 'Nasdaq', uses: [use('ipo', 'Public IPO calendar.'), use('calendar', 'Listed-symbol directory for earnings coverage.')] },
  { id: 'funds', label: 'ETF issuers / Stock Analysis', uses: [use('etf', 'Fund directory and holdings from ARK, iShares, State Street, Invesco, Vanguard, First Trust and ProShares, with public holdings fallbacks.'), use('sp500', 'SPY constituent weights from State Street.')] },
  { id: 'wikipedia', label: 'Wikipedia', uses: [use('sp500|etf', 'S&P 500 constituent directory.')] },
  { id: 'gold', label: 'World Gold Council / USGS', uses: [use('gold', 'Gold supply, reserves and industry research.')] },
  { id: 'oil', label: 'EIA / OPEC', uses: [use('oil', 'Petroleum time series and OPEC basket prices.')] },
  { id: 'dramexchange', label: 'DRAMeXchange', uses: [use('memory', 'Public DRAM, module, GDDR, NAND flash, wafer and memory card spot price boards.')] },
  { id: 'internet-archive', label: 'Internet Archive', uses: [use('memory', 'Monthly archived captures of the public DRAMeXchange price boards since 2014, read once and saved locally.')] },
  { id: 'owid', label: 'Our World in Data', uses: [use('memory', 'Annual inflation-adjusted memory, flash, SSD and disk prices since 1956.')] },
  { id: 'dataroma', label: 'Dataroma', uses: [use('institutions', 'Institutional portfolios and holdings activity.')] },
  { id: 'capitol', label: 'Capitol Trades', uses: [use('politics', 'Public congressional trading disclosures.')] },
  { id: 'youtube', label: 'YouTube', uses: [use('youtube', 'Portfolio video search, in-app playback and thumbnails.')] },
  { id: 'news-feeds', label: 'Public news feeds', uses: [use('news|forex', 'Publisher feeds and market headlines.')] },
  { id: 'agent', label: 'Claude Code, Codex, Grok and local models', uses: [use('agents', 'Research and user-requested tool calls through your signed-in Claude Code, Codex or Grok CLI, or a local model on the GPU in this computer. Claude Code, Codex and Grok can also read public pages through their web search. Local models have no web search. Agent chat can also be opened from any page.')] },
  { id: 'browser', label: 'User-selected websites', uses: [use('browser', 'Navigation and search in the embedded browser; destinations depend on user activity.')] },
]
