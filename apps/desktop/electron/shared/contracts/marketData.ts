/** Kinds of market data a caller can ask for without knowing who supplies them. */
export const MARKET_CAPABILITIES = ['quotes', 'charts', 'fundamentals', 'options'] as const
export type MarketCapability = (typeof MARKET_CAPABILITIES)[number]

export interface MarketProvider {
  id: string
  label: string
  capabilities: MarketCapability[]
}
