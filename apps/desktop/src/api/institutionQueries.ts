import type { InstitutionActivityPayload } from '@shared/contract'
import { institutionConsensus } from '@shared/institutions'
import { reads } from './reads'
import { useRead } from './useRead'

function normalizeQuarter(quarter: string): string {
  return quarter.replace(/\s+/g, ' ').trim()
}

/**
 * The dossier symbol the page opens on: the saved choice, else the quarter's most-traded
 * stock. Startup preloading resolves it the same way so the first visit is already warm.
 */
export function institutionDossierSymbol(
  saved: string,
  payload: InstitutionActivityPayload | undefined,
): string {
  if (saved) return saved
  if (!payload) return ''
  return institutionConsensus(payload).symbolRows[0]?.symbol ?? payload.buyRows[0]?.symbol ?? ''
}

export function useInstitutionActivity(quarter: string) {
  return useRead(reads.institutionActivity(normalizeQuarter(quarter)), { refetchInterval: false, placeholderData: previous => previous })
}

export function useInstitutionTickerActivity(symbol: string) {
  return useRead(reads.institutionTickerActivity(symbol), { enabled: Boolean(symbol), refetchInterval: false, placeholderData: previous => previous })
}
