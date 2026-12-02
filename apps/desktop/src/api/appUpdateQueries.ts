import type { QueryClient } from '@tanstack/react-query'
import type { AppUpdateStatus } from '@shared/contract'
import { api } from './client'

const key = ['appUpdate'] as const

export const appUpdateQuery = (client: QueryClient) => ({
  queryKey: key,
  staleTime: Infinity,
  queryFn: async () => {
    const before = client.getQueryData<AppUpdateStatus>(key)
    const snapshot = await api.appUpdateStatus()
    const latest = client.getQueryData<AppUpdateStatus>(key)
    // A push may arrive while the startup snapshot is in flight.
    return latest && latest !== before ? latest : snapshot
  },
})

export function subscribeAppUpdates(client: QueryClient) {
  return api.onAppUpdateChanged(next => client.setQueryData(key, next))
}
