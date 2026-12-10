import { useCallback } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'

import type { CardsMutation, CardsPayload, CardsPerformanceRequest, Envelope } from '@shared/contract'
import { api, queryKeys } from './client'
import { reads } from './reads'
import { retainedReadOptions, useRead } from './useRead'

export function useCards() {
  return useRead(reads.cards())
}

export function useCardsPerformance(requests: CardsPerformanceRequest[]) {
  const client = useQueryClient()
  return useQueries({
    queries: requests.map((request) => ({
      ...retainedReadOptions(client, reads.cardsPerformance(request)),
      enabled: request.cards.length > 0,
    })),
  })
}

export function useCardsMutation(): (
  mutation: CardsMutation,
) => Promise<Envelope<CardsPayload>> {
  const queryClient = useQueryClient()
  return useCallback(async (mutation) => {
    const result = await api.mutateCards(mutation)
    queryClient.setQueryData(queryKeys.cards, result)
    void queryClient.invalidateQueries({ queryKey: queryKeys.settings })
    return result
  }, [queryClient])
}
