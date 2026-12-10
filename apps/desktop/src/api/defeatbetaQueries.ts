import { useQueries, useQueryClient } from '@tanstack/react-query'
import { DEFEATBETA_SECTIONS } from '@shared/defeatbetaTerminal'
import { reads } from './reads'
import { retainedReadOptions } from './useRead'

export function useDefeatBetaSections(symbol: string) {
  const client = useQueryClient()
  return useQueries({ queries: DEFEATBETA_SECTIONS.map(section => ({
    ...retainedReadOptions(client, reads.defeatbetaTerminal(symbol, section)),
    retry: false, refetchOnMount: false, refetchOnWindowFocus: false,
  })) })
}
