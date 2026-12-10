import type { HeatmapInterval, MetricsLookback, OptionQuotesRequest, PositionInput, ReturnTimeframe } from '@shared/contract'
import { computeExposure } from '@shared/analytics'
import { reads } from './reads'
import { useRead } from './useRead'

/**
 * The Portfolio page's analytics queries.
 *
 * All of these are expensive — each one pulls daily history for every holding — so they
 * only run when their sub-tab is on screen. `enabled` is how that is enforced; the
 * caller passes whether its tab is visible.
 */

export function useReturns(tickers: string[], window: ReturnTimeframe | HeatmapInterval, enabled: boolean) {
  return useRead(reads.returns(tickers, window), { enabled: enabled && tickers.length > 0 })
}

export function useMomentum(positions: PositionInput[], cashAmount: number, timeframe: ReturnTimeframe, enabled: boolean) {
  return useRead(reads.momentum(positions, cashAmount, timeframe), { enabled: enabled && (positions.length > 0 || cashAmount > 0) })
}

export function useAnalytics(
  positions: PositionInput[],
  cashAmount: number,
  currentValues: Record<string, number>,
  benchmarkSymbol: string,
  lookback: MetricsLookback,
  enabled: boolean,
) {
  return useRead(reads.analytics(positions, cashAmount, currentValues, benchmarkSymbol, lookback), {
    // Exposure uses live quotes. Recompute it when inputs change while retaining
    // cached historical metrics, avoiding history requests on every quote tick.
    select: (envelope) => ({
      ...envelope,
      data: {
        ...envelope.data,
        exposure: computeExposure(
          positions.filter((position) => position.shares > 0).length,
          currentValues,
        ),
      },
    }),
    enabled: enabled && (positions.length > 0 || cashAmount > 0),
  })
}

export function useOptionQuotes(positions: OptionQuotesRequest['positions'], enabled: boolean) {
  return useRead(reads.optionQuotes(positions), { enabled: enabled && positions.length > 0 })
}
